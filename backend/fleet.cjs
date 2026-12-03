const { AdbProvider, SimProvider } = require("./providers.cjs");
const { AppleProvider } = require("./apple.cjs");
const androidCapabilities = [
  "detail",
  "screenshot",
  "tap",
  "swipe",
  "long-press",
  "home",
  "back",
  "recent",
  "volume-up",
  "volume-down",
  "power",
  "text",
  "launch",
  "install",
  "push",
  "helper-status",
  "helper-remove",
  "app-list",
  "app-foreground",
  "app-stop",
  "app-clear",
  "app-uninstall",
  "app-export-bundle",
  "clipboard-copy",
  "clipboard-paste",
  "notifications-open",
  "notifications-close",
  "element",
];
class FleetProvider {
  constructor(
    android = new AdbProvider(),
    apple = process.platform === "darwin"
      ? new AppleProvider({
          sessions: JSON.parse(process.env.BOX_PHONE_IOS_SESSIONS || "{}"),
        })
      : null,
  ) {
    this.android = android;
    this.apple = apple;
    this.errors = {};
    this.appleRows = new Set();
  }
  get tools() {
    return { ...this.android.tools, errors: this.errors };
  }
  async list() {
    const [a, b] = await Promise.allSettled([
      this.android.list(),
      this.apple?.list() || [],
    ]);
    this.errors = {};
    if (a.status === "rejected") this.errors.android = a.reason.message;
    if (b.status === "rejected") this.errors.iOS = b.reason.message;
    if (a.status === "rejected" && !this.apple) throw a.reason;
    const apple = b.status === "fulfilled" ? b.value : [];
    this.appleRows = new Set(apple.map((d) => d.serial));
    return [
      ...(a.status === "fulfilled" ? a.value : []).map((d) => ({
        ...d,
        platform: "Android",
        capabilities: androidCapabilities,
      })),
      ...apple,
    ];
  }
  device(serial) {
    return this.appleRows.has(serial) ? this.apple : this.android;
  }
  action(serial, a, transport) {
    return this.device(serial).action(serial, a, transport);
  }
  detail(serial) {
    return this.device(serial).detail(serial);
  }
  screenshot(serial, transport) {
    return this.device(serial).screenshot(serial, transport);
  }
  openMirror(s) {
    if (this.appleRows.has(s)) throw Error("จอ scrcpy ใช้กับ Android");
    return this.android.openMirror(s);
  }
  stopMirror(s) {
    return this.android.stopMirror(s);
  }
  startRecording(s, file) {
    if (this.appleRows.has(s)) throw Error("บันทึกด้วย scrcpy ได้เฉพาะ Android");
    return this.android.startRecording(s, file);
  }
  stopRecording(s) {
    return this.android.stopRecording(s);
  }
  close() {
    this.android.close();
  }
}
function createProvider() {
  return process.env.BOX_PHONE_SIMULATOR
    ? new SimProvider(Number(process.env.BOX_PHONE_SIMULATOR))
    : new FleetProvider();
}
module.exports = { FleetProvider, createProvider, androidCapabilities };
