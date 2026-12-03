const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("detachedPhone", {
  snapshot: () => ipcRenderer.invoke("box:detached-snapshot"),
  media: (input) => ipcRenderer.invoke("box:detached-media", input),
  action: (input) => ipcRenderer.invoke("box:detached-action", input),
});
