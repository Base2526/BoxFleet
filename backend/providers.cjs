const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { env } = require("./env.cjs");

function executable(name, extras = []) {
  const suffix = process.platform === "win32" ? ".exe" : "";
  const override = process.env[`${name.toUpperCase()}_PATH`];
  const paths = [
    override,
    ...extras,
    ...String(process.env.PATH || "")
      .split(path.delimiter)
      .map((dir) => path.join(dir, name + suffix)),
  ];
  return (
    paths.find((candidate) => candidate && fs.existsSync(candidate)) || null
  );
}

function adbPath() {
  const sdk =
    process.env.ANDROID_HOME ||
    process.env.ANDROID_SDK_ROOT ||
    path.join(os.homedir(), "Library", "Android", "sdk");
  return executable("adb", [
    path.join(
      sdk,
      "platform-tools",
      process.platform === "win32" ? "adb.exe" : "adb",
    ),
  ]);
}

function scrcpyPath() {
  return executable(
    "scrcpy",
    process.platform === "darwin"
      ? ["/opt/homebrew/bin/scrcpy", "/usr/local/bin/scrcpy"]
      : [],
  );
}

function inspectMp4File(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size < 16) return { exists: false, bytes: stat.size };
    const fd = fs.openSync(file, "r");
    try {
      const header = Buffer.alloc(8);
      fs.readSync(fd, header, 0, 8, 0);
      return { exists: header.toString("ascii", 4, 8) === "ftyp", bytes: stat.size };
    } finally { fs.closeSync(fd); }
  } catch { return { exists: false, bytes: 0 }; }
}

function run(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        timeout: options.timeout || 15000,
        maxBuffer: options.maxBuffer || 12 * 1024 * 1024,
        encoding: options.binary ? "buffer" : "utf8",
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error)
          reject(
            Object.assign(
              new Error(
                error.killed
                  ? "หมดเวลารอผลจากเครื่อง"
                  : String(stderr || "คำสั่งภายนอกไม่สำเร็จ").trim(),
              ),
              { unknown: !!error.killed },
            ),
          );
        else resolve(stdout);
      },
    );
  });
}

function validateSerial(serial) {
  if (
    typeof serial !== "string" ||
    !serial ||
    serial.length > 180 ||
    /[\r\n]/.test(serial)
  )
    throw new Error("Invalid device serial");
  return serial;
}

function validatePoint(n) {
  if (!Number.isInteger(n) || n < 0 || n > 20000)
    throw new Error("Invalid screen coordinate");
  return String(n);
}

function mediaIndexConfirmed(output, name, bytes) {
  if (!/^[a-zA-Z0-9_.-]+$/.test(name) || !Number.isSafeInteger(bytes)) return false;
  return String(output).split(/\r?\n/).some((line) =>
    /^Row:\s*\d+\s/.test(line) &&
    /\b_id=\d+\b/.test(line) &&
    line.includes(`/DCIM/${name},`) &&
    new RegExp(`\\b_size=${bytes}(?:,|\\s|$)`).test(line));
}

class AdbProvider {
  constructor() {
    this.mirrors = new Map();
    this.recordings = new Map();
  }
  get tools() {
    return {
      adb: adbPath(),
      scrcpy: scrcpyPath(),
      adbKeyConfigured: Boolean(process.env.ADB_VENDOR_KEYS || fs.existsSync(path.join(os.homedir(), ".android", "adbkey"))),
    };
  }
  async list() {
    const adb = adbPath();
    if (!adb)
      throw new Error(
        "ADB not found. Install Android SDK Platform Tools or set ADB_PATH.",
      );
    const output = await run(adb, ["devices", "-l"], { timeout: 10000 });
    return output
      .split(/\r?\n/)
      .slice(1)
      .filter((line) => line.trim() && !line.startsWith("*"))
      .map((line) => {
        const [serial, state, ...parts] = line.trim().split(/\s+/);
        const fields = Object.fromEntries(
          parts
            .filter((part) => part.includes(":"))
            .map((part) => {
              const index = part.indexOf(":");
              return [part.slice(0, index), part.slice(index + 1)];
            }),
        );
        return {
          serial,
          state,
          model: (fields.model || "Android").replaceAll("_", " "),
          product: fields.product || "",
          transportId: fields.transport_id || null,
          usbPath: fields.usb || null,
        };
      });
  }
  async detail(serial) {
    validateSerial(serial);
    const adb = adbPath();
    const [version, battery, size, route, storage] = await Promise.allSettled([
      run(adb, ["-s", serial, "shell", "getprop", "ro.build.version.release"], {
        timeout: 4000,
      }),
      run(adb, ["-s", serial, "shell", "dumpsys", "battery"], {
        timeout: 4000,
      }),
      run(adb, ["-s", serial, "shell", "wm", "size"], { timeout: 4000 }),
      run(adb, ["-s", serial, "shell", "ip", "-4", "addr", "show", "wlan0"], {
        timeout: 4000,
      }),
      run(adb, ["-s", serial, "shell", "df", "-k", "/data"], { timeout: 4000 }),
    ]);
    const batteryText = battery.status === "fulfilled" ? battery.value : "";
    const sizeText = size.status === "fulfilled" ? size.value : "";
    const routeText = route.status === "fulfilled" ? route.value : "";
    const storageText = storage.status === "fulfilled" ? storage.value : "";
    const storageLine = storageText.trim().split(/\r?\n/).at(-1) || "";
    const storageColumns = storageLine.trim().split(/\s+/);
    return {
      android: version.status === "fulfilled" ? version.value.trim() : "",
      battery: /level:\s*\d+/.test(batteryText)
        ? Number(batteryText.match(/level:\s*(\d+)/)[1])
        : null,
      readAt: new Date().toISOString(),
      resolution: sizeText.match(/(\d+x\d+)/)?.[1] || "",
      ip: routeText.match(/inet\s+(\d+\.\d+\.\d+\.\d+)/)?.[1] || "",
      storageFreeMb:
        storageColumns.length >= 4 && /^\d+$/.test(storageColumns[3])
          ? Math.round(Number(storageColumns[3]) / 1024)
          : null,
    };
  }
  async action(serial, action, transportId) {
    validateSerial(serial);
    if (!action || typeof action !== "object")
      throw new Error("Invalid action");
    const adb = adbPath();
    if (!adb) throw new Error("ADB not found");
    const prefix = transportId ? ["-t", String(transportId)] : ["-s", serial];
    if (action.type === "app-list") {
      const output = await run(adb, [...prefix, "shell", "pm", "list", "packages", "-3"], { timeout: 10000 });
      const lines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      if (lines.some((line) => !/^package:[a-zA-Z0-9_.]+$/.test(line)))
        throw Error("Android ไม่ยืนยันรายการแอป: " + output.slice(0, 200));
      return lines.map((line) => line.slice(8)).sort().join("\n");
    }
    if (action.type === "app-foreground") {
      const output = await run(adb, [...prefix, "shell", "dumpsys", "activity", "activities"], { timeout: 10000 });
      const pkg = output.match(/mResumedActivity:[^\n]*?\s([a-zA-Z0-9_.]+)\/[a-zA-Z0-9_.$]+/)?.[1] ||
        output.match(/topResumedActivity=[^\n]*?\s([a-zA-Z0-9_.]+)\/[a-zA-Z0-9_.$]+/)?.[1];
      if (!pkg) throw Error("Android ไม่ยืนยันแอปที่อยู่หน้าจอ");
      return pkg;
    }
    if (["app-stop", "app-clear", "app-uninstall", "app-export"].includes(action.type) &&
        !/^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/.test(action.package || ""))
      throw Error("Package ไม่ถูกต้อง");
    if (action.type === "app-export-bundle") {
      const bundle = require("./apk-export.cjs");
      if (!bundle.packageName.test(action.package || "")) throw Error("Package ไม่ถูกต้อง");
      const paths = bundle.parsePaths(await run(adb, [...prefix, "shell", "pm", "path", action.package], { timeout: 10000 }));
      let total = 0;
      const parts = [];
      for (const source of paths) {
        const bytes = await run(adb, [...prefix, "exec-out", "cat", source], { timeout: 120000, binary: true, maxBuffer: bundle.maxPart + 1024 });
        total += bytes.length;
        if (!bytes.length || bytes.length > bundle.maxPart || total > bundle.maxTotal)
          throw Error("ชุด APK เกินขนาดที่รองรับ");
        parts.push({ name: path.posix.basename(source), bytes: bytes.toString("base64"),
          sha256: require("node:crypto").createHash("sha256").update(bytes).digest("hex") });
      }
      const stillPresent = (await this.list()).some((item) => item.serial === serial && item.state === "device" &&
        (!transportId || item.transportId === String(transportId)));
      if (!stillPresent) throw Error("การเชื่อมต่อเปลี่ยนระหว่างส่งออก APK");
      return parts;
    }
    if (action.type === "app-export") {
      if (typeof action.file !== "string" || !path.isAbsolute(action.file) || path.extname(action.file).toLowerCase() !== ".apk")
        throw Error("ไฟล์ปลายทาง APK ไม่ถูกต้อง");
      const output = await run(adb, [...prefix, "shell", "pm", "path", action.package], { timeout: 10000 });
      const apk = output.split(/\r?\n/).find((line) => line.startsWith("package:") && /\/base\.apk$/.test(line.trim()))?.slice(8);
      if (!apk || !/^\/[a-zA-Z0-9_./~+=-]+\.apk$/.test(apk) || apk.includes(".."))
        throw Error("ไม่พบ base APK ของแอปนี้");
      return String(await run(adb, [...prefix, "pull", apk, action.file], { timeout: 120000 })).trim();
    }
    if (action.type === "element") {
      const remote =
        "/data/local/tmp/box-" + require("crypto").randomUUID() + ".xml";
      try {
        await run(adb, [...prefix, "shell", "uiautomator", "dump", remote]);
        const xml = await run(adb, [...prefix, "exec-out", "cat", remote]);
        const point = require("./targets.cjs").findTarget(xml, action.selector);
        return run(adb, [
          ...prefix,
          "shell",
          "input",
          "tap",
          String(point.x),
          String(point.y),
        ]);
      } finally {
        await run(adb, [...prefix, "shell", "rm", "-f", remote]).catch(
          () => {},
        );
      }
    }
    if (action.normalized) {
      const png = await run(adb, [...prefix, "exec-out", "screencap", "-p"], {
        binary: true,
      });
      const width = png.readUInt32BE(16),
        height = png.readUInt32BE(20);
      action = { ...action };
      for (const k of ["x", "x2", "y", "y2"])
        if (k in action) {
          if (!Number.isFinite(action[k]) || action[k] < 0 || action[k] > 1)
            throw Error("พิกัดสัดส่วนผิดรูปแบบ");
          action[k] = Math.round(
            action[k] * ((k.startsWith("x") ? width : height) - 1),
          );
        }
    }
    let args;
    switch (action.type) {
      case "home":
        args = ["shell", "input", "keyevent", "3"];
        break;
      case "back":
        args = ["shell", "input", "keyevent", "4"];
        break;
      case "recent":
        args = ["shell", "input", "keyevent", "187"];
        break;
      case "power":
        args = ["shell", "input", "keyevent", "26"];
        break;
      case "volume-up":
        args = ["shell", "input", "keyevent", "24"];
        break;
      case "volume-down":
        args = ["shell", "input", "keyevent", "25"];
        break;
      case "clipboard-copy":
        args = ["shell", "input", "keyevent", "278"];
        break;
      case "clipboard-paste":
        args = ["shell", "input", "keyevent", "279"];
        break;
      case "notifications-open":
        args = ["shell", "cmd", "statusbar", "expand-notifications"];
        break;
      case "notifications-close":
        args = ["shell", "cmd", "statusbar", "collapse"];
        break;
      case "tap":
        args = [
          "shell",
          "input",
          "tap",
          validatePoint(action.x),
          validatePoint(action.y),
        ];
        break;
      case "long-press":
        args = [
          "shell",
          "input",
          "swipe",
          validatePoint(action.x),
          validatePoint(action.y),
          validatePoint(action.x),
          validatePoint(action.y),
          String(Math.min(Math.max(Number(action.duration) || 800, 250), 5000)),
        ];
        break;
      case "swipe":
        args = [
          "shell",
          "input",
          "swipe",
          validatePoint(action.x),
          validatePoint(action.y),
          validatePoint(action.x2),
          validatePoint(action.y2),
          String(Math.min(Math.max(Number(action.duration) || 350, 100), 5000)),
        ];
        break;
      case "text": {
        const value = String(action.text || "");
        if (!value || value.length > 2000)
          throw new Error("Text must contain 1–2000 characters");
        if (!/^[A-Za-z0-9 ._@-]+$/.test(value) || action.paste) {
          const encoded = Buffer.from(value, "utf8").toString("base64");
          const result = await run(adb, [
            ...prefix,
            "shell",
            "am",
            "instrument",
            "-w",
            "-e",
            "payload",
            encoded,
            "th.boxphone.input/.Writer",
          ]);
          if (result.includes("boxResult=unknown"))
            throw Object.assign(Error("ส่งแล้ว แต่ยืนยันข้อความในช่องกรอกไม่ได้"), {
              unknown: true,
            });
          if (!result.includes("boxResult=verified"))
            throw Error("ตรวจ BoxFleet Input และเลือกช่องที่อนุญาตให้แก้ข้อความ");
          return "ตรวจข้อความในช่องกรอกแล้ว";
        }
        args = ["shell", "input", "text", value.replaceAll(" ", "%s")];
        break;
      }
      case "helper-status":
        return (
          await run(adb, [
            ...prefix,
            "shell",
            "pm",
            "list",
            "packages",
            "th.boxphone.input",
          ])
        ).includes("package:th.boxphone.input")
          ? "ติดตั้งแล้ว"
          : "ยังไม่ได้ติดตั้ง";
      case "helper-remove":
        args = ["uninstall", "th.boxphone.input"];
        break;
      case "launch": {
        if (!/^[a-zA-Z0-9_.]+$/.test(action.package || ""))
          throw new Error("Invalid package name");
        args = ["shell", "monkey", "-p", action.package, "1"];
        break;
      }
      case "app-stop":
        args = ["shell", "am", "force-stop", action.package];
        break;
      case "app-clear":
        args = ["shell", "pm", "clear", action.package];
        break;
      case "app-uninstall":
        args = ["uninstall", action.package];
        break;
      case "install": {
        const file = String(action.file || "");
        if (
          !path.isAbsolute(file) ||
          !fs.existsSync(file) ||
          path.extname(file).toLowerCase() !== ".apk"
        )
          throw new Error("Choose an existing APK file");
        args = ["install", "-r", file];
        break;
      }
      case "push": {
        const file = String(action.file || "");
        if (
          !path.isAbsolute(file) ||
          !fs.existsSync(file) ||
          !fs.statSync(file).isFile()
        )
          throw new Error("Choose an existing file");
        if (action.mediaScan && !/\.(?:jpe?g|png|gif|webp|mp4|mov|mkv)$/i.test(file))
          throw Error("คลังสื่อรองรับเฉพาะรูปและวิดีโอ");
        if (action.mediaScan && !/^[a-zA-Z0-9_.-]+$/.test(path.basename(file)))
          throw Error("ชื่อไฟล์คลังสื่อต้องใช้อักษรอังกฤษ ตัวเลข จุด ขีด หรือขีดล่าง");
        args = ["push", file, `${action.mediaScan ? "/sdcard/DCIM" : "/sdcard/Download"}/${path.basename(file)}`];
        break;
      }
      default:
        throw new Error(`Unsupported action: ${action.type}`);
    }
    const result = String(
      await run(adb, [...prefix, ...args], {
        timeout: Math.min(
          120000,
          Math.max(
            1000,
            Number(action.timeoutMs) ||
              (["install", "push"].includes(action.type) ? 120000 : 15000),
          ),
        ),
      }).catch((error) => {
        if (args[1] === "input" && /SecurityException:[^\n]*INJECT_EVENTS/.test(error.message))
          throw Error("โทรศัพท์ปฏิเสธคำสั่งควบคุม บน Xiaomi ให้เปิด USB debugging (Security settings) ในตัวเลือกสำหรับนักพัฒนา แล้วรีสตาร์ตและเชื่อมต่อใหม่");
        throw error;
      }),
    ).trim();
    if (["app-clear", "app-uninstall"].includes(action.type) && !/^Success\b/.test(result))
      throw Error(result || "Android ไม่ยืนยันคำสั่งจัดการแอป");
    if (action.type === "launch" && /No activities found|Error|Failure/i.test(result))
      throw Error("Android ไม่ยืนยันการเปิดแอป: " + result.slice(0, 200));
    if (action.type === "app-stop" && /Error|Failure|Exception/i.test(result))
      throw Error("Android ไม่ยืนยันการหยุดแอป: " + result.slice(0, 200));
    if (["notifications-open", "notifications-close"].includes(action.type) &&
        /Unknown|Error|Failure|Exception/i.test(result))
      throw Error("Android ไม่รองรับคำสั่ง notification: " + result.slice(0, 200));
    if (action.type === "app-stop") {
      try {
        const processes = String(await run(adb, [...prefix, "shell", "ps", "-A"], { timeout: 10000 }));
        const active = processes.split(/\r?\n/).slice(1).some((line) => {
          const name = line.trim().split(/\s+/).at(-1);
          return name === action.package || name?.startsWith(action.package + ":");
        });
        if (active) throw Error("แอปยังมี process หลังสั่งหยุด");
        return "Android ยืนยันว่าไม่พบ process ของแอป";
      } catch (error) {
        throw Object.assign(Error("สั่งหยุดแล้ว แต่ยืนยัน process ไม่ได้", { cause: error }), { unknown: true });
      }
    }
    if (action.type === "push" && /(?:^|\n)(?:error:|failed:)/i.test(result))
      throw Error("Android ไม่ยืนยันการส่งไฟล์: " + result.slice(0, 200));
    if (action.type === "push" && action.mediaScan) {
      try {
        const name = path.basename(action.file);
        await run(adb, [...prefix, "shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", `file:///sdcard/DCIM/${name}`], { timeout: 10000 });
        const expectedBytes = fs.statSync(action.file).size;
        let indexed = false;
        for (let attempt = 0; attempt < 5 && !indexed; attempt++) {
          const output = String(await run(adb, [...prefix, "shell", "content", "query",
            "--uri", "content://media/external/file", "--projection", "_id:_data:_size",
            "--where", `_data LIKE '%/DCIM/${name}'`], { timeout: 5000 }));
          indexed = mediaIndexConfirmed(output, name, expectedBytes);
          if (!indexed) await new Promise((resolve) => setTimeout(resolve, 300));
        }
        if (!indexed) throw Error("MediaStore ยังไม่ยืนยันไฟล์");
      } catch (error) {
        throw Object.assign(Error("ส่งไฟล์แล้ว แต่ยืนยันการเพิ่มเข้าคลังสื่อไม่ได้", { cause: error }), { unknown: true });
      }
      return `${result}\nMediaStore ยืนยันไฟล์แล้ว`;
    }
    return result;
  }
  async screenshot(serial, transport) {
    validateSerial(serial);
    const adb = adbPath();
    if (!adb) throw new Error("ADB not found");
    const png = await run(
      adb,
      [
        ...(transport ? ["-t", String(transport)] : ["-s", serial]),
        "exec-out",
        "screencap",
        "-p",
      ],
      {
        binary: true,
        timeout: 12000,
      },
    );
    if (
      !Buffer.isBuffer(png) ||
      png.length < 8 ||
      png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
    )
      throw new Error("Invalid screenshot from device");
    return `data:image/png;base64,${png.toString("base64")}`;
  }
  async openMirror(serial) {
    validateSerial(serial);
    const scrcpy = scrcpyPath();
    if (!scrcpy)
      throw new Error("scrcpy not found. Install it or set SCRCPY_PATH.");
    if (this.mirrors.has(serial)) return { alreadyOpen: true };
    const child = spawn(
      scrcpy,
      [
        "--serial",
        serial,
        "--window-title",
        `BoxFleet · ${serial}`,
        "--no-audio",
      ],
      { stdio: "ignore", windowsHide: true },
    );
    this.mirrors.set(serial, child);
    child.once("error", () => this.mirrors.delete(serial));
    child.once("exit", () => this.mirrors.delete(serial));
    return { alreadyOpen: false };
  }
  stopMirror(serial) {
    const child = this.mirrors.get(serial);
    if (child) child.kill();
    this.mirrors.delete(serial);
    return { stopped: Boolean(child) };
  }
  async startRecording(serial, file) {
    validateSerial(serial);
    if (this.recordings.has(serial))
      throw new Error("Recording is already active for this device");
    if (!path.isAbsolute(file) || path.extname(file).toLowerCase() !== ".mp4")
      throw new Error("Choose an MP4 output file");
    const scrcpy = scrcpyPath();
    if (!scrcpy)
      throw new Error("scrcpy not found. Install it or set SCRCPY_PATH.");
    const child = spawn(
      scrcpy,
      [
        "--serial",
        serial,
        "--no-audio",
        "--no-playback",
        "--no-window",
        `--record=${file}`,
      ],
      { stdio: "ignore", windowsHide: true },
    );
    const recording = { child, file, exited: false, exitCode: null };
    this.recordings.set(serial, recording);
    child.once("error", () => { recording.exited = true; recording.exitCode = -1; });
    child.once("exit", (code) => { recording.exited = true; recording.exitCode = code; });
    await new Promise((resolve, reject) => {
      const cleanup = () => {
        child.off("error", onError);
        child.off("exit", onExit);
        clearTimeout(timer);
      };
      const onError = (error) => {
        cleanup();
        this.recordings.delete(serial);
        reject(error);
      };
      const onExit = (code) => {
        cleanup();
        this.recordings.delete(serial);
        reject(new Error(`scrcpy recording exited immediately (${code})`));
      };
      const timer = setTimeout(() => {
        cleanup();
        resolve();
      }, 500);
      child.once("error", onError);
      child.once("exit", onExit);
    });
    return { recording: true };
  }
  async stopRecording(serial) {
    const recording = this.recordings.get(serial);
    if (!recording) throw new Error("No active recording for this device");
    const endedBeforeStop = recording.exited;
    let timedOut = false;
    if (!endedBeforeStop) {
      recording.child.kill(process.platform === "win32" ? "SIGTERM" : "SIGINT");
      await new Promise((resolve) => {
        const timeout = setTimeout(() => { timedOut = true; recording.child.kill("SIGKILL"); resolve(); }, 5000);
        recording.child.once("exit", () => { clearTimeout(timeout); resolve(); });
      });
    }
    this.recordings.delete(serial);
    const file = inspectMp4File(recording.file);
    const unexpectedExitCode = recording.exitCode !== null && recording.exitCode !== 0;
    return {
      recording: false,
      exists: file.exists && !endedBeforeStop && !timedOut && !unexpectedExitCode,
      bytes: file.bytes,
      unknown: endedBeforeStop || timedOut || unexpectedExitCode,
    };
  }
  close() {
    for (const serial of this.mirrors.keys()) this.stopMirror(serial);
    for (const recording of this.recordings.values()) recording.child.kill();
    this.recordings.clear();
  }
}

class SimProvider {
  constructor(count = 12) {
    this.count = Math.max(0, Math.min(count, 200));
  }
  get tools() {
    return { adb: "simulator", scrcpy: "simulator", adbKeyConfigured: false };
  }
  async list() {
    const fault = env("SIM_FAULTS");
    return Array.from({ length: this.count }, (_, i) => ({
      serial: `SIM-${String(i + 1).padStart(3, "0")}`,
      state:
        env("ALL_READY") !== "1" &&
        i === (fault === "1" || fault === "offline" ? 0 : 7)
          ? fault === "offline"
            ? "offline"
            : "unauthorized"
          : "device",
      platform: "Android",
      capabilities: ["detail", "screenshot", "live", "tap", "swipe", "long-press",
        "home", "back", "recent", "power", "volume-up", "volume-down", "text", "launch",
        "install", "push", "helper-status", "helper-remove", "element",
        "app-list", "app-foreground", "app-stop", "clipboard-copy", "clipboard-paste",
        "notifications-open", "notifications-close"],
      model: i % 2 ? "Pixel 8" : "Galaxy S23",
      product: "simulated",
      transportId: String(i + 1),
      usbPath: `sim-port-${i + 1}`,
    }));
  }
  async detail(serial) {
    return {
      android: "14",
      battery: 50 + ((Number(serial.slice(-3)) * 7) % 50),
      resolution: "1080x2400",
      ip: `192.0.2.${(Number(serial.slice(-3)) % 254) + 1}`,
      storageFreeMb: 24000,
    };
  }
  async action(serial, action) {
    if (!/^SIM-\d{3}$/.test(serial))
      throw new Error("Unknown simulated device");
    if (!action?.type) throw new Error("Invalid action");
    if (["app-clear", "app-uninstall", "app-export", "app-export-bundle"].includes(action.type))
      throw Error("เครื่องจำลองไม่ยืนยันการจัดการหรือส่งออก APK จริง");
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (action.type === "app-list") return "com.example.simulated\norg.example.camera";
    if (action.type === "app-foreground") return "com.example.simulated";
    return "Simulated success";
  }
  async screenshot(serial, frame = 0) {
    const safe = String(serial).replace(/[^A-Z0-9-]/g, "");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="800" viewBox="0 0 360 800"><rect width="360" height="800" fill="#e8eef7"/><rect x="0" y="0" width="360" height="44" fill="#213b63"/><text x="20" y="28" fill="white" font-family="sans-serif" font-size="16">${safe} ${frame ? Number(frame) : ""}</text><circle cx="180" cy="300" r="52" fill="#4084eb"/><text x="180" y="315" text-anchor="middle" fill="white" font-family="sans-serif" font-size="42">▣</text><text x="180" y="390" text-anchor="middle" fill="#213b63" font-family="sans-serif" font-size="22">Android Simulator</text><rect x="34" y="470" width="292" height="34" rx="8" fill="#c4d5ed"/><rect x="34" y="520" width="238" height="34" rx="8" fill="#c4d5ed"/><rect x="34" y="570" width="269" height="34" rx="8" fill="#c4d5ed"/></svg>`;
    return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  }
  async openMirror() {
    return { simulator: true };
  }
  stopMirror() {
    return { stopped: true };
  }
  async startRecording() {
    throw new Error("Video recording is unavailable in simulator mode");
  }
  async stopRecording() {
    throw new Error("Video recording is unavailable in simulator mode");
  }
  close() {}
}

module.exports = {
  AdbProvider,
  SimProvider,
  adbPath,
  scrcpyPath,
  validateSerial,
  validatePoint,
  mediaIndexConfirmed,
  inspectMp4File,
};
