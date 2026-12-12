// LIFESPAN: permanent
// Electron main process: one window, one scripted agent session at a time. The renderer never gets Node;
// it talks to this file through the small API in preload.cjs.
const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("node:path");
const { AgentSession } = require("./dist/session.cjs");

// A Linux CI runner has no setuid sandbox helper, so the test sets this. A person never does.
if (process.env.AGENT_CONSOLE_NO_SANDBOX === "1") app.commandLine.appendSwitch("no-sandbox");

let win = null;
let session = null;

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function pushState() {
  send("console:state", session ? session.snapshot : { status: "idle", pending: null });
}

function newSession() {
  const stepDelayMs = process.env.AGENT_CONSOLE_STEP_MS ? Number(process.env.AGENT_CONSOLE_STEP_MS) : undefined;
  session = new AgentSession({
    stepDelayMs,
    emit: (event) => {
      send("console:event", event);
      pushState();
    },
  });
  return session;
}

function createWindow() {
  win = new BrowserWindow({
    width: 980,
    height: 720,
    minWidth: 720,
    minHeight: 520,
    title: "Agent Console",
    backgroundColor: "#12151a",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.removeMenu();
  win.once("ready-to-show", () => win.show());
  // The page is local and static: no other address is ever opened in this window.
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
}

ipcMain.handle("console:start", () => {
  const s = session && ["running", "awaiting_approval"].includes(session.snapshot.status) ? session : newSession();
  const started = s.start();
  pushState();
  return started;
});
ipcMain.handle("console:approve", () => {
  const ok = session ? session.approve() : false;
  pushState();
  return ok;
});
ipcMain.handle("console:stop", () => {
  const ok = session ? session.stop() : false;
  pushState();
  return ok;
});

app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
