const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { shouldStopMacroRecording } = require("../src/macro-shortcut.ts");
const { usbThroughputStatus } = require("../src/usb-throughput.ts");
const { pasteDesktopClipboard } = require("../backend/desktop-clipboard.cjs");
const { JsonStore } = require("../backend/store.cjs");
const { Coordinator, DeviceAgent } = require("../backend/core.cjs");
const { SimProvider } = require("../backend/providers.cjs");

test("F2 stops Macro recording only outside inputs and dialogs", () => {
  const key = { key: "F2", altKey: false, ctrlKey: false, metaKey: false,
    shiftKey: false, repeat: false, defaultPrevented: false, target: { tagName: "BUTTON" } };
  assert.equal(shouldStopMacroRecording(key, true, false), true);
  assert.equal(shouldStopMacroRecording(key, false, false), false);
  assert.equal(shouldStopMacroRecording(key, true, true), false);
  assert.equal(shouldStopMacroRecording({ ...key, repeat: true }, true, false), false);
  assert.equal(shouldStopMacroRecording({ ...key, ctrlKey: true }, true, false), false);
  for (const tagName of ["INPUT", "TEXTAREA", "SELECT"])
    assert.equal(shouldStopMacroRecording({ ...key, target: { tagName, type: "text" } }, true, false), false);
  assert.equal(shouldStopMacroRecording({ ...key, target: { tagName: "INPUT", type: "checkbox" } }, true, false), true);
  assert.equal(shouldStopMacroRecording({ ...key, target: { tagName: "DIV", isContentEditable: true } }, true, false), false);
});

test("host diagnostics labels unavailable USB throughput without inventing a rate", () => {
  assert.match(usbThroughputStatus({ usb: 3, usbThroughput: null, usbSource: "device count only" }), /ไม่มีข้อมูลที่ยืนยันได้.*device count only/);
  assert.match(usbThroughputStatus({ usbThroughput: 120, usbSource: "verified counter" }), /120 bytes\/s.*verified counter/);
});

test("explicit desktop clipboard paste pins identity and omits contents from durable history", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "boxfleet-clipboard-"));
  const file = path.join(dir, "data.json");
  const provider = new SimProvider(1);
  const sent = [];
  provider.action = async (_serial, command) => { sent.push(command); return "simulated"; };
  const coordinator = new Coordinator({ store: new JsonStore(file), agent: new DeviceAgent({ provider }) });
  const value = "fixture clipboard phrase";
  let reads = 0;
  const clipboard = { readText: () => { reads++; return value; } };
  try {
    await coordinator.refresh();
    const device = coordinator.devices()[0];
    const input = { coordinator, clipboard, deviceId: device.id, connectionId: device.connectionId,
      boxSession: device.boxSession };
    await assert.rejects(() => pasteDesktopClipboard({ ...input, connectionId: "old" }), /เปลี่ยน/);
    assert.equal(sent.length, 0);
    assert.equal(reads, 0);
    await assert.rejects(() => coordinator.access.context.run(
      { id: "viewer", role: "viewer", expires: Date.now() + 60000 },
      () => pasteDesktopClipboard(input)), /ไม่มีสิทธิ์/);
    await assert.rejects(() => coordinator.access.context.run(
      { id: "expired", role: "operator", expires: Date.now() - 1 },
      () => pasteDesktopClipboard(input)), /หมดอายุ/);
    assert.equal(sent.length, 0);
    assert.equal(reads, 0);
    await pasteDesktopClipboard(input);
    assert.equal(reads, 1);
    assert.deepEqual(sent, [{ type: "text", text: value, paste: true }]);
    assert.equal(fs.readFileSync(file, "utf8").includes(value), false);
    assert.equal(JSON.stringify(coordinator.store.data.audit).includes(value), false);
    await coordinator.access.context.run({ id: "other", role: "operator", expires: Date.now() + 60000 },
      () => coordinator.reserve(device.id, 15));
    await assert.rejects(() => pasteDesktopClipboard(input), /จอง/);
    assert.equal(reads, 1);
    await coordinator.access.context.run({ id: "other", role: "operator", expires: Date.now() + 60000 },
      () => coordinator.reserve(device.id, 0));
    provider.list = async () => [];
    await coordinator.refresh();
    await assert.rejects(() => pasteDesktopClipboard(input), /ready|เชื่อมต่อ|ไม่พร้อม/);
    assert.equal(sent.length, 1);
  } finally {
    coordinator.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
