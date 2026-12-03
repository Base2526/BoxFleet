const test = require("node:test");
const assert = require("node:assert/strict");
const { AppleProvider } = require("../backend/apple.cjs");
const { commandReady, deviceStatus } = require("../src/device-status.ts");
const id = "00008101-000A00000001001B";
const normalized = id.replace("-", "").toLowerCase();
function fixture({
  usb = new Set(),
  core = new Map(),
  sim = false,
  sessions = {},
} = {}) {
  return new AppleProvider({
    sessions,
    presence: async () => ({ usb, core }),
    run: async (_file, args) => ({
      stdout: JSON.stringify(
        args[0] === "xcdevice"
          ? [
              {
                identifier: id,
                name: "QA iPhone",
                modelName: "iPhone",
                simulator: false,
                available: true,
                platform: "com.apple.platform.iphoneos",
                interface: "usb",
              },
            ]
          : {
              devices: {
                "com.apple.CoreSimulator.SimRuntime.iOS-26-1": sim
                  ? [{ name: "Simulator", udid: "sim1" }]
                  : [],
              },
            },
      ),
    }),
  });
}
test("remembered iPhone stays disconnected despite xcdevice.available and a previous network pairing", async () => {
  const usb = new Set([normalized]),
    core = new Map([
      [
        normalized,
        {
          pairingState: "paired",
          transportType: "localNetwork",
          tunnelState: "disconnected",
        },
      ],
    ]);
  const p = fixture({ usb, core });
  const [wired] = await p.list();
  assert.equal(wired.appleTransport, "USB");
  assert.equal(wired.state, "device");
  assert.equal(commandReady(wired), false);
  assert.match(deviceStatus(wired), /ดูข้อมูลได้/);
  usb.clear();
  const [unplugged] = await p.list();
  assert.equal(unplugged.state, "disconnected");
  assert.equal(deviceStatus(unplugged), "ไม่ได้เชื่อมต่อ");
  assert.equal(commandReady(unplugged), false);
  await assert.rejects(p.action(unplugged.serial, { type: "home" }));
  core.get(normalized).tunnelState = "connected";
  const [wifi] = await p.list();
  assert.equal(wifi.appleTransport, "เครือข่าย");
  assert.equal(wifi.state, "device");
  assert.equal(commandReady(wifi), false);
});
test("failed presence probes and another phone's USB link cannot confirm this phone; booted simulator stays independent", async () => {
  const p = fixture({ core: null, usb: new Set(["different"]), sim: true });
  const [phone, sim] = await p.list();
  assert.equal(phone.state, "offline");
  assert.match(deviceStatus(phone), /ยังยืนยัน/);
  assert.deepEqual(phone.capabilities, []);
  assert(commandReady(sim));
});
test("a matching live Appium session can control iPhone, stale metadata or a different UDID cannot", async () => {
  const p = fixture({ sessions: { [id]: "fixture" } });
  let owner = id,
    online = true,
    queries = [];
  p.request = async (_session, path) => {
    queries.push(path);
    if (!path) return { udid: owner };
    if (!online) throw Error("offline");
    return { width: 320, height: 480 };
  };
  const [active] = await p.list();
  assert.deepEqual(queries, ["", "/window/rect"]);
  assert.equal(active.appleTransport, "XCUITest");
  assert(commandReady(active));
  assert.equal(deviceStatus(active), "พร้อมใช้งาน");
  online = false;
  const [lost] = await p.list();
  assert.equal(lost.state, "disconnected");
  assert(!commandReady(lost));
  owner = "different";
  queries = [];
  const [wrong] = await p.list();
  assert.deepEqual(queries, [""]);
  assert(!commandReady(wrong));
});
test("iPhone screenshot rechecks Appium UDID after discovery before reading pixels", async () => {
  const p = fixture({ sessions: { [id]: "fixture" } });
  let owner = id;
  let screenshots = 0;
  p.request = async (_session, endpoint) => {
    if (!endpoint) return { udid: owner };
    if (endpoint === "/window/rect") return { width: 320, height: 480 };
    if (endpoint === "/screenshot") { screenshots++; return "fixture-image"; }
    throw Error("unexpected request");
  };
  await p.list();
  owner = "different";
  await assert.rejects(() => p.screenshot("ios:" + id), /UDID/);
  assert.equal(screenshots, 0);
  await assert.rejects(() => p.action("ios:" + id, { type: "home" }), /UDID/);
});
test("the green badge and command count both respect device capabilities and reservations", () => {
  for (const d of [
    { platform: "iOS", capabilities: ["detail"] },
    { source: "DeviceFarmer STF", capabilities: [] },
    { capabilities: ["home"], reservedByOther: true },
    { identityPending: true },
    { capabilities: ["detail", "screenshot"] },
  ]) {
    const row = { state: "device", ...d };
    assert(!commandReady(row));
    assert.notEqual(deviceStatus(row), "พร้อมใช้งาน");
  }
  assert.equal(commandReady({ state: "device", platform: "Android" }), true);
});
