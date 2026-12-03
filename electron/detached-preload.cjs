const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("boxFleetDetached", {
  snapshot: () => ipcRenderer.invoke("boxfleet:detached-snapshot"),
  media: (input) => ipcRenderer.invoke("boxfleet:detached-media", input),
  action: (input) => ipcRenderer.invoke("boxfleet:detached-action", input),
});
