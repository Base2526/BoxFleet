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
  probe60: (input) => invoke("probe-60", input),
  saveFolder: () => invoke("save-folder"),
  snapshot: () => invoke("snapshot"),
  refresh: () => invoke("refresh"),
  detail: (id) => invoke("detail", id),
  action: (payload) => invoke("action", payload),
  appMutate: (payload) => invoke("app-mutate", payload),
  batch: (payload) => invoke("batch", payload),
  cancelJob: (id) => invoke("cancel-job", id),
  pauseJob: (id) => invoke("pause-job", id),
  resumeJob: (id) => invoke("resume-job", id),
  retryFailed: (id) => invoke("retry-failed", id),
  setDevice: (payload) => invoke("set-device", payload),
  setGroup: (payload) => invoke("set-group", payload),
  deleteGroup: (id) => invoke("delete-group", id),
  screenshot: (id) => invoke("screenshot", id),
  saveScreenshot: (id) => invoke("save-screenshot", id),
  openDetached: (id) => invoke("open-detached", id),
  startRecording: (id) => invoke("start-recording", id),
  stopRecording: (id) => invoke("stop-recording", id),
  chooseFile: () => invoke("choose-file"),
  prepareSlotFiles: (input) => invoke("prepare-slot-files", input),
  runSlotFiles: (token) => invoke("run-slot-files", token),
  selectAdbKey: () => invoke("select-adb-key"),
  exportApp: (input) => invoke("export-app", input),
  saveMacro: (payload) => invoke("save-macro", payload),
  runMacro: (payload) => invoke("run-macro", payload),
  saveScript: (payload) => invoke("save-script", payload),
  runScript: (payload) => invoke("run-script", payload),
  saveCommand: (payload) => invoke("save-command", payload),
  deleteCommand: (id) => invoke("delete-command", id),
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
