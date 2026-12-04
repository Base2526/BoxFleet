const { app, BrowserWindow, ipcMain, dialog, shell, clipboard } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { JsonStore } = require("../backend/store.cjs");
const { DeviceAgent, Coordinator } = require("../backend/core.cjs");
const { env } = require("../backend/env.cjs");
const { migrateProfile, CURRENT_FILE } = require("./profile.cjs");
const { DiagnosticLog } = require("../backend/diagnostic-log.cjs");
const appIcon = path.join(__dirname, "..", "assets", "boxfleet-icon.png");

let coordinator, operatorServer, closeVideos, diagnosticLog;
let window, desktopSession;
const detachedWindows = new Map();
const docsUrl = "https://github.com/Genymobile/scrcpy";
function log(code, data) { try { diagnosticLog?.record(code, data); } catch { /* Best effort. */ } }
function featureFor(name, payload) {
  const fixed = { reserve: payload?.minutes === 0 ? "release" : "reservation",
    "login-stf": "stf_login", "start-recording": "recording_start", "stop-recording": "recording_stop",
    "export-data": "backup_export", "import-data": "backup_import", "restore-previous": "backup_restore",
    "select-adb-key": "adb_key", "paste-desktop-clipboard": "desktop_clipboard_paste" };
  if (Object.hasOwn(fixed, name)) return fixed[name];
  if (name === "open-detached") return payload?.floating ? "detached_float" : "detached_open";
  if (name === "wireless") return payload?.mode === "pair" ? "wireless_pair" : payload?.mode === "connect" ? "wireless_connect" : null;
  if (name === "video-file") return payload?.op === "open" ? "video_open" : payload?.op === "finish" ? "video_finish" : payload?.op === "cancel" ? "video_cancel" : null;
  return null;
}
function watchRenderer(win, source) {
  let windowStart = Date.now(), errors = 0;
  const report = (reasonCode) => {
    if (Date.now() - windowStart > 60000) { windowStart = Date.now(); errors = 0; }
    if (++errors <= 10) log(source === "detached" ? "DETACHED_ERROR" : "RENDERER_ERROR", { outcome: "failed", reasonCode });
  };
  win.webContents.on("render-process-gone", () => report("process"));
  win.webContents.on("console-message", (_event, details) => {
    if (details?.level === "error" || details?.level === 3) report("renderer");
  });
}

function createWindow() {
  window = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 920,
    minHeight: 650,
    backgroundColor: "#0c1524",
    icon: appIcon,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  watchRenderer(window, "renderer");
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url === docsUrl) shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    event.preventDefault();
  });
  if (process.argv.includes("--dev")) window.loadURL("http://127.0.0.1:5173");
  else window.loadFile(path.join(__dirname, "..", "dist", "index.html"));
}

const viewerOps = new Set([
  "snapshot",
  "detail",
  "refresh",
  "screenshot",
  "save-screenshot",
  "preview",
  "video-qa-preview",
  "media",
]);
const operatorOps = new Set([
  "reserve",
  "action",
  "batch",
  "cancel-job",
  "pause-job",
  "resume-job",
  "retry-failed",
  "choose-file",
  "save-macro",
  "run-macro",
  "save-script",
  "run-script",
  "save-command",
  "delete-command",
  "set-device",
  "set-group",
  "capture-many",
  "start-recording",
  "stop-recording",
  "video-file",
  "open-detached",
  "paste-desktop-clipboard",
  "probe-60",
  "video-qa-save-source", "video-qa-save-video", "video-qa-save-viewer", "video-qa-import-preview", "video-qa-import",
  "video-qa-start", "video-qa-begin", "video-qa-record", "video-qa-observe", "video-qa-control",
]);
function authorized() {
  return !coordinator.accounts || desktopSession?.expires > Date.now();
}
function bind(name, fn) {
  ipcMain.handle("boxfleet:" + name, async (event, payload) => {
    if (
      !window ||
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame
    ) {
      log("ACCESS_DENIED", { outcome: "denied", reasonCode: "session" });
      throw Error("หน้าต่างไม่ตรงกับ session");
    }
    if (name === "session")
      return {
        required: !authorized(),
        role: desktopSession?.role || (!coordinator.accounts ? "admin" : null),
      };
    if (name === "login") {
      try {
      const nextSession = require("../backend/access.cjs").authenticate(
        "Bearer " + payload,
        coordinator.accounts || [],
      );
      if (desktopSession) {
        for (const entry of detachedWindows.values()) entry.win.close();
        await closeVideos?.();
        desktopSession.revoked = true;
        await coordinator.endActor(desktopSession.id);
      }
      desktopSession = nextSession;
      log("AUTH_LOGIN", { outcome: "succeeded", actorId: desktopSession.id });
      return { role: desktopSession.role };
      } catch (error) { log("AUTH_LOGIN", { outcome: "failed", reasonCode: "session" }); throw error; }
    }
    if (name === "logout") {
      const old = desktopSession;
      for (const entry of detachedWindows.values()) entry.win.close();
      await closeVideos?.();
      desktopSession = null;
      if (old) {
        old.revoked = true;
        await coordinator.endActor(old.id);
      }
      log("AUTH_LOGOUT", { outcome: "succeeded", actorId: old?.id || "desktop" });
      return;
    }
    if (!authorized()) { log("ACCESS_DENIED", { outcome: "denied", reasonCode: "session" });
      const feature = featureFor(name, payload);
      if (feature) log("FEATURE_RESULT", { feature, source: "main", stage: "authorization", outcome: "denied", reasonCode: "session" });
      throw Error("กรุณาเข้าสู่ระบบ"); }
    return coordinator.access.context.run(desktopSession, async () => {
      const feature = featureFor(name, payload);
      const featureContext = { feature, source: "main", actorId: desktopSession?.id || "desktop",
        correlationId: feature ? require("node:crypto").randomUUID() : undefined,
        deviceId: name === "reserve" ? payload?.id : name === "start-recording" ? payload?.id : name === "stop-recording" ? payload : ["open-detached", "paste-desktop-clipboard"].includes(name) ? payload?.deviceId : undefined,
        hostId: name === "login-stf" ? payload : name === "wireless" ? payload?.hostId : undefined };
      let featureStage = "validation";
      const advance = (stage) => { featureStage = stage; };
      try {
      coordinator.access.require(
        viewerOps.has(name)
          ? "viewer"
          : operatorOps.has(name)
            ? "operator"
            : "admin",
      );
      } catch (error) { log("ACCESS_DENIED", { outcome: "denied", actorId: desktopSession?.id || "desktop", reasonCode: "permission" });
        if (feature) log("FEATURE_RESULT", { ...featureContext, stage: "authorization", outcome: "denied", reasonCode: "permission" });
        throw error; }
      try {
        const result = await fn(payload, featureContext.correlationId, advance);
        if (feature && name !== "reserve") {
          const outcome = result?.unknown === true ? "unknown" :
            result === false || result === null ? "cancelled" : "succeeded";
          log("FEATURE_RESULT", { ...featureContext, outcome,
            stage: outcome === "cancelled" ? featureStage : "completed",
            ...(outcome === "cancelled" ? { reasonCode: "user_cancelled" } :
              outcome === "unknown" ? { reasonCode: "unknown" } : {}) });
        }
        return result;
      } catch (error) {
        if (feature && name !== "reserve") log("FEATURE_RESULT", { ...featureContext, stage: featureStage,
          outcome: "failed", reasonCode: "unknown" });
        if (name === "preview" || name === "batch")
          log("REQUEST_REJECTED", { outcome: "failed", reasonCode: "unknown", actionType: payload?.action?.type });
        if (name === "add-host" || name === "reauth-host")
          log("HOST_CONNECTION", { outcome: "failed", reasonCode: "unknown", hostKind: payload?.kind });
        throw error;
      }
    });
  });
}

app.whenReady().then(() => {
  app.setAppUserModelId("com.boxfleet.desktop");
  const userData = app.getPath("userData");
  diagnosticLog = new DiagnosticLog(userData);
  if (diagnosticLog.beginRun()) log("PREVIOUS_RUN_INCOMPLETE", { outcome: "interrupted", reasonCode: "unknown" });
  log("APP_STARTED", { outcome: "started", appVersion: app.getVersion() });
  try {
    if (migrateProfile(userData)) log("PROFILE_MIGRATED", { outcome: "succeeded" });
  } catch {
    log("PROFILE_MIGRATION_FAILED", { outcome: "failed", reasonCode: "storage" });
    dialog.showErrorBox("BoxFleet", "ย้ายข้อมูลจากรุ่นเดิมไม่สำเร็จ กรุณาปิดแอปรุ่นเดิม ตรวจสิทธิ์ไฟล์ แล้วเปิด BoxFleet อีกครั้ง");
    app.quit();
    return;
  }
  let store;
  try { store = new JsonStore(path.join(userData, CURRENT_FILE)); }
  catch {
    log("STORE_OPEN_FAILED", { outcome: "failed", reasonCode: "storage" });
    dialog.showErrorBox("BoxFleet", "เปิดข้อมูลหลักไม่สำเร็จ กรุณาตรวจสิทธิ์ไฟล์และข้อมูลสำรอง");
    app.quit();
    return;
  }
  store.diagnosticLog = diagnosticLog;
  const provider = require("../backend/fleet.cjs").createProvider();
  coordinator = new Coordinator({
    store,
    agent: new DeviceAgent({ provider }),
    diagnosticLog,
  });
  operatorServer = require("../backend/operator.cjs").startOperator(
    coordinator,
    env("OPERATOR_CONFIG"),
  );

  bind("confirm-new", (id) => coordinator.confirmNew(id));
  bind("reconcile", ({ oldId, newId }) => coordinator.reconcile(oldId, newId));
  bind("capture-many", async (ids) => {
    if (!Array.isArray(ids) || ids.length > 200)
      throw Error("เลือกไม่เกิน 200 เครื่อง");
    const folder = await dialog.showOpenDialog(window, {
      properties: ["openDirectory"],
    });
    if (folder.canceled) return false;
    const results = [];
    for (const id of new Set(ids)) {
      try {
        const d = coordinator.resolveDevice(id);
        const img = await coordinator.screenshot(id);
        const match = /^data:image\/(png|jpeg|svg\+xml);base64,(.+)$/.exec(img);
        if (!match) throw Error("ภาพไม่ถูกต้อง");
        const file =
          id.replace(/[^a-zA-Z0-9-]/g, "_") +
          "-" +
          Date.now() +
          "." +
          (match[1] === "svg+xml" ? "svg" : match[1]);
        await fs.promises.writeFile(
          path.join(folder.filePaths[0], file),
          Buffer.from(match[2], "base64"),
          { flag: "wx" },
        );
        results.push(d.serial + " สำเร็จ");
      } catch (e) {
        results.push(id + " " + e.message);
      }
    }
    return results;
  });
  bind("reserve", ({ id, minutes }) => coordinator.reserve(id, minutes));
  bind("link-routes", ({ ids, primary }) =>
    coordinator.linkRoutes(ids, primary),
  );
  bind("select-route", ({ id, independent }) =>
    coordinator.selectRoute(id, independent),
  );
  bind("test-stf", async (input) => ({
    count: (await coordinator.testStf(input)).count,
  }));
  bind("login-stf", async (id, _correlationId, advance) => {
    const client = coordinator.stf.get(id),
      actor = desktopSession;
    if (!client) throw Error("เชื่อมต่อ STF ด้วย token ก่อน");
    advance("session");
    await require("./stf-login.cjs").loginStf(
      window,
      client,
      () =>
        authorized() &&
        actor === desktopSession &&
        coordinator.stf.get(id) === client,
    );
    coordinator.emit("update");
  });
  bind("preview", (input) => coordinator.preview(input));
  bind("video-qa-save-source", (input) => coordinator.videoQaSaveSource(input));
  bind("video-qa-save-video", (input) => coordinator.videoQaSaveVideo(input));
  bind("video-qa-save-viewer", (input) => coordinator.videoQaSaveViewer(input));
  bind("video-qa-import-preview", (text) => coordinator.videoQaImportPreview(text));
  bind("video-qa-import", (text) => coordinator.videoQaImport(text));
  bind("video-qa-save-plan", (input) => coordinator.videoQaSavePlan(input));
  bind("video-qa-preview", (id) => coordinator.videoQaPreview(id));
  bind("video-qa-start", (id) => coordinator.videoQaStart(id));
  bind("video-qa-begin", (input) => coordinator.videoQaBegin(input));
  bind("video-qa-record", (input) => coordinator.videoQaRecord(input));
  bind("video-qa-observe", (input) => coordinator.videoQaObserve(input));
  bind("video-qa-control", (input) => coordinator.videoQaControl(input));
  bind("video-qa-export", async (id) => {
    const report = coordinator.videoQaReport(id);
    const result = await dialog.showSaveDialog(window, { defaultPath: "boxfleet-video-qa-report.json",
      filters: [{ name: "JSON", extensions: ["json"] }] });
    if (result.canceled || !result.filePath) return false;
    await fs.promises.writeFile(result.filePath, JSON.stringify(report, null, 2), { flag: "wx" });
    return true;
  });
  closeVideos = require("./recordings.cjs").registerRecordings(
    bind,
    dialog,
    () => window,
    coordinator,
  );
  let debounce;
  coordinator.on("update", () => {
    if (!debounce)
      debounce = setTimeout(() => {
        debounce = null;
        if (window && !window.isDestroyed()) {
          if (authorized())
            window.webContents.send(
              "boxfleet:update",
              coordinator.access.context.run(desktopSession, () =>
                coordinator.snapshot(),
              ),
            );
          else window.webContents.send("boxfleet:locked");
        }
      }, 100);
  });
  bind("media", (input) => coordinator.media(input));
  bind("probe-60", ({ deviceId, connectionId }) => coordinator.probe60(deviceId, connectionId));
  function detachedRequest(event, operation) {
    const entry = detachedWindows.get(event.sender.id);
    if (!entry || event.sender !== entry.win.webContents ||
        event.senderFrame !== entry.win.webContents.mainFrame || !authorized())
      throw Error("หน้าต่างควบคุมหรือ session ไม่ถูกต้อง");
    return coordinator.access.context.run(desktopSession, () => {
      const actor = coordinator.access.require("operator");
      const current = coordinator.resolveDevice(entry.deviceId);
      require("../backend/detached.cjs").checkBinding(entry, current, actor.id);
      coordinator.access.check(entry.deviceId);
      return operation(entry, current);
    });
  }
  ipcMain.handle("boxfleet:detached-snapshot", (event) => detachedRequest(event, (entry, device) => ({
    id: entry.deviceId, name: device.name || device.serial,
    capabilities: device.capabilities || [],
  })));
  ipcMain.handle("boxfleet:detached-media", (event, input) => detachedRequest(event, async (entry) => {
    if (input?.op === "open") {
      const result = await coordinator.media({ op: "open", deviceId: entry.deviceId,
        connectionId: entry.connectionId, boxSession: entry.boxSession, profile: input.profile });
      entry.handles.add(result.handle);
      return result;
    }
    if (!["read", "stop"].includes(input?.op) || !entry.handles.has(input.handle))
      throw Error("จอสดของหน้าต่างไม่ถูกต้อง");
    if (input.op === "stop") entry.handles.delete(input.handle);
    return coordinator.media(input);
  }));
  ipcMain.handle("boxfleet:detached-action", (event, action) => detachedRequest(event, (entry, device) => {
    require("../backend/detached.cjs").checkAction(action, device.capabilities);
    return coordinator.action(entry.deviceId, action, { connectionId: entry.connectionId,
      transportId: entry.transportId, boxSession: entry.boxSession });
  }));
  bind("open-detached", ({ deviceId, floating = false }) => {
    if (floating && !["win32", "darwin"].includes(process.platform))
      throw Error("โหมดลอยทับรองรับ Windows และ macOS");
    const device = coordinator.resolveDevice(deviceId);
    coordinator.access.check(deviceId);
    const cap = device.source === "DeviceFarmer STF" ? "live" : "screenshot";
    if (!device.capabilities?.includes(cap) || !device.capabilities.includes("tap"))
      throw Error("Provider หรือ session นี้ไม่รองรับจอควบคุมแยก");
    const existing = [...detachedWindows.values()].find((entry) => entry.deviceId === deviceId &&
      entry.connectionId === device.connectionId && entry.transportId === device.transportId &&
      entry.boxSession === device.boxSession && entry.hostId === device.hostId &&
      entry.actorId === coordinator.access.actor().id);
    if (existing) { existing.win.setAlwaysOnTop(floating); existing.win.focus(); return true; }
    const win = new BrowserWindow({ width: 520, height: 920, minWidth: 320, minHeight: 500,
      backgroundColor: "#0c1524", icon: appIcon, webPreferences: { preload: path.join(__dirname, "detached-preload.cjs"),
        contextIsolation: true, nodeIntegration: false, sandbox: true } });
    watchRenderer(win, "detached");
    if (floating) win.setAlwaysOnTop(true);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    const entry = { win, deviceId, connectionId: device.connectionId,
      transportId: device.transportId, boxSession: device.boxSession, hostId: device.hostId,
      actorId: coordinator.access.actor().id, handles: new Set() };
    const windowId = win.webContents.id;
    detachedWindows.set(windowId, entry);
    win.on("closed", () => {
      detachedWindows.delete(windowId);
      for (const handle of entry.handles)
        coordinator.access.context.run({ id: entry.actorId, role: "admin", expires: Infinity },
          () => coordinator.media({ op: "stop", handle }).catch(() => {}));
    });
    win.loadFile(path.join(__dirname, "detached.html"));
    return true;
  });
  bind("paste-desktop-clipboard", (input) =>
    require("../backend/desktop-clipboard.cjs").pasteDesktopClipboard({
      coordinator, clipboard, ...input,
    }));
  bind("wireless", (input, correlationId, advance) => {
    if (input.hostId === "local" && provider.tools.adb === "simulator")
      throw Error("จับคู่ Wi-Fi ได้ในโหมดอุปกรณ์จริง");
    if (input.hostId === "local") {
      advance("dispatch");
      return require("../backend/wireless.cjs").wireless(input);
    }
    const host = store.data.hosts.find((h) => h.id === input.hostId);
    if (!host) throw Error("ไม่พบโฮสต์ที่เลือก");
    advance("dispatch");
    return coordinator.requestHost(host, "POST", "/v1/wireless", { ...input, correlationId });
  });
  bind("restore-previous", async (_payload, _correlationId, advance) => {
    const file = store.file + ".previous";
    if (!fs.existsSync(file)) throw Error("ยังไม่มีสำเนาก่อนนำเข้า");
    advance("storage");
    store.import(JSON.parse(fs.readFileSync(file, "utf8")));
    coordinator.videoQaFrameHashes.clear();
    coordinator.resetStf();
    coordinator.remoteTokens.clear();
    coordinator.remoteDevices.clear();
    advance("refresh");
    await coordinator.refresh();
    log("DATA_RESTORED", { outcome: "succeeded" });
  });
  bind("helper-install", (id) =>
    coordinator.action(id, {
      type: "install",
      file: app.isPackaged
        ? path.join(process.resourcesPath, "box-input.apk")
        : path.resolve(__dirname, "../android-helper/prebuilt/box-input.apk"),
    }),
  );
  bind("save-folder", async () => {
    const r = await dialog.showOpenDialog(window, {
      properties: ["openDirectory"],
    });
    if (!r.canceled) coordinator.setSettings({ downloadDir: r.filePaths[0] });
  });
  for (const name of ["session", "login", "logout"]) bind(name, () => {});
  bind("snapshot", () => coordinator.snapshot());
  bind("refresh", () => coordinator.refresh());
  bind("detail", (id) => coordinator.detail(id));
  bind("action", ({ deviceId, action, connectionId, boxSession }) =>
    coordinator.action(deviceId, action, { connectionId, boxSession }),
  );
  bind("app-mutate", async ({ deviceId, type, package: pkg, connectionId }) => {
    if (!["app-clear", "app-uninstall"].includes(type) ||
        !/^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/.test(pkg || ""))
      throw Error("Package หรือคำสั่งไม่ถูกต้อง");
    const device = coordinator.resolveDevice(deviceId);
    if (device.connectionId !== connectionId) throw Error("การเชื่อมต่อเปลี่ยนแล้ว");
    const preview = coordinator.preview({ deviceIds: [deviceId], action: { type, package: pkg } });
    if (!preview[0]?.steps[0]?.supported)
      throw Error(preview[0]?.steps[0]?.reason || "เครื่องไม่รองรับคำสั่ง");
    const response = await dialog.showMessageBox(window, {
      type: "warning",
      buttons: ["ยกเลิก", "ยืนยันเป้าหมายและส่ง"],
      defaultId: 0,
      cancelId: 0,
      message: type === "app-clear" ? "ล้างข้อมูลแอปบนเครื่องนี้?" : "ถอนติดตั้งแอปจากเครื่องนี้?",
      detail: `เครื่อง: ${device.name || device.serial}\nID: ${device.id}\nPackage: ${pkg}`,
    });
    if (response.response !== 1) return false;
    return coordinator.action(deviceId, { type, package: pkg }, { connectionId, trustedAppMutation: true });
  });
  bind("batch", (input) => coordinator.batch(input));
  bind("cancel-job", (jobId) => coordinator.cancelJob(jobId));
  bind("pause-job", (jobId) => coordinator.pauseJob(jobId));
  bind("resume-job", (jobId) => coordinator.resumeJob(jobId));
  bind("retry-failed", (jobId) => coordinator.retryFailed(jobId));
  bind("set-device", (input) => coordinator.setDevice(input));
  bind("set-group", (input) => coordinator.setGroup(input));
  bind("delete-group", (id) => coordinator.deleteGroup(id));
  bind("screenshot", (id) => coordinator.screenshot(id));
  bind("save-screenshot", async (id) => {
    const device = coordinator.devices().find((item) => item.id === id);
    if (!device) throw new Error("Device not found");
    const image = await coordinator.screenshot(id);
    const match = image.match(
      /^data:image\/(png|jpeg|svg\+xml);base64,([A-Za-z0-9+/=]+)$/,
    );
    if (!match) throw new Error("Unsupported screenshot format");
    const extension = match[1] === "svg+xml" ? "svg" : match[1];
    const label = (device.name || device.serial)
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .slice(0, 40);
    const result = await dialog.showSaveDialog(window, {
      defaultPath: path.join(
        store.data.settings.downloadDir || "",
        `${label}-${Date.now()}.${extension}`,
      ),
    });
    if (result.canceled || !result.filePath) return false;
    fs.writeFileSync(result.filePath, Buffer.from(match[2], "base64"));
    return true;
  });
  bind("start-recording", async ({ id, connectionId }, _correlationId, advance) => {
    const device = coordinator.devices().find((item) => item.id === id);
    if (!device) throw new Error("Device not found");
    coordinator.access.check(id);
    if (!connectionId || device.connectionId !== connectionId || device.hostId !== coordinator.agent.hostId ||
        device.platform?.startsWith("iOS") || device.source === "DeviceFarmer STF")
      throw Error("เครื่องหรือการเชื่อมต่อไม่รองรับการบันทึก MP4");
    const label = (device.name || device.serial)
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .slice(0, 40);
    advance("selection");
    const result = await dialog.showSaveDialog(window, {
      defaultPath: path.join(
        store.data.settings.downloadDir || "",
        `${label}-${Date.now()}.mp4`,
      ),
      filters: [{ name: "MP4 video", extensions: ["mp4"] }],
    });
    if (result.canceled || !result.filePath) return false;
    advance("dispatch");
    return coordinator.startRecording(id, result.filePath, connectionId);
  });
  bind("stop-recording", (id, _correlationId, advance) => { advance("dispatch"); return coordinator.stopRecording(id); });
  bind("save-macro", (input) => coordinator.saveMacro(input));
  bind("run-macro", (input) => coordinator.runMacro(input));
  bind("save-script", (input) => coordinator.saveScript(input));
  bind("run-script", (input) => coordinator.runScript(input));
  bind("save-command", (input) => coordinator.saveCommand(input));
  bind("delete-command", (id) => coordinator.deleteCommand(id));
  bind("delete-macro", (id) => coordinator.deleteMacro(id));
  bind("set-schedule", (input) => coordinator.setSchedule(input));
  bind("delete-schedule", (id) => coordinator.deleteSchedule(id));
  bind("add-host", (input) => coordinator.addHost(input));
  bind("reauth-host", (input) => coordinator.reauthHost(input));
  bind("remove-host", (id) => coordinator.removeHost(id));
  bind("set-settings", (input) => coordinator.setSettings(input));
  bind("select-adb-key", async (_payload, _correlationId, advance) => {
    coordinator.access.require("admin");
    if (coordinator.agent.provider instanceof require("../backend/providers.cjs").SimProvider)
      throw Error("โหมดจำลองไม่ใช้ ADB key");
    coordinator.assertAdbRestartSafe();
    advance("selection");
    const choice = await dialog.showOpenDialog(window, { properties: ["openFile"], title: "เลือก ADB private key ที่ได้รับอนุญาต" });
    if (choice.canceled || !choice.filePaths[0]) return false;
    advance("validation");
    const key = await require("../backend/adb-key.cjs").inspectKey(choice.filePaths[0]);
    const decision = await dialog.showMessageBox(window, {
      type: "warning", buttons: ["ยกเลิก", "เปลี่ยนกุญแจและรีสตาร์ต ADB"],
      defaultId: 0, cancelId: 0,
      message: "เปลี่ยน ADB key สำหรับโฮสต์นี้?",
      detail: `ลายนิ้วมือ SHA-256: ${key.fingerprint}\nADB server จะรีสตาร์ต และเครื่องต้องอนุญาต public key นี้ไว้ก่อน`,
    });
    if (decision.response !== 1) return false;
    if ((await require("../backend/adb-key.cjs").inspectKey(key.file)).fingerprint !== key.fingerprint)
      throw Error("ADB key เปลี่ยนหลังตรวจ กรุณาเลือกใหม่");
    coordinator.beginAdbRestart();
    try {
      advance("dispatch");
      await require("../backend/adb-key.cjs").activateKey(key.file);
      advance("refresh");
      await coordinator.refreshAfterAdbRestart();
    } finally { coordinator.adbRestarting = false; }
    return { fingerprint: key.fingerprint };
  });
  bind("choose-file", async () => {
    const result = await dialog.showOpenDialog(window, {
      properties: ["openFile"],
    });
    return result.canceled ? null : result.filePaths[0];
  });
  bind("prepare-slot-files", async ({ deviceIds, mediaScan }) => {
    coordinator.access.require("admin");
    const result = await dialog.showOpenDialog(window, { properties: ["openDirectory"] });
    if (result.canceled || !result.filePaths[0]) return null;
    return coordinator.prepareSlotFiles(result.filePaths[0], deviceIds, mediaScan);
  });
  bind("run-slot-files", (token) => coordinator.runSlotFiles(token));
  bind("export-app", async ({ deviceId, package: pkg, connectionId }) => {
    const device = coordinator.resolveDevice(deviceId);
    const name = String(pkg || "").replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 100);
    if (!name) throw Error("ระบุ Package");
    const preview = coordinator.preview({ deviceIds: [deviceId], action: { type: "app-export-bundle", package: pkg } });
    if (!preview[0]?.steps[0]?.supported)
      throw Error(preview[0]?.steps[0]?.reason || "เครื่องไม่รองรับการส่งออก APK");
    if (device.connectionId !== connectionId) throw Error("การเชื่อมต่อเปลี่ยนแล้ว");
    const result = await dialog.showOpenDialog(window, {
      defaultPath: store.data.settings.downloadDir || undefined,
      properties: ["openDirectory"],
      title: `เลือกโฟลเดอร์รับ base และ split APK ของ ${name}`,
    });
    if (result.canceled || !result.filePaths[0]) return false;
    return coordinator.exportAppBundle(device.id, pkg, result.filePaths[0], connectionId);
  });
  bind("export-data", async (_payload, _correlationId, advance) => {
    advance("selection");
    const result = await dialog.showSaveDialog(window, {
      defaultPath: "boxfleet-backup.json",
    });
    if (result.canceled || !result.filePath) return false;
    advance("storage");
    fs.writeFileSync(result.filePath, JSON.stringify(store.export(), null, 2));
    return true;
  });
  bind("import-data", async (_payload, _correlationId, advance) => {
    advance("selection");
    const result = await dialog.showOpenDialog(window, {
      filters: [{ name: "BoxFleet backup", extensions: ["json"] }],
      properties: ["openFile"],
    });
    if (result.canceled) return false;
    advance("validation");
    store.import(JSON.parse(fs.readFileSync(result.filePaths[0], "utf8")));
    coordinator.videoQaFrameHashes.clear();
    coordinator.resetStf();
    coordinator.remoteTokens.clear();
    coordinator.remoteDevices.clear();
    coordinator.remoteErrors.clear();
    coordinator.lastDeviceStates.clear();
    coordinator.lastDeviceConnections.clear();
    coordinator.lastHostStates.clear();
    advance("refresh");
    await coordinator.refresh();
    log("DATA_IMPORTED", { outcome: "succeeded" });
    return true;
  });
  bind("diagnostics", async () => {
    try {
    const result = await dialog.showSaveDialog(window, {
      defaultPath: "boxfleet-diagnostics.json",
    });
    if (result.canceled || !result.filePath) return false;
    const snapshot = coordinator.snapshot();
    fs.writeFileSync(
      result.filePath,
      JSON.stringify(
        require("../backend/diagnostics.cjs").diagnostics(snapshot),
        null,
        2,
      ),
    );
    log("DIAGNOSTICS_EXPORTED", { outcome: "succeeded" });
    return true;
    } catch (error) { log("DIAGNOSTICS_EXPORT_FAILED", { outcome: "failed", reasonCode: "storage" }); throw error; }
  });
  bind("export-diagnostic-log", async (hours) => {
    if (![24, 168, 336].includes(hours)) throw Error("ช่วงเวลาวินิจฉัยไม่ถูกต้อง");
    const result = await dialog.showSaveDialog(window, { defaultPath: "boxfleet-diagnostic-log.json",
      filters: [{ name: "JSON", extensions: ["json"] }] });
    if (result.canceled || !result.filePath) return false;
    try {
      const aliasSalt = require("node:crypto").randomBytes(32);
      const bundle = await diagnosticLog.export(hours, 10000, aliasSalt);
      const agents = store.data.hosts.filter((host) => host.kind !== "stf")
        .sort((a, b) => Date.parse(coordinator.hostMetrics.get(b.id)?.lastSeen || "1970-01-01T00:00:00.000Z") -
          Date.parse(coordinator.hostMetrics.get(a.id)?.lastSeen || "1970-01-01T00:00:00.000Z"));
      const agentEvidence = new Array(agents.length);
      const sourceAlias = (host) => require("node:crypto").createHmac("sha256", aliasSalt)
        .update(`hostId:${diagnosticLog.storedIdentifier("hostId", host.id)}`).digest("hex").slice(0, 16);
      let nextAgent = 0;
      const includedAgents = Math.min(16, agents.length);
      for (let index = includedAgents; index < agents.length; index++)
        agentEvidence[index] = { sourceIndex: index, sourceAlias: sourceAlias(agents[index]),
          status: "skipped", reasonCode: "validation" };
      await Promise.all(Array.from({ length: Math.min(4, includedAgents) }, async () => {
        while (nextAgent < includedAgents) {
          const index = nextAgent++;
          try {
            const remote = await coordinator.requestHost(agents[index], "GET", `/v1/diagnostic?hours=${hours}`);
            agentEvidence[index] = require("./diagnostic-agent-evidence.cjs")
              .agentEvidence(remote, index, sourceAlias(agents[index]), aliasSalt, bundle);
          } catch { agentEvidence[index] = { sourceIndex: index,
            sourceAlias: sourceAlias(agents[index]), status: "unavailable", reasonCode: "unknown" }; }
        }
      }));
      bundle.agentEvidence = agentEvidence;
      bundle.agentSourcesTotal = agents.length;
      bundle.agentSourcesSkipped = agents.length - includedAgents;
      bundle.agentSourcesUnavailable = agentEvidence.filter((item) => item.status === "unavailable").length;
      bundle.truncatedCount += agentEvidence.reduce((sum, item) => sum + (item.status === "available" ? item.truncatedCount : 0), 0);
      bundle.lostEventsKnown += agentEvidence.reduce((sum, item) => sum + (item.status === "available" ? item.lostEventsKnown : 0), 0);
      bundle.truncated ||= bundle.truncatedCount > 0 || bundle.agentSourcesSkipped > 0 ||
        agentEvidence.some((item) => item.status === "available" && item.truncated);
      await fs.promises.writeFile(result.filePath, JSON.stringify(bundle, null, 2), { mode: 0o600 });
      log("LOG_EXPORTED", { outcome: "succeeded", count: bundle.events.length });
      return true;
    } catch (error) { log("LOG_EXPORT_FAILED", { outcome: "failed", reasonCode: "storage" }); throw error; }
  });
  createWindow();
  coordinator.start();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

let closingLog = false;
app.on("before-quit", (event) => {
  operatorServer?.close();
  coordinator?.close();
  if (diagnosticLog && !closingLog) {
    event.preventDefault();
    closingLog = true;
    log("APP_STOPPED", { outcome: "stopped", appVersion: app.getVersion() });
    Promise.allSettled([Promise.resolve().then(() => closeVideos?.()), diagnosticLog.close()])
      .finally(() => { diagnosticLog.finishRun(); app.quit(); });
  }
});
process.on("uncaughtExceptionMonitor", () => {
  log("PROCESS_ERROR", { outcome: "failed", reasonCode: "process" });
  diagnosticLog?.drain(Infinity);
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
