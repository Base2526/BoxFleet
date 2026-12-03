const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { JsonStore } = require("../backend/store.cjs");
const { DeviceAgent, Coordinator } = require("../backend/core.cjs");

let coordinator, operatorServer, closeVideos;
let window, desktopSession;
const docsUrl = "https://github.com/Genymobile/scrcpy";

function createWindow() {
  window = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 920,
    minHeight: 650,
    backgroundColor: "#0c1524",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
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
  "media",
]);
const operatorOps = new Set([
  "reserve",
  "action",
  "batch",
  "cancel-job",
  "retry-failed",
  "choose-file",
  "save-macro",
  "run-macro",
  "set-device",
  "set-group",
  "capture-many",
  "start-recording",
  "stop-recording",
  "video-file",
]);
function authorized() {
  return !coordinator.accounts || desktopSession?.expires > Date.now();
}
function bind(name, fn) {
  ipcMain.handle("box:" + name, async (event, payload) => {
    if (
      !window ||
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame
    )
      throw Error("หน้าต่างไม่ตรงกับ session");
    if (name === "session")
      return {
        required: !authorized(),
        role: desktopSession?.role || (!coordinator.accounts ? "admin" : null),
      };
    if (name === "login") {
      const nextSession = require("../backend/access.cjs").authenticate(
        "Bearer " + payload,
        coordinator.accounts || [],
      );
      if (desktopSession) {
        desktopSession.revoked = true;
        await coordinator.endActor(desktopSession.id);
      }
      desktopSession = nextSession;
      return { role: desktopSession.role };
    }
    if (name === "logout") {
      const old = desktopSession;
      desktopSession = null;
      if (old) {
        old.revoked = true;
        await coordinator.endActor(old.id);
      }
      return;
    }
    if (!authorized()) throw Error("กรุณาเข้าสู่ระบบ");
    return coordinator.access.context.run(desktopSession, () => {
      coordinator.access.require(
        viewerOps.has(name)
          ? "viewer"
          : operatorOps.has(name)
            ? "operator"
            : "admin",
      );
      return fn(payload);
    });
  });
}

app.whenReady().then(() => {
  const store = new JsonStore(
    path.join(app.getPath("userData"), "box-phone-data.json"),
  );
  const provider = require("../backend/fleet.cjs").createProvider();
  coordinator = new Coordinator({
    store,
    agent: new DeviceAgent({ provider }),
  });
  operatorServer = require("../backend/operator.cjs").startOperator(
    coordinator,
    process.env.BOX_PHONE_OPERATOR_CONFIG,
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
  bind("login-stf", async (id) => {
    const client = coordinator.stf.get(id),
      actor = desktopSession;
    if (!client) throw Error("เชื่อมต่อ STF ด้วย token ก่อน");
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
              "box:update",
              coordinator.access.context.run(desktopSession, () =>
                coordinator.snapshot(),
              ),
            );
          else window.webContents.send("box:locked");
        }
      }, 100);
  });
  bind("media", (input) => coordinator.media(input));
  bind("wireless", (input) => {
    if (input.hostId === "local" && provider.tools.adb === "simulator")
      throw Error("จับคู่ Wi-Fi ได้ในโหมดอุปกรณ์จริง");
    if (input.hostId === "local")
      return require("../backend/wireless.cjs").wireless(input);
    const host = store.data.hosts.find((h) => h.id === input.hostId);
    if (!host) throw Error("ไม่พบโฮสต์ที่เลือก");
    return coordinator.requestHost(host, "POST", "/v1/wireless", input);
  });
  bind("restore-previous", async () => {
    const file = store.file + ".previous";
    if (!fs.existsSync(file)) throw Error("ยังไม่มีสำเนาก่อนนำเข้า");
    store.import(JSON.parse(fs.readFileSync(file, "utf8")));
    coordinator.resetStf();
    coordinator.remoteTokens.clear();
    coordinator.remoteDevices.clear();
    await coordinator.refresh();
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
  bind("batch", (input) => coordinator.batch(input));
  bind("cancel-job", (jobId) => coordinator.cancelJob(jobId));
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
  bind("open-mirror", (id) => coordinator.openMirror(id));
  bind("stop-mirror", (id) => coordinator.stopMirror(id));
  bind("start-recording", async (id) => {
    const device = coordinator.devices().find((item) => item.id === id);
    if (!device) throw new Error("Device not found");
    const label = (device.name || device.serial)
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .slice(0, 40);
    const result = await dialog.showSaveDialog(window, {
      defaultPath: path.join(
        store.data.settings.downloadDir || "",
        `${label}-${Date.now()}.mp4`,
      ),
      filters: [{ name: "MP4 video", extensions: ["mp4"] }],
    });
    if (result.canceled || !result.filePath) return false;
    return coordinator.startRecording(id, result.filePath);
  });
  bind("stop-recording", (id) => coordinator.stopRecording(id));
  bind("save-macro", (input) => coordinator.saveMacro(input));
  bind("run-macro", (input) => coordinator.runMacro(input));
  bind("delete-macro", (id) => coordinator.deleteMacro(id));
  bind("set-schedule", (input) => coordinator.setSchedule(input));
  bind("delete-schedule", (id) => coordinator.deleteSchedule(id));
  bind("add-host", (input) => coordinator.addHost(input));
  bind("reauth-host", (input) => coordinator.reauthHost(input));
  bind("remove-host", (id) => coordinator.removeHost(id));
  bind("set-settings", (input) => coordinator.setSettings(input));
  bind("choose-file", async () => {
    const result = await dialog.showOpenDialog(window, {
      properties: ["openFile"],
    });
    return result.canceled ? null : result.filePaths[0];
  });
  bind("export-data", async () => {
    const result = await dialog.showSaveDialog(window, {
      defaultPath: "box-phone-backup.json",
    });
    if (result.canceled || !result.filePath) return false;
    fs.writeFileSync(result.filePath, JSON.stringify(store.export(), null, 2));
    return true;
  });
  bind("import-data", async () => {
    const result = await dialog.showOpenDialog(window, {
      filters: [{ name: "Box Phone backup", extensions: ["json"] }],
      properties: ["openFile"],
    });
    if (result.canceled) return false;
    store.import(JSON.parse(fs.readFileSync(result.filePaths[0], "utf8")));
    coordinator.resetStf();
    coordinator.remoteTokens.clear();
    coordinator.remoteDevices.clear();
    coordinator.remoteErrors.clear();
    coordinator.lastDeviceStates.clear();
    await coordinator.refresh();
    return true;
  });
  bind("diagnostics", async () => {
    const result = await dialog.showSaveDialog(window, {
      defaultPath: "box-phone-diagnostics.json",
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
    return true;
  });
  createWindow();
  coordinator.start();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("before-quit", () => {
  closeVideos?.();
  operatorServer?.close();
  coordinator?.close();
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
