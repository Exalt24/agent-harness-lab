# Desktop console

[`desktop/`](../desktop) is an Electron app that runs a scripted agent session on the real loop and puts a person in front of every tool call.

![The finished run: every step in the event log and the answer below it](agent-console-done.png)

## How it is built

* The window has no Node access: `contextIsolation` and `sandbox` are on, `nodeIntegration` is off, a content security policy blocks anything but local files, and the preload exposes three calls and two listeners.
* The session logic is a plain TypeScript class ([`desktop/src/session.ts`](../desktop/src/session.ts)). esbuild bundles it with the loop and zod into one CommonJS file for Electron's main process, because Electron's own Node does not strip types.
* The approval waits inside the model client, so a slow human does not trip the loop's timeouts: the session raises the call and total timeouts to an hour.
* The scripted model asks for `lookup` and then `calculator`, then answers. The event log shows each step as it happens, and the loop's own events are listed when the run ends.

## Run it

```
cd desktop
npm install
node node_modules/electron/install.js   # downloads the Electron binary if npm skipped it
npm start
```

## Tests

Run on 2026-12-12 with Electron 45.7.0 on Windows and again on Linux CI.

* `npm test` in `desktop/`: 7 session tests, all passing. They cover that nothing runs before an approval, the event order, Stop while a call waits, Stop after the first approval, a second Start, and an approval with nothing waiting. Removing the gate (the `await` on the approval) turns 5 of the 7 red.
* A first version lost a Stop that arrived while the model was answering, and the session hung forever. A test found it, and the session now checks the stop flag before it waits.
* `npm run test:e2e`: 3 window tests with Playwright's Electron driver. They open the real window, press Start, Approve and Stop, read the log and the answer, and check the page cannot reach `require` or `process`.
* [`desktop.yml`](../.github/workflows/desktop.yml) runs both under `xvfb-run` on Linux and builds an AppImage and a deb with electron-builder, in 1 minute 21 seconds on the last run. It runs only for a pull request that touches `desktop/` or when started by hand, on `ubuntu-latest` with a 20 minute limit, and never on Windows or macOS.

## Limits

The model is scripted, so the console shows the approval flow and not a model's behaviour. The installers are built but have not been installed on a Linux desktop, and there is no icon, signing or auto update. The dev tooling for the installers carries 11 moderate advisories in `glob` and `minimatch` that only the installer build loads.
