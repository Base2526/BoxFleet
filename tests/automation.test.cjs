const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { JsonStore } = require("../backend/store.cjs");
const { DeviceAgent, Coordinator } = require("../backend/core.cjs");
const { SimProvider } = require("../backend/providers.cjs");
const { expand } = require("../backend/targets.cjs");

test("bounded loops, per-device variables and seeded pauses expand to a stable plan", () => {
  const steps = [{ type: "loop", times: 2, steps: [
    { type: "text", text: "{{caption}} {{serial}}" },
    { type: "wait", minMs: 100, maxMs: 200 },
  ] }];
  const device = { id: "id-A", serial: "SER-A" };
  const options = { speed: 2, planSeed: "plan-1" };
  const first = expand(steps, device, { caption: "hello" }, options);
  assert.deepEqual(first, expand(steps, device, { caption: "hello" }, options));
  assert.equal(first.length, 4);
  assert.equal(first[0].text, "hello SER-A");
  assert(first[1].ms >= 50 && first[1].ms <= 100);
  assert(first[3].ms >= 50 && first[3].ms <= 100);
  assert.throws(() => expand(steps, device, {}, options), /caption/);
  assert.throws(() => expand([{ type: "loop", times: 20, steps: Array(6).fill({ type: "home" }) }], device), /100/);
});

test("preview and execution use the same device-bound plan", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "box-auto-"));
  const provider = new SimProvider(1);
  const sent = [];
  provider.action = async (_serial, command) => sent.push(command);
  const c = new Coordinator({
    store: new JsonStore(path.join(directory, "data.json")),
    agent: new DeviceAgent({ provider }),
  });
  try {
    await c.refresh();
    const deviceId = c.devices()[0].id;
    const [macro] = c.saveMacro({
      name: "per device",
      speed: 2,
      steps: [{ type: "loop", times: 2, steps: [
        { type: "text", text: "{{caption}}" },
        { type: "wait", minMs: 2, maxMs: 4 },
      ] }],
    });
    const input = {
      macroId: macro.id,
      deviceIds: [deviceId],
      variables: { [deviceId]: { caption: "one" } },
      planSeed: "preview-1",
    };
    const preview = c.preview(input)[0].steps;
    assert.equal(preview.length, 4);
    const { id } = await c.runMacro(input);
    const job = c.store.data.jobs.find((j) => j.id === id);
    assert.deepEqual(job.targets[0].steps.map((s) => s.command), preview.map(({ supported, reason, ...s }) => s));
    while (job.state === "running") await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(job.state, "completed");
    assert.deepEqual(sent.map((s) => s.text), ["one", "one"]);
    assert.throws(() => c.preview({ ...input, variables: { other: { caption: "wrong" } } }), /ไม่ตรง/);
  } finally {
    c.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("paused Macro does not dispatch the next device command and cancellation releases the pause", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "box-auto-pause-"));
  const provider = new SimProvider(1);
  const sent = [];
  provider.action = async (_serial, command) => sent.push(command.type);
  const c = new Coordinator({
    store: new JsonStore(path.join(directory, "data.json")),
    agent: new DeviceAgent({ provider }),
  });
  try {
    await c.refresh();
    const deviceId = c.devices()[0].id;
    const [macro] = c.saveMacro({ name: "pause", steps: [
      { type: "wait", ms: 30 }, { type: "home" },
    ] });
    const first = await c.runMacro({ macroId: macro.id, deviceIds: [deviceId] });
    c.pauseJob(first.id);
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.deepEqual(sent, []);
    c.resumeJob(first.id);
    const job = c.store.data.jobs.find((j) => j.id === first.id);
    while (job.state === "running") await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(job.state, "completed");
    assert.deepEqual(sent, ["home"]);

    sent.length = 0;
    const second = await c.runMacro({ macroId: macro.id, deviceIds: [deviceId] });
    c.pauseJob(second.id);
    c.cancelJob(second.id);
    const cancelled = c.store.data.jobs.find((j) => j.id === second.id);
    while (cancelled.state === "running") await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(cancelled.state, "cancelled");
    assert.deepEqual(sent, []);
  } finally {
    c.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("slot file batch rejects swapped bindings and sends each pinned file to its own identity", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "box-slot-files-"));
  const provider = new SimProvider(2);
  const sent = [];
  let failSecond = true;
  provider.action = async (serial, command) => {
    sent.push([serial, path.basename(command.file)]);
    if (serial === "SIM-002" && failSecond) { failSecond = false; throw Error("temporary failure"); }
    return "ok";
  };
  const c = new Coordinator({ store: new JsonStore(path.join(directory, "data.json")), agent: new DeviceAgent({ provider }) });
  try {
    await c.refresh();
    const [a, b] = c.devices();
    c.setDevice({ id: a.id, slot: 1 });
    c.setDevice({ id: b.id, slot: 2 });
    const one = path.join(directory, "one.jpg"), two = path.join(directory, "two.jpg");
    fs.writeFileSync(one, "one"); fs.writeFileSync(two, "two");
    const action = {
      type: "push",
      files: { [a.id]: one, [b.id]: two },
      slotBindings: { [a.id]: 1, [b.id]: 2 },
      connectionBindings: { [a.id]: a.connectionId, [b.id]: b.connectionId },
      expectedAssets: {
        [a.id]: await require("../backend/transfer.cjs").pin({ type: "push", file: one }),
        [b.id]: await require("../backend/transfer.cjs").pin({ type: "push", file: two }),
      },
    };
    assert.equal(c.preview({ deviceIds: [a.id, b.id], action })[0].steps[0].supported, true);
    await assert.rejects(c.batch({ deviceIds: [a.id, b.id], action: { ...action, slotBindings: { [a.id]: 2, [b.id]: 1 } } }), /ไม่ตรง/);
    assert.deepEqual(sent, []);
    const { id } = await c.batch({ deviceIds: [a.id, b.id], action });
    const job = c.store.data.jobs.find((j) => j.id === id);
    while (job.state === "running") await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(job.state, "completed-with-errors");
    assert.deepEqual(sent.sort(), [[a.serial, "one.jpg"], [b.serial, "two.jpg"]].sort());
    const retry = await c.retryFailed(id);
    const retried = c.store.data.jobs.find((j) => j.id === retry.id);
    while (retried.state === "running") await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(retried.state, "completed");
    assert.deepEqual(sent.filter(([serial]) => serial === a.serial), [[a.serial, "one.jpg"]]);
    assert.equal(sent.filter(([serial]) => serial === b.serial).length, 2);
  } finally { c.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test("restricted scripts and saved ADB commands reject unbounded or shell steps", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "box-script-"));
  const provider = new SimProvider(1);
  const sent = [];
  provider.action = async (_serial, command) => { sent.push(command.type); return "ok"; };
  const c = new Coordinator({ store: new JsonStore(path.join(directory, "data.json")), agent: new DeviceAgent({ provider }) });
  try {
    await c.refresh();
    const id = c.devices()[0].id;
    assert.throws(() => c.saveScript({ name: "bad", steps: [{ type: "shell", command: "echo x" }] }), /tap\/swipe\/text\/wait/);
    assert.throws(() => c.saveScript({ name: "long", steps: Array(21).fill({ type: "tap", x: 1, y: 1 }) }), /1–20/);
    assert.throws(() => c.saveScript({ name: "wait", steps: [{ type: "wait", ms: 60000 }, { type: "wait", ms: 60000 }, { type: "wait", ms: 1 }] }), /120/);
    assert.throws(() => c.saveCommand({ name: "shell", action: { type: "shell", command: "echo x" } }), /รองรับ/);
    const script = c.saveScript({ name: "safe", steps: [{ type: "tap", x: 5, y: 8 }, { type: "wait", ms: 1 }, { type: "text", text: "hi" }] });
    const command = c.saveCommand({ name: "home", action: { type: "home", injected: "ignored" } });
    assert.deepEqual(command.action, { type: "home" });
    const { id: jobId } = await c.runScript({ scriptId: script.id, deviceIds: [id] });
    const job = c.store.data.jobs.find((j) => j.id === jobId);
    while (job.state === "running") await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(job.state, "completed");
    assert.deepEqual(sent, ["tap", "text"]);
    assert.throws(() => c.runScript({ scriptId: "missing", deviceIds: [id] }), /ไม่พบ/);
  } finally { c.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});
