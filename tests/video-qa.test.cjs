const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { JsonStore } = require("../backend/store.cjs");
const { DeviceAgent, Coordinator } = require("../backend/core.cjs");
const { SimProvider } = require("../backend/providers.cjs");
const { DiagnosticLog } = require("../backend/diagnostic-log.cjs");
const { urlFor } = require("../backend/video-qa.cjs");

const header = "platform,sourceLabel,sourceKind,sourceUrl,videoLabel,videoKind,videoUrl,order,expectedSeconds";
function fixture(count = 2, diagnosticLog) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "boxfleet-video-qa-"));
  const provider = new SimProvider(count);
  const originalList = provider.list.bind(provider);
  provider.list = async () => (await originalList()).map((row) => ({ ...row, state: "device" }));
  let actions = 0;
  provider.action = async () => { actions++; throw Error("video QA must not dispatch simulator input"); };
  const store = new JsonStore(path.join(root, "data.json"));
  const coordinator = new Coordinator({ store, agent: new DeviceAgent({ provider }), diagnosticLog });
  return { root, store, provider, coordinator, actions: () => actions, async close() { coordinator.close(); fs.rmSync(root, { recursive: true, force: true }); } };
}
function registry(coordinator, n = 1) {
  const source = coordinator.videoQaSaveSource({ platform: "facebook", kind: "page", label: "FB-PAGE-A", url: "https://facebook.com/example-page" });
  const videos = Array.from({ length: n }, (_, i) => coordinator.videoQaSaveVideo({ sourceId: source.id, kind: "video", label: `VID-${i + 1}`,
    url: `https://facebook.com/example-page/videos/${i + 1}`, order: i + 1 }));
  return { source, videos };
}

test("platform URLs reject credentials, query strings, lookalike hosts, and cross-platform content", () => {
  assert.equal(urlFor("facebook", "https://www.facebook.com/example-page/"), "https://facebook.com/example-page");
  for (const bad of ["http://facebook.com/example", "https://user:pass@facebook.com/example",
    "https://facebook.com.evil.test/example", "https://facebook.com/example?token=secret", "https://facebook.com/example#secret",
    "https://instagram.com/example", "https://facebook.com/"]) assert.throws(() => urlFor("facebook", bad));
});

test("CSV preview validates every row; duplicate and failed write leave registry untouched", async () => {
  const { coordinator, store, close } = fixture();
  try {
    const row = "facebook,FB-PAGE-A,page,https://facebook.com/example-page,VID-001,video,https://facebook.com/example-page/videos/1,1,30";
    const bad = `${header}\n${row}\nfacebook,FB-PAGE-A,page,https://facebook.com/example-page,VID-002,video,https://facebook.com.evil.test/videos/2,2,30`;
    const preview = coordinator.videoQaImportPreview(bad);
    assert.equal(preview.valid, false);
    assert.equal(preview.rows[1].valid, false);
    assert.throws(() => coordinator.videoQaImport(bad), /preview/);
    assert.deepEqual(store.data.videoQaVideos, []);
    assert.equal(coordinator.videoQaImportPreview(`${header}\n${row}\n${row}`).valid, false);
    const original = store.save.bind(store);
    store.save = () => { throw Error("disk full"); };
    assert.throws(() => coordinator.videoQaImport(`${header}\n${row}`), /disk full/);
    assert.deepEqual(store.data.videoQaSources, []);
    store.save = original;
    assert.deepEqual(coordinator.videoQaImport(`${header}\n${row}`), { addedSources: 1, addedVideos: 1 });
    assert.equal(store.data.videoQaVideos.length, 1);
    assert.throws(() => coordinator.videoQaImport(`${header}\n${row}`), /preview/);
  } finally { await close(); }
});

test("ten simulator devices get isolated bounded assignments and require operator evidence", async () => {
  const { coordinator: c, store, close, actions } = fixture(10);
  try {
    await c.refresh();
    const { videos } = registry(c, 2), devices = c.devices();
    for (const device of devices) c.videoQaSaveViewer({ deviceId: device.id, platform: "facebook", label: `VIEWER-${device.serial}` });
    const plan = c.videoQaSavePlan({ name: "study", mode: "compare", videoIds: videos.map((v) => v.id),
      deviceIds: devices.map((d) => d.id), maxRounds: 2, endsAt: new Date(Date.now() + 3600000).toISOString() });
    const preview = c.videoQaPreview(plan.id);
    assert.equal(preview.length, 40);
    assert(preview.every((row) => row.ready), JSON.stringify(preview.filter((row) => !row.ready).map((row) => row.reason)));
    const { id: runId } = c.videoQaStart(plan.id);
    assert.throws(() => c.videoQaStart(plan.id), /กำลังทำ/);
    const run = store.data.videoQaRuns.find((row) => row.id === runId);
    const first = run.items[0], sameDevice = run.items.find((row) => row.id !== first.id && row.deviceId === first.deviceId);
    assert.equal(Object.hasOwn(c.videoQaBegin({ runId, itemId: first.id }), "binding"), false);
    assert.equal(Object.hasOwn(c.snapshot().videoQaRuns[0].items[0], "binding"), false);
    assert.equal(Object.hasOwn(store.export().videoQaRuns[0].items[0], "binding"), false);
    assert.throws(() => c.videoQaBegin({ runId, itemId: sameDevice.id }), /มีรายการตรวจ/);
    assert.throws(() => c.videoQaRecord({ runId, itemId: first.id, state: "completed" }), /ลำดับสถานะ/);
    c.videoQaRecord({ runId, itemId: first.id, state: "target_verified" });
    c.videoQaRecord({ runId, itemId: first.id, state: "playing" });
    c.videoQaRecord({ runId, itemId: first.id, state: "completed" });
    assert.equal(store.data.videoQaRuns[0].items[0].evidence, "operator_confirmed");
    c.videoQaBegin({ runId, itemId: sameDevice.id });
    const serial = devices.find((row) => row.id === first.deviceId).serial;
    const current = c.agent.devices.find((row) => row.serial === serial);
    current.connectionId = "changed-connection";
    c.videoQaRecord({ runId, itemId: sameDevice.id, state: "completed" });
    assert.equal(store.data.videoQaRuns[0].items.find((row) => row.id === sameDevice.id).state, "unknown");
    assert.equal(actions(), 0);
    c.videoQaControl({ runId, action: "pause" });
    assert.throws(() => c.videoQaBegin({ runId, itemId: run.items[1].id }), /ยังเริ่มไม่ได้/);
    c.videoQaControl({ runId, action: "cancel" });
    assert(store.data.videoQaRuns[0].items.every((row) => ["completed", "unknown", "cancelled"].includes(row.state)));
  } finally { await close(); }
});

test("live needs elapsed monitoring time and normal video never completes from a timer alone", async () => {
  const { coordinator: c, store, close } = fixture();
  try {
    await c.refresh();
    const source = c.videoQaSaveSource({ platform: "tiktok", kind: "account", label: "TK-A", url: "https://tiktok.com/@example" });
    const live = c.videoQaSaveVideo({ sourceId: source.id, label: "LIVE-001", kind: "live", url: "https://tiktok.com/@example/live", expectedSeconds: 60 });
    const device = c.devices()[0];
    c.videoQaSaveViewer({ deviceId: device.id, platform: "tiktok", label: "VIEWER-A" });
    const plan = c.videoQaSavePlan({ name: "live", mode: "distribute", videoIds: [live.id], deviceIds: [device.id],
      maxRounds: 1, endsAt: new Date(Date.now() + 3600000).toISOString() });
    const { id: runId } = c.videoQaStart(plan.id), itemId = store.data.videoQaRuns[0].items[0].id;
    c.videoQaBegin({ runId, itemId });
    c.videoQaRecord({ runId, itemId, state: "target_verified" });
    c.videoQaRecord({ runId, itemId, state: "playing" });
    assert.throws(() => c.videoQaRecord({ runId, itemId, state: "monitored" }), /ยังไม่ครบ/);
    c.videoQaRecord({ runId, itemId, state: "unknown", reasonCode: "frame_stale" });
    assert.equal(store.data.videoQaRuns[0].items[0].state, "unknown");
  } finally { await close(); }
});

test("diagnostic export retains correlation-safe run identifiers and excludes content URLs and secrets", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "boxfleet-video-log-"));
  const log = new DiagnosticLog(root), setup = fixture(1, log);
  try {
    const c = setup.coordinator;
    await c.refresh();
    const { videos } = registry(c), device = c.devices()[0];
    c.videoQaSaveViewer({ deviceId: device.id, platform: "facebook", label: "VIEWER-A" });
    const plan = c.videoQaSavePlan({ name: "log", mode: "distribute", videoIds: [videos[0].id], deviceIds: [device.id],
      maxRounds: 1, endsAt: new Date(Date.now() + 3600000).toISOString() });
    const { id: runId } = c.videoQaStart(plan.id);
    c.videoQaBegin({ runId, itemId: c.store.data.videoQaRuns[0].items[0].id });
    await log.flush();
    const exported = await log.export(24), serialized = JSON.stringify(exported);
    assert(exported.events.some((row) => row.code === "VIDEO_QA_EVENT" && row.runId === runId && row.planId === plan.id));
    assert(!serialized.includes("example-page"));
    assert(!serialized.includes("VIEWER-A"));
    assert(!serialized.includes("token="));
  } finally { await log.close(); await setup.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("snapshot marks a changed connection unknown, leaves queued work bounded, and blocks other jobs on an active device", async () => {
  const { coordinator: c, store, close } = fixture();
  try {
    await c.refresh();
    const { videos } = registry(c), device = c.devices()[0];
    c.videoQaSaveViewer({ deviceId: device.id, platform: "facebook", label: "VIEWER-A" });
    const plan = c.videoQaSavePlan({ name: "binding", mode: "distribute", videoIds: [videos[0].id],
      deviceIds: [device.id], maxRounds: 2, endsAt: new Date(Date.now() + 3600000).toISOString() });
    const { id: runId } = c.videoQaStart(plan.id), itemId = store.data.videoQaRuns[0].items[0].id;
    c.videoQaBegin({ runId, itemId });
    await assert.rejects(c.batch({ deviceIds: [device.id], action: { type: "home" } }), /แผนตรวจ/);
    const [macro] = c.saveMacro({ name: "home", steps: [{ type: "home" }] });
    await assert.rejects(c.runMacro({ macroId: macro.id, deviceIds: [device.id] }), /แผนตรวจ/);
    c.agent.devices.find((row) => row.serial === device.serial).connectionId = "different";
    c.snapshot();
    assert.equal(store.data.videoQaRuns[0].items[0].state, "unknown");
    assert.equal(store.data.videoQaRuns[0].items[1].state, "queued");
    assert.throws(() => c.videoQaRecord({ runId, itemId, state: "completed" }), /ไม่ได้อยู่ระหว่างตรวจ/);
  } finally { await close(); }
});

test("frame samples report only image changes and never turn a video into completed", async () => {
  const { coordinator: c, store, provider, close } = fixture();
  try {
    await c.refresh();
    const { videos } = registry(c), device = c.devices()[0];
    c.videoQaSaveViewer({ deviceId: device.id, platform: "facebook", label: "VIEWER-A" });
    const plan = c.videoQaSavePlan({ name: "frames", mode: "distribute", videoIds: [videos[0].id],
      deviceIds: [device.id], maxRounds: 1, endsAt: new Date(Date.now() + 3600000).toISOString() });
    const { id: runId } = c.videoQaStart(plan.id), itemId = store.data.videoQaRuns[0].items[0].id;
    c.videoQaBegin({ runId, itemId });
    c.videoQaRecord({ runId, itemId, state: "target_verified" });
    let image = "data:image/png;base64,AAAA";
    provider.screenshot = async () => image;
    assert.equal((await c.videoQaObserve({ runId, itemId })).changed, null);
    store.data.videoQaRuns[0].items[0].lastFrameAt = new Date(Date.now() - 3000).toISOString();
    assert.equal((await c.videoQaObserve({ runId, itemId })).changed, false);
    store.data.videoQaRuns[0].items[0].lastFrameAt = new Date(Date.now() - 3000).toISOString();
    image = "data:image/png;base64,BBBB";
    assert.equal((await c.videoQaObserve({ runId, itemId })).changed, true);
    assert.equal(store.data.videoQaRuns[0].items[0].state, "target_verified");
    assert.equal(store.data.videoQaRuns[0].items[0].frameChanges, 1);
    assert(!JSON.stringify(store.data.videoQaRuns).includes("AAAA"));
    assert(!JSON.stringify(store.data.videoQaRuns).includes("BBBB"));
  } finally { await close(); }
});

test("backup retains registry, plans and results without credentials; report separates operator evidence from views", async () => {
  const { coordinator: c, store, close } = fixture();
  try {
    await c.refresh();
    const { videos } = registry(c), device = c.devices()[0];
    c.videoQaSaveViewer({ deviceId: device.id, platform: "facebook", label: "VIEWER-A" });
    const plan = c.videoQaSavePlan({ name: "backup", mode: "distribute", videoIds: [videos[0].id],
      deviceIds: [device.id], maxRounds: 1, endsAt: new Date(Date.now() + 3600000).toISOString() });
    const { id: runId } = c.videoQaStart(plan.id);
    const copy = require("../backend/backup.cjs").validateBackup(store.export());
    assert.equal(copy.videoQaSources.length, 1);
    assert.equal(copy.videoQaViewers.length, 1);
    assert.equal(copy.videoQaRuns[0].items.length, 1);
    const report = c.videoQaReport(runId);
    assert.equal(report.platformViewsCertified, false);
    assert.equal(report.automaticPlaybackCompletion, false);
    assert.equal(report.byRound[0].key, 1);
    assert.equal(report.items[0].state, "queued");
    assert(!JSON.stringify(report).includes("https://"));
  } finally { await close(); }
});

test("100 fictional sources and ten simulator devices yield a bounded 1,000-item plan", async () => {
  const { coordinator: c, close } = fixture(10);
  try {
    await c.refresh();
    const rows = Array.from({ length: 100 }, (_, i) =>
      `facebook,FB-PAGE-${i},page,https://facebook.com/example-${i},VID-${i},video,https://facebook.com/example-${i}/videos/1,1,30`);
    const result = c.videoQaImport(`${header}\n${rows.join("\n")}`);
    assert.equal(result.addedSources, 100);
    for (const device of c.devices()) c.videoQaSaveViewer({ deviceId: device.id, platform: "facebook", label: `VIEWER-${device.serial}` });
    const plan = c.videoQaSavePlan({ name: "scale fixture", mode: "compare", videoIds: c.store.data.videoQaVideos.map((row) => row.id),
      deviceIds: c.devices().map((row) => row.id), maxRounds: 1, endsAt: new Date(Date.now() + 3600000).toISOString() });
    assert.equal(c.videoQaPreview(plan.id).length, 1000);
    const started = performance.now();
    c.videoQaStart(plan.id);
    assert(performance.now() - started < 2000, "starting 1,000 simulator items must remain bounded");
    assert.equal(c.snapshot().videoQaRuns[0].items.length, 1000);
  } finally { await close(); }
});

test("expired actor and offline device become unknown without dispatch or replay", async () => {
  const { coordinator: c, store, close, actions } = fixture(2);
  try {
    await c.refresh();
    const { videos } = registry(c), devices = c.devices();
    for (const device of devices) c.videoQaSaveViewer({ deviceId: device.id, platform: "facebook", label: `VIEWER-${device.serial}` });
    const plan = c.videoQaSavePlan({ name: "expiry", mode: "compare", videoIds: [videos[0].id],
      deviceIds: devices.map((d) => d.id), maxRounds: 1, endsAt: new Date(Date.now() + 3600000).toISOString() });
    const { id: runId } = c.videoQaStart(plan.id), [first, second] = store.data.videoQaRuns[0].items;
    const operator = { id: "00000000-0000-4000-8000-000000000999", role: "operator", expires: Date.now() + 60000 };
    c.access.context.run(operator, () => c.videoQaBegin({ runId, itemId: first.id }));
    const other = { id: "00000000-0000-4000-8000-000000000998", role: "operator", expires: Date.now() + 60000 };
    assert.throws(() => c.access.context.run(other, () => c.videoQaRecord({ runId, itemId: first.id,
      state: "unknown", reasonCode: "unknown" })), /ผู้ใช้อื่น/);
    assert.throws(() => c.access.context.run(other, () => c.videoQaControl({ runId, action: "cancel" })), /ผู้ใช้อื่น/);
    c.videoQaBegin({ runId, itemId: second.id });
    c.accounts = [{ ...operator, expires: Date.now() - 1 }, { id: "desktop", role: "admin", expires: Date.now() + 60000 }];
    c.agent.devices.find((row) => row.serial === devices[1].serial).state = "offline";
    c.snapshot();
    assert.deepEqual(store.data.videoQaRuns[0].items.map((item) => item.state), ["unknown", "unknown"]);
    assert.equal(actions(), 0);
  } finally { await close(); }
});

test("backup validation rejects tampered platform URLs; failed diagnostics do not change item outcome", async () => {
  const { coordinator: c, store, close } = fixture(1, { record() { throw Error("log unavailable"); } });
  try {
    await c.refresh();
    const { videos } = registry(c), device = c.devices()[0];
    c.videoQaSaveViewer({ deviceId: device.id, platform: "facebook", label: "VIEWER-A" });
    const plan = c.videoQaSavePlan({ name: "logging", mode: "distribute", videoIds: [videos[0].id],
      deviceIds: [device.id], maxRounds: 1, endsAt: new Date(Date.now() + 3600000).toISOString() });
    const copy = store.export();
    copy.videoQaSources[0].url = "https://facebook.com.evil.test/page";
    assert.throws(() => require("../backend/backup.cjs").validateBackup(copy), /ลิงก์/);
    const { id: runId } = c.videoQaStart(plan.id), itemId = store.data.videoQaRuns[0].items[0].id;
    c.videoQaBegin({ runId, itemId });
    c.videoQaRecord({ runId, itemId, state: "unknown", reasonCode: "ui_changed" });
    assert.equal(store.data.videoQaRuns[0].items[0].state, "unknown");
  } finally { await close(); }
});

test("bounded history prunes only finished runs and reports how many were removed", async () => {
  const { coordinator: c, store, close } = fixture();
  try {
    await c.refresh();
    const { videos } = registry(c), device = c.devices()[0];
    c.videoQaSaveViewer({ deviceId: device.id, platform: "facebook", label: "VIEWER-A" });
    const plan = c.videoQaSavePlan({ name: "history", mode: "distribute", videoIds: [videos[0].id],
      deviceIds: [device.id], maxRounds: 1, endsAt: new Date(Date.now() + 3600000).toISOString() });
    for (let i = 0; i < 11; i++) {
      const run = c.videoQaStart(plan.id);
      c.videoQaControl({ runId: run.id, action: "cancel" });
    }
    assert.equal(store.data.videoQaRuns.length, 10);
    assert.equal(store.data.videoQaRunsPruned, 1);
    assert.equal(c.snapshot().videoQaRunsPruned, 1);
  } finally { await close(); }
});

test("future start and spaced rounds gate manual work without automatic dispatch", async () => {
  const { coordinator: c, store, close, actions } = fixture();
  try {
    await c.refresh();
    const { videos } = registry(c), device = c.devices()[0];
    c.videoQaSaveViewer({ deviceId: device.id, platform: "facebook", label: "VIEWER-A" });
    const future = c.videoQaSavePlan({ name: "future", mode: "distribute", videoIds: [videos[0].id],
      deviceIds: [device.id], maxRounds: 2, startsAt: new Date(Date.now() + 60000).toISOString(),
      roundIntervalMinutes: 30, endsAt: new Date(Date.now() + 3600000).toISOString() });
    assert(c.videoQaPreview(future.id).every((row) => !row.ready && row.reason === "ยังไม่ถึงรอบเวลา"));
    assert.throws(() => c.videoQaStart(future.id), /ยังไม่ถึงเวลา/);
    const plan = c.videoQaSavePlan({ name: "spaced", mode: "distribute", videoIds: [videos[0].id],
      deviceIds: [device.id], maxRounds: 2, startsAt: new Date(Date.now() - 60000).toISOString(),
      roundIntervalMinutes: 30, endsAt: new Date(Date.now() + 3600000).toISOString() });
    const preview = c.videoQaPreview(plan.id);
    assert.equal(preview[0].ready, true);
    assert.equal(preview[1].ready, false);
    assert.equal(preview[1].reason, "ยังไม่ถึงรอบเวลา");
    const { id: runId } = c.videoQaStart(plan.id);
    assert.throws(() => c.videoQaStart(plan.id), /กำลังทำ/);
    assert.throws(() => c.videoQaBegin({ runId, itemId: store.data.videoQaRuns[0].items[1].id }), /ยังไม่ถึงรอบเวลา/);
    assert.equal(actions(), 0);
  } finally { await close(); }
});

test("cancelling while a frame is in flight does not save a late observation", async () => {
  const { coordinator: c, store, provider, close } = fixture();
  try {
    await c.refresh();
    const { videos } = registry(c), device = c.devices()[0];
    c.videoQaSaveViewer({ deviceId: device.id, platform: "facebook", label: "VIEWER-A" });
    const plan = c.videoQaSavePlan({ name: "cancel frame", mode: "distribute", videoIds: [videos[0].id],
      deviceIds: [device.id], maxRounds: 1, endsAt: new Date(Date.now() + 3600000).toISOString() });
    const { id: runId } = c.videoQaStart(plan.id), itemId = store.data.videoQaRuns[0].items[0].id;
    c.videoQaBegin({ runId, itemId });
    c.videoQaRecord({ runId, itemId, state: "target_verified" });
    let release;
    provider.screenshot = () => new Promise((resolve) => { release = () => resolve("data:image/png;base64,AAAA"); });
    const observing = c.videoQaObserve({ runId, itemId });
    await new Promise((resolve) => setImmediate(resolve));
    c.videoQaControl({ runId, action: "cancel" });
    release();
    await assert.rejects(observing, /ถูกยกเลิก|เปลี่ยน/);
    assert.equal(store.data.videoQaRuns[0].items[0].state, "unknown");
    assert.equal(store.data.videoQaRuns[0].items[0].frameSamples, undefined);
    assert.equal(c.videoQaFrameHashes.size, 0);
  } finally { await close(); }
});

test("automatic queue creates one bounded manual review run without device actions, including after restart", async () => {
  const { coordinator: c, store, provider, close, actions } = fixture(2);
  let restarted;
  try {
    await c.refresh();
    const { videos } = registry(c, 2), devices = c.devices();
    for (const device of devices) c.videoQaSaveViewer({ deviceId: device.id, platform: "facebook", label: `VIEWER-${device.serial}` });
    const plan = c.videoQaSavePlan({ name: "auto queue", mode: "compare", videoIds: videos.map((row) => row.id),
      deviceIds: devices.map((row) => row.id), maxRounds: 2, roundIntervalMinutes: 15, autoQueue: true,
      endsAt: new Date(Date.now() + 3600000).toISOString() });
    c.agent.devices[0].state = "offline";
    c.videoQaTickQueue();
    assert.equal(store.data.videoQaRuns.length, 1);
    assert.equal(store.data.videoQaRuns[0].planId, plan.id);
    assert.equal(store.data.videoQaRuns[0].items.length, 8);
    assert(store.data.videoQaRuns[0].items.every((item) => item.state === "queued"));
    assert.equal(store.data.videoQaPlans[0].autoRunId, store.data.videoQaRuns[0].id);
    const backup = require("../backend/backup.cjs").validateBackup(store.export());
    assert.equal(backup.videoQaPlans[0].autoQueue, true);
    assert.equal(backup.videoQaPlans[0].autoRunId, store.data.videoQaRuns[0].id);
    assert.equal(actions(), 0);
    c.videoQaTickQueue();
    assert.equal(store.data.videoQaRuns.length, 1);
    c.videoQaControl({ runId: store.data.videoQaRuns[0].id, action: "cancel" });
    c.videoQaTickQueue();
    assert.equal(store.data.videoQaRuns.length, 1);
    c.close();
    restarted = new Coordinator({ store: new JsonStore(path.join(c.store.file)), agent: new DeviceAgent({ provider }) });
    await restarted.refresh();
    restarted.videoQaTickQueue();
    assert.equal(restarted.store.data.videoQaRuns.length, 1);
  } finally { restarted?.close(); await close(); }
});

test("automatic queue stops on expired owner and retries an atomic storage failure without a duplicate", async () => {
  const { coordinator: c, store, close, actions } = fixture();
  try {
    await c.refresh();
    const { videos } = registry(c), device = c.devices()[0];
    c.videoQaSaveViewer({ deviceId: device.id, platform: "facebook", label: "VIEWER-A" });
    const first = c.videoQaSavePlan({ name: "owner gone", mode: "distribute", videoIds: [videos[0].id],
      deviceIds: [device.id], maxRounds: 1, autoQueue: true, endsAt: new Date(Date.now() + 3600000).toISOString() });
    c.accounts = [];
    c.videoQaTickQueue();
    assert.equal(store.data.videoQaPlans.find((row) => row.id === first.id).autoQueueStoppedReason, "owner_unavailable");
    assert.equal(store.data.videoQaRuns.length, 0);
    c.accounts = null;
    const second = c.videoQaSavePlan({ name: "disk retry", mode: "distribute", videoIds: [videos[0].id],
      deviceIds: [device.id], maxRounds: 1, autoQueue: true, endsAt: new Date(Date.now() + 3600000).toISOString() });
    const save = store.save.bind(store);
    store.save = () => { throw Error("fixture write failure"); };
    c.videoQaTickQueue();
    assert.equal(store.data.videoQaPlans.find((row) => row.id === second.id).autoQueuedAt, undefined);
    assert.equal(store.data.videoQaRuns.length, 0);
    store.save = save;
    c.videoQaQueueRetryAfter = 0;
    c.videoQaTickQueue();
    assert.equal(store.data.videoQaRuns.length, 1);
    assert.equal(actions(), 0);
  } finally { await close(); }
});

test("manual review reasons stay allowlisted and never turn unknown into completed", async () => {
  const { coordinator: c, store, close } = fixture();
  try {
    await c.refresh();
    const { videos } = registry(c, 5), device = c.devices()[0];
    c.videoQaSaveViewer({ deviceId: device.id, platform: "facebook", label: "VIEWER-A" });
    const plan = c.videoQaSavePlan({ name: "review reasons", mode: "distribute", videoIds: videos.map((row) => row.id),
      deviceIds: [device.id], maxRounds: 1, endsAt: new Date(Date.now() + 3600000).toISOString() });
    const { id: runId } = c.videoQaStart(plan.id);
    for (const [index, reasonCode] of ["mfa_required", "captcha_required", "buffering", "popup_interruption", "evidence_insufficient"].entries()) {
      const itemId = store.data.videoQaRuns[0].items[index].id;
      c.videoQaBegin({ runId, itemId });
      c.videoQaRecord({ runId, itemId, state: "unknown", reasonCode });
    }
    assert(store.data.videoQaRuns[0].items.every((item) => item.state === "unknown"));
    assert.equal(c.videoQaReport(runId).counts.completed, 0);
  } finally { await close(); }
});

test("scheduler tick queues due work once, preserves the owner, and never dispatches device input", async () => {
  const { coordinator: c, store, close, actions } = fixture();
  try {
    await c.refresh();
    const { videos } = registry(c), device = c.devices()[0];
    const plan = c.videoQaSavePlan({ name: "scheduled queue", mode: "distribute", videoIds: [videos[0].id],
      deviceIds: [device.id], maxRounds: 1, autoQueue: true, startsAt: new Date(Date.now() - 1000).toISOString(),
      endsAt: new Date(Date.now() + 3600000).toISOString() });
    await c.tickSchedules();
    await c.tickSchedules();
    assert.equal(store.data.videoQaRuns.length, 1);
    assert.equal(store.data.videoQaRuns[0].planId, plan.id);
    assert.equal(store.data.videoQaRuns[0].items[0].state, "queued");
    assert.equal(actions(), 0);
  } finally { await close(); }
});

test("auto queue trace contains plan and run IDs, and strips URL, account label, and extra payload", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "boxfleet-video-queue-log-"));
  const log = new DiagnosticLog(root), setup = fixture(1, log);
  try {
    const { coordinator: c, store } = setup;
    await c.refresh();
    const { videos } = registry(c), device = c.devices()[0];
    const plan = c.videoQaSavePlan({ name: "private label", mode: "distribute", videoIds: [videos[0].id],
      deviceIds: [device.id], maxRounds: 1, autoQueue: true, endsAt: new Date(Date.now() + 3600000).toISOString() });
    c.videoQaTickQueue();
    await log.flush();
    const exported = await log.export(24);
    const queued = exported.events.find((row) => row.feature === "video_qa_queue_created");
    assert.equal(queued.planId, plan.id);
    assert.equal(queued.runId, store.data.videoQaRuns[0].id);
    assert.equal(queued.jobId, queued.runId);
    const serialized = JSON.stringify(exported);
    for (const secret of ["example-page", "private label", "https://", "screen payload"]) assert(!serialized.includes(secret));
  } finally { await log.close(); await setup.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
