const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { DiagnosticLog, safeRecord, SCHEMA_VERSION } = require("../backend/diagnostic-log.cjs");
const { JsonStore } = require("../backend/store.cjs");
const { Coordinator, DeviceAgent } = require("../backend/core.cjs");
const { SimProvider } = require("../backend/providers.cjs");

function temp() { return fs.mkdtempSync(path.join(os.tmpdir(), "boxfleet-diagnostic-test-")); }

test("schema writes only approved fields and rejects arbitrary records and payloads", async () => {
  const root = temp(), log = new DiagnosticLog(root);
  const secret = "SECRET_PAYLOAD_123";
  try {
    assert.equal(log.record("INJECTED_CODE", { outcome: "succeeded", token: secret }), false);
    assert.equal(log.record("COMMAND_FINISHED", { outcome: "succeeded", correlationId: "00000000-0000-4000-8000-000000000001",
      actionType: "text", text: secret, token: secret, filePath: secret, clipboard: secret,
      response: { payload: secret }, error: { message: secret }, actorId: secret, settingKeys: ["theme", secret] }), true);
    await log.close();
    const content = fs.readFileSync(log.file(0), "utf8");
    assert(!content.includes(secret));
    const row = JSON.parse(content.trim());
    assert.deepEqual(Object.keys(row), ["schemaVersion", "at", "severity", "code", "source", "outcome", "correlationId", "actorId", "actionType", "settingKeys"]);
    assert.match(row.actorId, /^anon-[0-9a-f]{16}$/);
    assert.equal(row.schemaVersion, SCHEMA_VERSION);
    assert.equal(row.outcome, "succeeded");
    assert.equal(safeRecord("COMMAND_FINISHED", { outcome: "unknown", password: secret }).outcome, "unknown");
    assert.equal(safeRecord("FEATURE_RESULT", { outcome: "succeeded", feature: "wireless_pair", text: secret }).feature, "wireless_pair");
    assert.deepEqual(Object.keys(safeRecord("FEATURE_RESULT", { outcome: "succeeded", feature: "desktop_clipboard_paste",
      clipboard: secret, text: secret, payload: { text: secret } })),
    ["schemaVersion", "at", "severity", "code", "source", "outcome", "feature"]);
    assert.equal(safeRecord("FEATURE_RESULT", { outcome: "succeeded", feature: secret }).feature, undefined);
    assert.equal(safeRecord("FEATURE_RESULT", { outcome: "succeeded", feature: "live_open", source: "coordinator" }).source, "coordinator");
    assert.equal(safeRecord("FEATURE_RESULT", { outcome: "succeeded", feature: "live_open", source: secret }).source, "main");
    assert.equal(safeRecord("FEATURE_RESULT", { outcome: "failed", feature: "adb_key", stage: "validation" }).stage, "validation");
    assert.equal(safeRecord("FEATURE_RESULT", { outcome: "failed", feature: "adb_key", stage: secret }).stage, undefined);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("rotates by size, reaps old files and drains concurrent writes on close", async () => {
  const root = temp(), log = new DiagnosticLog(root, { maxFileBytes: 600, maxFiles: 3, retentionMs: 60000 });
  try {
    await Promise.all(Array.from({ length: 40 }, async (_, i) => log.record("JOB_STATE", { outcome: "queued", count: i })));
    await log.close();
    const files = fs.readdirSync(log.dir);
    assert(files.length <= 3);
    for (const file of files) {
      assert(fs.statSync(path.join(log.dir, file)).size <= 600);
      for (const line of fs.readFileSync(path.join(log.dir, file), "utf8").trim().split("\n")) assert.equal(JSON.parse(line).code, "JOB_STATE");
    }
    const old = log.file(2);
    if (fs.existsSync(old)) {
      fs.utimesSync(old, new Date(0), new Date(0));
      log.reap();
      assert.equal(fs.existsSync(old), false);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("rotation reports a known count of overwritten records", async () => {
  const root = temp(), log = new DiagnosticLog(root, { maxFileBytes: 300, maxFiles: 2 });
  try {
    for (let count = 0; count < 30; count++) log.record("JOB_STATE", { outcome: "queued", count });
    const bundle = await log.export(24);
    assert.equal(bundle.truncated, true);
    assert(bundle.loss.rotatedDuringRun > 0);
    assert(bundle.lostEventsKnown >= bundle.loss.rotatedDuringRun);
    assert.equal(bundle.events.at(-1).count, 29);
  } finally { await log.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("bounded queue reports discarded high-volume diagnostics without growing memory", async () => {
  const root = temp(), log = new DiagnosticLog(root);
  try {
    for (let i = 0; i < 1005; i++) log.record("DEVICE_STATE", { outcome: "changed", count: i });
    assert.equal(log.queue.length, 1000);
    assert.equal(log.dropped, 5);
    await log.flush();
    const result = await log.export(24);
    assert(result.events.some((row) => row.code === "LOG_DROPPED" && row.count === 5));
    assert.equal(result.lostEventsKnown, 5);
    assert.equal(result.loss.queueDropped, 5);
  } finally { await log.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("expired active file is removed before a new event is appended", async () => {
  const root = temp();
  try {
    const first = new DiagnosticLog(root, { retentionMs: 1000 });
    first.record("APP_STARTED", { outcome: "started" });
    await first.close();
    fs.utimesSync(first.file(0), new Date(0), new Date(0));
    const second = new DiagnosticLog(root, { retentionMs: 1000 });
    second.record("APP_STOPPED", { outcome: "stopped" });
    await second.close();
    const lines = fs.readFileSync(second.file(0), "utf8").trim().split("\n");
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0]).code, "APP_STOPPED");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("a symlinked diagnostic file cannot redirect log writes", async () => {
  const root = temp();
  const active = path.join(root, "diagnostic-logs", "diagnostic-0.jsonl");
  const io = { ...fs, lstatSync(file, options) {
    if (file === active) return { isFile: () => true, isSymbolicLink: () => true };
    return fs.lstatSync(file, options);
  } };
  const log = new DiagnosticLog(root, { fs: io });
  try {
    fs.mkdirSync(log.dir);
    fs.writeFileSync(active, "unchanged");
    log.record("APP_STARTED", { outcome: "started" });
    await log.close();
    assert.equal(fs.readFileSync(active, "utf8"), "unchanged");
    assert(log.failures > 0);
    await assert.rejects(log.export(24));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("reservation and live session log only feature outcome, never input payload", async () => {
  const root = temp(), events = [];
  const coordinator = new Coordinator({ store: new JsonStore(path.join(root, "data.json")),
    agent: new DeviceAgent({ provider: new SimProvider(2) }),
    diagnosticLog: { record: (code, data) => events.push({ code, data }) } });
  try {
    await coordinator.refresh();
    const device = coordinator.devices().find((item) => item.state === "device");
    await coordinator.reserve(device.id, 1);
    await coordinator.reserve(device.id, 0);
    const { handle } = await coordinator.media({ op: "open", deviceId: device.id,
      profile: { fps: 5, width: 360, mbps: 1 }, privateText: "PRIVATE_INPUT" });
    await coordinator.media({ op: "stop", handle });
    const features = events.filter((event) => event.code === "FEATURE_RESULT").map((event) => event.data.feature);
    assert.deepEqual(features, ["reservation", "release", "live_open", "live_stop"]);
    assert(!JSON.stringify(events).includes("PRIVATE_INPUT"));
  } finally { coordinator.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("export filters range, excludes tampered payloads and aliases sensitive identifiers", async () => {
  const root = temp(), log = new DiagnosticLog(root);
  const deviceId = "00000000-0000-4000-8000-000000000002";
  const correlationId = "00000000-0000-4000-8000-000000000003";
  try {
    log.record("COMMAND_FINISHED", { outcome: "failed", deviceId, correlationId, reasonCode: "provider" });
    await log.flush();
    fs.appendFileSync(log.file(0), JSON.stringify({ schemaVersion: 1, at: new Date().toISOString(), code: "COMMAND_FINISHED", outcome: "succeeded", token: "SECRET_EXPORT", deviceId }) + "\n");
    fs.appendFileSync(log.file(0), JSON.stringify({ schemaVersion: 1, at: "2000-01-01T00:00:00.000Z", code: "JOB_STATE", outcome: "succeeded" }) + "\n");
    const result = await log.export(24);
    assert.equal(result.events.length, 2);
    assert.equal(result.events[0].correlationId, correlationId);
    assert.notEqual(result.events[0].deviceId, deviceId);
    assert.equal(result.events[0].deviceId, result.events[1].deviceId);
    assert(!JSON.stringify(result).includes("SECRET_EXPORT"));
    await assert.rejects(log.export(999));
  } finally { await log.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("export keeps the most recent 10,000 records and reports truncation", async () => {
  const root = temp(), log = new DiagnosticLog(root);
  try {
    fs.mkdirSync(log.dir, { recursive: true });
    const at = new Date().toISOString();
    const lines = Array.from({ length: 10001 }, (_, count) => JSON.stringify({ schemaVersion: 1, at,
      code: "JOB_STATE", outcome: "queued", count }) + "\n").join("");
    assert(Buffer.byteLength(lines) < log.maxFileBytes);
    fs.writeFileSync(log.file(0), lines);
    const result = await log.export(24);
    assert.equal(result.truncated, true);
    assert.equal(result.truncatedCount, 1);
    assert.equal(result.events.length, 10000);
    assert.equal(result.events[0].count, 1);
    assert.equal(result.events.at(-1).count, 10000);
  } finally { await log.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("run marker reports an observed incomplete close without claiming a cause", async () => {
  const root = temp();
  try {
    const first = new DiagnosticLog(root);
    assert.equal(first.beginRun(), false);
    await first.close(); // Simulate termination before the close marker was written.
    const second = new DiagnosticLog(root);
    assert.equal(second.beginRun(), true);
    assert.equal(second.status().previousRunIncompleteObserved, true);
    second.finishRun();
    await second.close();
    const third = new DiagnosticLog(root);
    assert.equal(third.beginRun(), false);
    await third.close();
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("custom actor and host identifiers remain joinable without exporting their values", async () => {
  const root = temp(), log = new DiagnosticLog(root);
  try {
    const actorId = "operator-private-name", hostId = "lab-private-host";
    log.record("FEATURE_RESULT", { outcome: "succeeded", feature: "stf_login", actorId, hostId });
    log.record("FEATURE_RESULT", { outcome: "failed", feature: "stf_login", actorId, hostId });
    await log.close();
    const reopened = new DiagnosticLog(root);
    reopened.record("FEATURE_RESULT", { outcome: "succeeded", feature: "stf_login", actorId, hostId });
    await reopened.close();
    const salt = Buffer.alloc(32, 7);
    const bundle = await log.export(24, 10000, salt);
    assert.equal(bundle.events.length, 3);
    assert.equal(bundle.events[0].actorId, bundle.events[1].actorId);
    assert.equal(bundle.events[0].actorId, bundle.events[2].actorId);
    assert.equal(bundle.events[0].hostId, bundle.events[1].hostId);
    assert.equal(bundle.events[0].hostId, bundle.events[2].hostId);
    const sourceAlias = crypto.createHmac("sha256", salt)
      .update(`hostId:${log.storedIdentifier("hostId", hostId)}`).digest("hex").slice(0, 16);
    assert.equal(sourceAlias, bundle.events[0].hostId);
    assert(!JSON.stringify(bundle).includes(actorId));
    assert(!JSON.stringify(bundle).includes(hostId));
  } finally { await log.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("bounded diagnostic draining lets timers run during a burst", async () => {
  const root = temp();
  const io = { ...fs, appendFileSync(...args) {
    const until = Date.now() + 2;
    while (Date.now() < until) { /* simulate a slow filesystem call */ }
    return fs.appendFileSync(...args);
  } };
  const log = new DiagnosticLog(root, { fs: io });
  try {
    for (let i = 0; i < 120; i++) log.record("JOB_STATE", { outcome: "queued", count: i });
    let timerRan = false;
    setTimeout(() => { timerRan = true; }, 30);
    await log.flush();
    assert.equal(timerRan, true);
  } finally { await log.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("diagnostic write failures cannot change simulated command result or audit", async () => {
  const root = temp();
  const io = { ...fs, appendFileSync() { throw Error("diagnostic disk unavailable"); } };
  const log = new DiagnosticLog(root, { fs: io });
  const store = new JsonStore(path.join(root, "data.json"));
  const coordinator = new Coordinator({ store, agent: new DeviceAgent({ provider: new SimProvider(3) }), diagnosticLog: log });
  store.diagnosticLog = log;
  try {
    await coordinator.refresh();
    const device = coordinator.devices().find((item) => item.state === "device");
    await coordinator.action(device.id, { type: "home" });
    await log.flush();
    assert(log.failures > 0);
    assert.equal(coordinator.snapshot().diagnosticStatus.writable, false);
    assert.equal(store.data.audit.at(-1).state, "succeeded");
    assert.equal(JSON.parse(fs.readFileSync(store.file, "utf8")).audit.at(-1).state, "succeeded");
  } finally { coordinator.close(); await log.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("unknown, failed and cancelled command outcomes stay distinct without replay", async () => {
  const root = temp(), log = new DiagnosticLog(root), provider = new SimProvider(3);
  const store = new JsonStore(path.join(root, "data.json"));
  const coordinator = new Coordinator({ store, agent: new DeviceAgent({ provider }), diagnosticLog: log });
  let sends = 0;
  try {
    await coordinator.refresh();
    const device = coordinator.devices().find((item) => item.state === "device");
    for (const state of ["unknown", "failed", "cancelled"]) {
      provider.action = async () => { sends++; throw Object.assign(Error("PRIVATE_ERROR_MESSAGE"), { unknown: state === "unknown", cancelled: state === "cancelled" }); };
      await assert.rejects(coordinator.action(device.id, { type: "home" }));
      assert.equal(store.data.audit.at(-1).state, state);
    }
    await log.flush();
    const result = await log.export(24);
    assert.equal(sends, 3);
    assert.deepEqual(result.events.filter((row) => row.code === "COMMAND_FINISHED").map((row) => row.outcome), ["unknown", "failed", "cancelled"]);
    assert(!JSON.stringify(result).includes("PRIVATE_ERROR_MESSAGE"));
  } finally { coordinator.close(); await log.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("database write failure is reported by code and prevents dispatch before journal commit", async () => {
  const root = temp(), log = new DiagnosticLog(root), provider = new SimProvider(3);
  const store = new JsonStore(path.join(root, "data.json"));
  const coordinator = new Coordinator({ store, agent: new DeviceAgent({ provider }), diagnosticLog: log });
  store.diagnosticLog = log;
  try {
    await coordinator.refresh();
    const device = coordinator.devices().find((item) => item.state === "device");
    let sends = 0;
    provider.action = async () => { sends++; return "should not send"; };
    const originalFile = store.file;
    const blocker = path.join(root, "blocked-parent");
    fs.writeFileSync(blocker, "file");
    store.file = path.join(blocker, "data.json");
    await assert.rejects(coordinator.action(device.id, { type: "home" }));
    store.file = originalFile;
    await log.flush();
    const exported = await log.export(24);
    assert.equal(sends, 0);
    assert(exported.events.some((event) => event.code === "STORE_WRITE_FAILED"));
    assert(exported.events.some((event) => event.code === "COMMAND_FINISHED" && event.outcome === "failed"));
  } finally { coordinator.close(); await log.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("device connection changes produce one diagnostic event without logging serials", async () => {
  const root = temp(), events = [];
  const store = new JsonStore(path.join(root, "data.json"));
  const coordinator = new Coordinator({ store, agent: new DeviceAgent({ provider: new SimProvider(3) }),
    diagnosticLog: { record: (code, data) => events.push({ code, data }) } });
  try {
    await coordinator.refresh();
    const initial = events.filter((event) => event.code === "DEVICE_STATE").length;
    await coordinator.refresh();
    assert.equal(events.filter((event) => event.code === "DEVICE_STATE").length, initial);
    const device = coordinator.agent.devices.find((item) => item.state === "device");
    device.connectionId = "00000000-0000-4000-8000-000000000099";
    coordinator.persistDevices();
    const changed = events.filter((event) => event.code === "DEVICE_STATE");
    assert.equal(changed.length, initial + 1);
    assert.equal(changed.at(-1).data.connectionId, device.connectionId);
    assert(!JSON.stringify(events).includes(device.serial));
  } finally { coordinator.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("renderer has no arbitrary diagnostic writer and log export stays admin only", () => {
  const root = path.join(__dirname, "..");
  const preload = fs.readFileSync(path.join(root, "electron", "preload.cjs"), "utf8");
  const detached = fs.readFileSync(path.join(root, "electron", "detached-preload.cjs"), "utf8");
  const main = fs.readFileSync(path.join(root, "electron", "main.cjs"), "utf8");
  assert.match(preload, /exportDiagnosticLog: \(hours\) => invoke\("export-diagnostic-log", hours\)/);
  assert(!preload.includes("diagnostic-log:record"));
  assert(!detached.includes("export-diagnostic-log"));
  const viewer = main.match(/const viewerOps = new Set\(\[([\s\S]*?)\]\)/)[1];
  const operator = main.match(/const operatorOps = new Set\(\[([\s\S]*?)\]\)/)[1];
  assert(!viewer.includes("export-diagnostic-log"));
  assert(!operator.includes("export-diagnostic-log"));
  assert.match(main, /bind\("export-diagnostic-log", async \(hours\) =>/);
  assert.match(main, /const feature = featureFor\(name, payload\)/);
  assert.match(main, /stage: featureStage/);
});
