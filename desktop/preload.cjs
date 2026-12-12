// LIFESPAN: permanent
// The only bridge between the page and the main process: three calls and two listeners, nothing else.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("agentConsole", {
  start: () => ipcRenderer.invoke("console:start"),
  approve: () => ipcRenderer.invoke("console:approve"),
  stop: () => ipcRenderer.invoke("console:stop"),
  onEvent: (cb) => ipcRenderer.on("console:event", (_e, event) => cb(event)),
  onState: (cb) => ipcRenderer.on("console:state", (_e, state) => cb(state)),
});
