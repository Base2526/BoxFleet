const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { registerRecordings } = require("../electron/recordings.cjs");
const { inspectMp4File, SimProvider } = require("../backend/providers.cjs");
const { JsonStore } = require("../backend/store.cjs");
const { DeviceAgent, Coordinator } = require("../backend/core.cjs");

test("WebM recording pins the device, rejects stale chunks and cleans partial files", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "boxfleet-webm-"));
  let currentConnection = "connection-a";
  let actorId = "operator-a";
  let output = path.join(dir, "capture.webm");
  let videoFile;
  const coordinator = {
    store: { data: { settings: { downloadDir: dir } } },
    access: { actor: () => ({ id: actorId }), check: () => ({ id: actorId }) },
    resolveDevice: () => ({ id: "device-a", serial: "SIM-001", state: "device",
      connectionId: currentConnection, capabilities: ["screenshot"] }),
  };
  const close = registerRecordings((name, handler) => { assert.equal(name, "video-file"); videoFile = handler; },
    { showSaveDialog: async () => ({ canceled: false, filePath: output }) }, () => null, coordinator);
  const call = (input) => videoFile(input, undefined, () => {});
  const open = () => call({ op: "open", deviceId: "device-a", connectionId: "connection-a" });
  const bytes = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3]);
  try {
    const first = await open();
    await call({ op: "append", id: first, bytes });
    assert.deepEqual(await call({ op: "finish", id: first }), { saved: true, bytes: bytes.length });
    assert.deepEqual(fs.readFileSync(output), Buffer.from(bytes));
    output = path.join(dir, "stale.webm");
    const stale = await open();
    currentConnection = "connection-b";
    await assert.rejects(() => call({ op: "append", id: stale, bytes }), /เปลี่ยน/);
    await assert.rejects(() => call({ op: "finish", id: stale }), /ไม่ครบ/);
    assert.equal(fs.existsSync(output), false);
    currentConnection = "connection-a";
    output = path.join(dir, "cancel.webm");
    const cancelled = await open();
    await call({ op: "cancel", id: cancelled });
    assert.equal(fs.existsSync(output), false);
    output = path.join(dir, "shutdown.webm");
    await open();
    await close();
    assert.equal(fs.readdirSync(dir).some((name) => name.endsWith(".partial")), false);
    actorId = "operator-b";
    assert.equal(fs.readFileSync(path.join(dir, "capture.webm")).length, bytes.length);
  } finally {
    await close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("WebM storage failure is not reported as a saved recording", async () => {
  const promises = require("node:fs/promises");
  const originalOpen = promises.open;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "boxfleet-webm-full-"));
  const output = path.join(dir, "capture.webm");
  let videoFile;
  let closed = false;
  promises.open = async () => ({ writeFile: async () => { throw Object.assign(Error("storage full"), { code: "ENOSPC" }); },
    close: async () => { closed = true; } });
  const coordinator = { store: { data: { settings: { downloadDir: dir } } },
    access: { actor: () => ({ id: "operator" }), check: () => ({ id: "operator" }) },
    resolveDevice: () => ({ serial: "SIM-001", connectionId: "connection-a", capabilities: ["screenshot"] }) };
  const close = registerRecordings((_name, handler) => { videoFile = handler; },
    { showSaveDialog: async () => ({ canceled: false, filePath: output }) }, () => null, coordinator);
  try {
    const id = await videoFile({ op: "open", deviceId: "device-a", connectionId: "connection-a" }, null, () => {});
    await assert.rejects(() => videoFile({ op: "append", id, bytes: Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3]) }, null, () => {}), /storage full/);
    await assert.rejects(() => videoFile({ op: "finish", id }, null, () => {}), /ไม่ครบ/);
    assert.equal(closed, true);
    assert.equal(fs.existsSync(output), false);
  } finally {
    promises.open = originalOpen;
    await close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("MP4 output requires a nonempty file with an MP4 header", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "boxfleet-mp4-"));
  try {
    const file = path.join(dir, "capture.mp4");
    assert.deepEqual(inspectMp4File(file), { exists: false, bytes: 0 });
    fs.writeFileSync(file, Buffer.alloc(20));
    assert.deepEqual(inspectMp4File(file), { exists: false, bytes: 20 });
    fs.writeFileSync(file, Buffer.from([0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70,
      0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 0, 0, 0, 0]));
    assert.deepEqual(inspectMp4File(file), { exists: true, bytes: 20 });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("MP4 start pins the selected connection and stop belongs to its actor", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "boxfleet-record-binding-"));
  const provider = new SimProvider(1);
  const originalList = provider.list.bind(provider);
  let stops = 0;
  provider.startRecording = async () => ({ recording: true });
  provider.stopRecording = async () => { stops++; return { exists: true, unknown: false }; };
  const coordinator = new Coordinator({ store: new JsonStore(path.join(dir, "data.json")), agent: new DeviceAgent({ provider }) });
  try {
    await coordinator.refresh();
    const device = coordinator.devices()[0];
    await assert.rejects(() => coordinator.startRecording(device.id, "fixture.mp4", "stale"), /เปลี่ยน/);
    await coordinator.startRecording(device.id, "fixture.mp4", device.connectionId);
    await assert.rejects(() => coordinator.access.context.run(
      { id: "other", role: "operator", expires: Date.now() + 60000 },
      () => coordinator.stopRecording(device.id)), /session/);
    assert.equal(stops, 0);
    assert.equal((await coordinator.stopRecording(device.id)).exists, true);
    assert.equal(stops, 1);
    await coordinator.startRecording(device.id, "fixture.mp4", device.connectionId);
    provider.list = async () => [];
    await coordinator.refresh();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(stops, 2);
    assert.equal(coordinator.recordingBindings.size, 0);
    provider.list = originalList;
    await coordinator.refresh();
    const connected = coordinator.devices()[0];
    let release;
    provider.startRecording = () => new Promise((resolve) => { release = resolve; });
    const starting = coordinator.startRecording(connected.id, "fixture.mp4", connected.connectionId);
    provider.list = async () => [];
    await coordinator.refresh();
    release({ recording: true });
    await assert.rejects(() => starting, /เปลี่ยน/);
    assert.equal(stops, 3);
    assert.equal(coordinator.recordingBindings.size, 0);
    provider.list = originalList;
    await coordinator.refresh();
    const reconnected = coordinator.devices()[0];
    const revokedStart = coordinator.startRecording(reconnected.id, "fixture.mp4", reconnected.connectionId);
    await coordinator.endActor("desktop");
    release({ recording: true });
    await assert.rejects(() => revokedStart, /สิทธิ์เปลี่ยน/);
    assert.equal(coordinator.recordingBindings.size, 0);
  } finally {
    coordinator.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
