const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const exec = promisify(execFile);
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { env } = require("./env.cjs");

function usbId(value) {
  return typeof value === "string"
    ? value.replaceAll("-", "").toLowerCase()
    : "";
}
async function usbDevices() {
  const { stdout } = await exec(
    "/usr/sbin/ioreg",
    ["-p", "IOUSB", "-l", "-w", "0"],
    { timeout: 4000, maxBuffer: 8 * 1024 * 1024 },
  );
  return new Set(
    Array.from(
      stdout.matchAll(/"USB Serial Number"\s*=\s*"([A-Fa-f0-9-]+)"/g),
      (m) => usbId(m[1]),
    ),
  );
}
async function coreDevices() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "box-apple-"));
  try {
    const file = path.join(dir, "devices.json");
    await exec(
      "/usr/bin/xcrun",
      [
        "devicectl",
        "list",
        "devices",
        "--quiet",
        "--timeout",
        "5",
        "--json-output",
        file,
      ],
      { timeout: 7500 },
    );
    const { result } = JSON.parse(await fs.readFile(file, "utf8"));
    return new Map(
      result.devices
        .filter((d) => d.hardwareProperties?.udid)
        .map((d) => [usbId(d.hardwareProperties.udid), d.connectionProperties]),
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
async function readPresence() {
  const [usb, core] = await Promise.all([
    usbDevices().catch(() => null),
    coreDevices().catch(() => null),
  ]);
  return { usb, core };
}

const key = (id, simulator) => (simulator ? "sim-ios:" : "ios:") + id;
const baseCaps = ["detail"];
const sessionCaps = [
  "screenshot",
  "tap",
  "swipe",
  "long-press",
  "text",
  "launch",
  "home",
];

class AppleProvider {
  constructor({
    sessions = {},
    run = exec,
    presence = readPresence,
    simulatorSet = env("SIMSET"),
  } = {}) {
    this.sessions = sessions;
    this.run = run;
    this.presence = presence;
    this.rows = new Map();
    this.sim = ["simctl", ...(simulatorSet ? ["--set", simulatorSet] : [])];
  }
  async request(session, path, method = "GET", data) {
    const url = new URL(session);
    if (
      url.origin !== "http://127.0.0.1:" + url.port ||
      !/^\/session\/[a-zA-Z0-9-]+$/.test(url.pathname)
    )
      throw new Error("ต้องใช้ Appium session บน loopback ของโฮสต์");
    const res = await fetch(url.href + path, {
      method,
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: AbortSignal.timeout(10000),
    });
    const { value } = await res.json();
    if (!res.ok || value?.error) throw new Error("Appium ส่งคำสั่งไม่สำเร็จ");
    return value;
  }
  async list() {
    const [physical, virtual] = await Promise.allSettled([
      this.run("/usr/bin/xcrun", ["xcdevice", "list", "--timeout", "2"], {
        timeout: 12000,
      }),
      this.run(
        "/usr/bin/xcrun",
        [...this.sim, "list", "devices", "booted", "--json"],
        { timeout: 8000 },
      ),
    ]);
    const rows = [];
    const candidates =
      physical.status === "fulfilled"
        ? JSON.parse(physical.value.stdout).filter(
            (d) =>
              !d.simulator && d.platform?.endsWith(".iphoneos") && d.identifier,
          )
        : [];
    if (candidates.length) {
      const { usb, core } = await this.presence();
      for (const d of candidates) {
        const id = usbId(d.identifier),
          link = core?.get(id);
        const transport = usb?.has(id)
          ? "USB"
          : link?.tunnelState === "connected"
            ? link.transportType === "localNetwork"
              ? "เครือข่าย"
              : link.transportType === "wired"
                ? "USB"
                : "CoreDevice"
            : undefined;
        // xcdevice also returns paired, unplugged phones with available=true.
        // A network transport name alone only describes the last known route.
        const state = transport
          ? d.available
            ? "device"
            : "offline"
          : usb && core
            ? "disconnected"
            : "offline";
        rows.push({
          serial: key(d.identifier, false),
          udid: d.identifier,
          platform: "iOS",
          systemVersion: d.operatingSystemVersion,
          deviceName: d.name,
          model: d.modelName,
          state,
          appleTransport: transport,
          error:
            state === "offline"
              ? transport
                ? "พบ iPhone แต่ Xcode ยังไม่พร้อม"
                : "ยังยืนยันการเชื่อมต่อ iPhone ไม่ได้"
              : undefined,
          capabilities: state === "device" ? [...baseCaps] : [],
        });
      }
    }
    if (virtual.status === "fulfilled")
      for (const [runtime, list] of Object.entries(
        JSON.parse(virtual.value.stdout).devices,
      ))
        for (const d of list) {
          rows.push({
            serial: key(d.udid, true),
            udid: d.udid,
            platform: "iOS Simulator",
            systemVersion: runtime.split("iOS-").pop().replaceAll("-", "."),
            deviceName: d.name,
            model: d.deviceTypeIdentifier?.split(".").pop() || d.name,
            state: "device",
            capabilities: [...baseCaps, "screenshot", "launch"],
          });
        }
    for (const row of rows) {
      const session = this.sessions[row.udid];
      if (session) {
        try {
          const caps = await this.request(session, "");
          if ((caps.udid || caps["appium:udid"]) !== row.udid) continue;
          if (row.platform === "iOS") {
            // Session metadata may outlive a phone. Require a read from that session's device.
            const rect = await this.request(session, "/window/rect");
            if (!(rect?.width > 0 && rect?.height > 0)) continue;
            row.state = "device";
            row.appleTransport ||= "XCUITest";
            row.error = undefined;
          }
          row.capabilities = [...baseCaps, ...sessionCaps];
        } catch {
          /* The paired device remains visible when its test session ends. */
        }
      }
    }
    this.rows = new Map(rows.map((d) => [d.serial, d]));
    return rows;
  }
  get(serial, capability) {
    const row = this.rows.get(serial);
    if (
      !row ||
      row.state !== "device" ||
      !row.capabilities.includes(capability)
    )
      throw new Error(
        "เครื่องนี้ยังไม่พร้อมสำหรับคำสั่งนี้ ตรวจการจับคู่และ XCUITest session ของเครื่อง",
      );
    return row;
  }
  async detail(serial) {
    const d = this.get(serial, "detail");
    return { systemVersion: d.systemVersion, readAt: new Date().toISOString() };
  }
  async verifiedSession(device) {
    const session = this.sessions[device.udid];
    if (!session) throw Error("ไม่พบ XCUITest session ของเครื่องนี้");
    const metadata = await this.request(session, "");
    if ((metadata?.udid || metadata?.["appium:udid"]) !== device.udid)
      throw Error("XCUITest session ไม่ตรงกับ UDID ของเครื่อง");
    if (device.platform === "iOS") {
      const rect = await this.request(session, "/window/rect");
      if (!(rect?.width > 0 && rect?.height > 0))
        throw Error("XCUITest session ยังไม่ยืนยันหน้าจอเครื่อง");
    }
    return session;
  }
  async screenshot(serial) {
    const d = this.get(serial, "screenshot");
    if (d.platform === "iOS Simulator") {
      const { stdout } = await exec(
        "/usr/bin/xcrun",
        [...this.sim, "io", d.udid, "screenshot", "--type=png", "-"],
        { encoding: "buffer", maxBuffer: 24 * 1024 * 1024, timeout: 12000 },
      );
      return "data:image/png;base64," + stdout.toString("base64");
    }
    const session = await this.verifiedSession(d);
    return (
      "data:image/png;base64," +
      (await this.request(session, "/screenshot"))
    );
  }
  async action(serial, action) {
    const d = this.get(serial, action.type);
    if (
      action.type === "launch" &&
      !/^[A-Za-z0-9][A-Za-z0-9.-]+$/.test(action.package)
    )
      throw new Error("ตรวจ bundle ID");
    if (action.type === "launch" && d.platform === "iOS Simulator") {
      await exec(
        "/usr/bin/xcrun",
        [...this.sim, "launch", d.udid, action.package],
        { timeout: 15000 },
      );
      return "เปิดแอปแล้ว";
    }
    const session = await this.verifiedSession(d);
    const mobile = (cmd, args) =>
      this.request(session, "/execute/sync", "POST", {
        script: "mobile: " + cmd,
        args: [args],
      });
    if (action.type === "home") return mobile("pressButton", { name: "home" });
    if (action.type === "launch")
      return mobile("activateApp", { bundleId: action.package });
    if (action.type === "text") {
      const el = await this.request(session, "/element/active");
      const id = el["element-6066-11e4-a52e-4f735466cecf"];
      return this.request(
        session,
        "/element/" + encodeURIComponent(id) + "/value",
        "POST",
        { text: action.text },
      );
    }
    // Screenshot coordinates are pixels. XCTest takes logical screen points.
    const rect = await this.request(session, "/window/rect");
    const image = Buffer.from(
      await this.request(session, "/screenshot"),
      "base64",
    );
    const sx = action.normalized
        ? rect.width - 1
        : rect.width / image.readUInt32BE(16),
      sy = action.normalized
        ? rect.height - 1
        : rect.height / image.readUInt32BE(20);
    const x = Math.round(action.x * sx),
      y = Math.round(action.y * sy);
    if (action.type === "tap") return mobile("tap", { x, y });
    if (action.type === "long-press")
      return mobile("touchAndHold", {
        x,
        y,
        duration: (action.duration || 800) / 1000,
      });
    return mobile("dragFromToForDuration", {
      fromX: x,
      fromY: y,
      toX: Math.round(action.x2 * sx),
      toY: Math.round(action.y2 * sy),
      duration: (action.duration || 350) / 1000,
    });
  }
}
module.exports = { AppleProvider };
