const { contextBridge, ipcRenderer } = require("electron");

const invoke = (name, payload) => ipcRenderer.invoke(`box:${name}`, payload);
contextBridge.exposeInMainWorld("boxPhone", {
  linkRoutes: (ids, primary) => invoke("link-routes", { ids, primary }),
  selectRoute: (id, independent = false) =>
    invoke("select-route", { id, independent }),
  testStf: (input) => invoke("test-stf", input),
  loginStf: (id) => invoke("login-stf", id),
  confirmNew: (id) => invoke("confirm-new", id),
  reconcile: (oldId, newId) => invoke("reconcile", { oldId, newId }),
  captureMany: (ids) => invoke("capture-many", ids),
  reserve: (id, minutes) => invoke("reserve", { id, minutes }),
  preview: (input) => invoke("preview", input),
  session: () => invoke("session"),
  login: (token) => invoke("login", token),
  logout: () => invoke("logout"),
  onLocked: (cb) => {
    const handler = () => cb();
    ipcRenderer.on("box:locked", handler);
    return () => ipcRenderer.off("box:locked", handler);
  },
  wireless: (input) => invoke("wireless", input),
  helperInstall: (id) => invoke("helper-install", id),
  videoFile: (input) => invoke("video-file", input),
  media: (input) => invoke("media", input),
  saveFolder: () => invoke("save-folder"),
  snapshot: () => invoke("snapshot"),
  refresh: () => invoke("refresh"),
  detail: (id) => invoke("detail", id),
  action: (payload) => invoke("action", payload),
  batch: (payload) => invoke("batch", payload),
  cancelJob: (id) => invoke("cancel-job", id),
  retryFailed: (id) => invoke("retry-failed", id),
  setDevice: (payload) => invoke("set-device", payload),
  setGroup: (payload) => invoke("set-group", payload),
  deleteGroup: (id) => invoke("delete-group", id),
  screenshot: (id) => invoke("screenshot", id),
  saveScreenshot: (id) => invoke("save-screenshot", id),
  openMirror: (id) => invoke("open-mirror", id),
  stopMirror: (id) => invoke("stop-mirror", id),
  startRecording: (id) => invoke("start-recording", id),
  stopRecording: (id) => invoke("stop-recording", id),
  chooseFile: () => invoke("choose-file"),
  saveMacro: (payload) => invoke("save-macro", payload),
  runMacro: (payload) => invoke("run-macro", payload),
  deleteMacro: (id) => invoke("delete-macro", id),
  setSchedule: (payload) => invoke("set-schedule", payload),
  deleteSchedule: (id) => invoke("delete-schedule", id),
  addHost: (payload) => invoke("add-host", payload),
  reauthHost: (payload) => invoke("reauth-host", payload),
  removeHost: (id) => invoke("remove-host", id),
  setSettings: (payload) => invoke("set-settings", payload),
  restorePrevious: () => invoke("restore-previous"),
  exportData: () => invoke("export-data"),
  importData: () => invoke("import-data"),
  diagnostics: () => invoke("diagnostics"),
  onUpdate: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("box:update", listener);
    return () => ipcRenderer.removeListener("box:update", listener);
  },
});
