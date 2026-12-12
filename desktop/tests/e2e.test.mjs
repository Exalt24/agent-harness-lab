// LIFESPAN: permanent
// Drives the real Electron window with Playwright's Electron driver: click Start, read the log, Approve twice,
// read the answer; then Stop mid-session. Run `npm run test:e2e` (on Linux CI under xvfb-run).
// PLAYWRIGHT_PATH overrides the module location. SCREENSHOT_DIR, when set, saves the pictures of each stage.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { _electron: electron } = require(process.env.PLAYWRIGHT_PATH || "playwright-core");
const appDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const shots = process.env.SCREENSHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });

let app;
let page;

const statusText = () => page.locator("#status").innerText();
const waitStatus = (text) => page.waitForFunction((t) => document.getElementById("status").textContent === t, text, { timeout: 15000, polling: 50 });
const logText = () => page.locator("#log").innerText();
async function shot(name) {
  if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
}

describe("Agent Console window", () => {
  before(async () => {
    app = await electron.launch({
      // the electron package of this folder, so a Playwright installed elsewhere still finds the binary
      executablePath: require("electron"),
      args: [appDir],
      env: { ...process.env, AGENT_CONSOLE_STEP_MS: "150", AGENT_CONSOLE_NO_SANDBOX: process.env.CI ? "1" : "" },
    });
    page = await app.firstWindow();
    await page.waitForSelector("#start");
  });

  after(async () => {
    await app?.close();
  });

  it("opens idle with only Start enabled, and the page has no Node access", async () => {
    assert.equal(await page.title(), "Agent Console");
    assert.equal(await statusText(), "Idle");
    assert.equal(await page.locator("#start").isEnabled(), true);
    assert.equal(await page.locator("#approve").isEnabled(), false);
    assert.equal(await page.locator("#stop").isEnabled(), false);
    const leaked = await page.evaluate(() => [typeof require, typeof process, typeof module].join(","));
    assert.equal(leaked, "undefined,undefined,undefined");
    await shot("1-idle");
  });

  it("runs a session: waits for each approval, then shows the answer", async () => {
    await page.click("#start");
    await waitStatus("Waiting for approval");
    assert.equal(await page.locator("#approve").isEnabled(), true);
    assert.equal(await page.locator("#stop").isEnabled(), true);
    assert.equal(await page.locator("#start").isEnabled(), false);
    assert.match(await page.locator("#approval-text").innerText(), /wants to run lookup/);
    // FAST-OK: a negative check, the session must NOT move for 400 ms (about 2.5 scripted steps) while nobody approves
    await page.waitForTimeout(400);
    assert.equal(await statusText(), "Waiting for approval", "no approval was given, so the session has not moved");
    assert.doesNotMatch(await logText(), /tool result/);
    await shot("2-waiting-first-call");

    await page.click("#approve");
    await page.waitForFunction(() => /wants to run calculator/.test(document.getElementById("approval-text").textContent), null, { timeout: 15000, polling: 50 });
    const midLog = await logText();
    assert.match(midLog, /lookup returned: retention-policy: Audit logs are kept for 400 days/);
    await shot("3-waiting-second-call");

    await page.click("#approve");
    await waitStatus("Done");
    assert.equal(await page.locator("#answer-panel").isVisible(), true);
    assert.match(await page.locator("#answer").innerText(), /800 days/);
    const log = await logText();
    assert.match(log, /calculator returned: 800/);
    assert.match(log, /transition running to done/);
    assert.equal(await page.locator("#approve").isEnabled(), false);
    assert.equal(await page.locator("#stop").isEnabled(), false);
    assert.equal(await page.locator("#start").isEnabled(), true);
    await shot("4-done");
  });

  it("Stop ends a waiting session without running the tool, and a new session can start", async () => {
    await page.click("#start");
    await waitStatus("Waiting for approval");
    assert.equal(await page.locator("#answer-panel").isVisible(), false, "the old answer is cleared");
    await page.click("#stop");
    await waitStatus("Stopped");
    const log = await logText();
    assert.match(log, /session stopped by the operator/);
    assert.doesNotMatch(log, /tool result/);
    assert.equal(await page.locator("#start").isEnabled(), true);
    await shot("5-stopped");

    await page.click("#start");
    await waitStatus("Waiting for approval");
    await page.click("#stop");
    await waitStatus("Stopped");
  });
});
