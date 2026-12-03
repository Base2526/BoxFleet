const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { JsonStore } = require("../backend/store.cjs");
const { DeviceAgent, Coordinator } = require("../backend/core.cjs");
const { SimProvider } = require("../backend/providers.cjs");

async function fixture(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "box-slot-plan-"));
  const provider = new SimProvider(2);
  const c = new Coordinator({ store: new JsonStore(path.join(root, "data.json")), agent: new DeviceAgent({ provider }) });
  try {
    await c.refresh();
    const [a, b] = c.devices();
    c.setDevice({ id: a.id, slot: 1 });
    c.setDevice({ id: b.id, slot: 2 });
    for (const slot of [1, 2]) {
      fs.mkdirSync(path.join(root, String(slot)));
      for (const name of ["a.jpg", "b.jpg"])
        fs.writeFileSync(path.join(root, String(slot), name), `${slot}-${name}`);
    }
    await run({ c, provider, root, a, b });
  } finally {
    c.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function finished(c, id) {
  const job = c.store.data.jobs.find((item) => item.id === id);
  for (let i = 0; i < 200 && job.state === "running"; i++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.notEqual(job.state, "running");
  return job;
}

test("slot preview binds multiple files and hashes to registered slots despite discovery reorder", async () => fixture(async ({ c, provider, root, a, b }) => {
  const sent = [];
  provider.action = async (serial, action) => { sent.push([serial, path.basename(action.file), fs.readFileSync(action.file, "utf8")]); return "pushed"; };
  const plan = await c.prepareSlotFiles(root, [b.id, a.id], true);
  assert.deepEqual(plan.targets.map((item) => [item.deviceId, item.slot, item.files.length]), [[b.id, 2, 2], [a.id, 1, 2]]);
  assert(plan.targets.every((item) => item.ready && item.files.every((file) => file.sha256.length === 64 && file.destination.startsWith("/sdcard/DCIM/"))));
  assert.equal(JSON.stringify(plan).includes(root), false);
  const list = provider.list.bind(provider);
  provider.list = async () => (await list()).reverse();
  await c.refresh();
  const { id } = await c.runSlotFiles(plan.token);
  const job = await finished(c, id);
  assert.equal(job.state, "completed");
  assert.deepEqual(sent.filter(([serial]) => serial === "SIM-002").map(([, file]) => file), ["a.jpg", "b.jpg"]);
  assert.deepEqual(sent.filter(([serial]) => serial === "SIM-001").map(([, file]) => file), ["a.jpg", "b.jpg"]);
  assert(sent.every(([serial, file, contents]) => contents === `${serial === "SIM-001" ? 1 : 2}-${file}`));
  assert(job.targets.every((target) => target.steps.every((step) => step.state === "succeeded" && step.result === "pushed")));
}));

test("slot plan rejects changed files, slots and connections before dispatch", async () => fixture(async ({ c, provider, root, a, b }) => {
  const sent = [];
  provider.action = async (serial, action) => sent.push([serial, action.type]);
  let plan = await c.prepareSlotFiles(root, [a.id, b.id]);
  fs.writeFileSync(path.join(root, "1", "a.jpg"), "changed");
  await assert.rejects(c.runSlotFiles(plan.token), /ไฟล์.*เปลี่ยน/);
  assert.deepEqual(sent, []);
  plan = await c.prepareSlotFiles(root, [a.id, b.id]);
  c.setDevice({ id: a.id, slot: 3 });
  await assert.rejects(c.runSlotFiles(plan.token), /ช่องหรือการเชื่อมต่อเปลี่ยน/);
  c.setDevice({ id: a.id, slot: 1 });
  plan = await c.prepareSlotFiles(root, [a.id, b.id]);
  const list = provider.list.bind(provider);
  provider.list = async () => (await list()).map((device) => device.serial === a.serial ? { ...device, transportId: "new-transport" } : device);
  await c.refresh();
  await assert.rejects(c.runSlotFiles(plan.token), /ช่องหรือการเชื่อมต่อเปลี่ยน/);
  assert.deepEqual(sent, []);
}));

test("slot retry keeps successful file steps and requires explicit unknown confirmation", async () => fixture(async ({ c, provider, root, a }) => {
  const sent = [];
  let fail = true;
  provider.action = async (_serial, action) => {
    const name = path.basename(action.file);
    sent.push(name);
    if (name === "b.jpg" && fail) { fail = false; throw Object.assign(Error("ack lost"), { unknown: true }); }
    return "ok";
  };
  const plan = await c.prepareSlotFiles(root, [a.id]);
  const first = await finished(c, (await c.runSlotFiles(plan.token)).id);
  assert.equal(first.targets[0].state, "unknown");
  assert.match(first.targets[0].steps[1].error, /ack lost/);
  assert.deepEqual(sent, ["a.jpg", "b.jpg"]);
  await assert.rejects(c.retryFailed({ id: first.id, ids: [a.id], step: 2, confirmUnknown: false }), /No failed or unknown/);
  assert.deepEqual(sent, ["a.jpg", "b.jpg"]);
  const next = await finished(c, (await c.retryFailed({ id: first.id, ids: [a.id], step: 2, confirmUnknown: true })).id);
  assert.equal(next.state, "completed");
  assert.deepEqual(sent, ["a.jpg", "b.jpg", "b.jpg"]);
  assert.equal(next.targets[0].steps[0].state, "succeeded");
  assert.equal(next.targets[0].steps[1].attempts.length, 2);
  assert.equal(next.targets[0].steps[1].error, undefined);
}));

test("slot job stops before the next file when connection changes during transfer", async () => fixture(async ({ c, provider, root, a }) => {
  const sent = [];
  const list = provider.list.bind(provider);
  provider.action = async (_serial, action) => {
    sent.push(path.basename(action.file));
    if (sent.length === 1) {
      provider.list = async () => (await list()).map((device) => device.serial === a.serial
        ? { ...device, transportId: "reconnected" } : device);
      await c.refresh();
    }
    return "ok";
  };
  const plan = await c.prepareSlotFiles(root, [a.id]);
  const job = await finished(c, (await c.runSlotFiles(plan.token)).id);
  assert.deepEqual(sent, ["a.jpg"]);
  assert.equal(job.targets[0].state, "failed");
  assert.equal(job.targets[0].steps[0].state, "succeeded");
  assert.notEqual(job.targets[0].steps[1].state, "succeeded");
}));

test("slot job pauses between files and cancellation sends no pending file", async () => fixture(async ({ c, provider, root, a }) => {
  const sent = [];
  let release;
  provider.action = async (_serial, action) => {
    sent.push(path.basename(action.file));
    if (sent.length === 1) await new Promise((resolve) => { release = resolve; });
    return "ok";
  };
  const plan = await c.prepareSlotFiles(root, [a.id]);
  const { id } = await c.runSlotFiles(plan.token);
  for (let i = 0; i < 100 && !release; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(typeof release, "function");
  c.pauseJob(id);
  release();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(sent, ["a.jpg"]);
  c.cancelJob(id);
  const job = await finished(c, id);
  assert.equal(job.targets[0].state, "cancelled");
  assert.deepEqual(sent, ["a.jpg"]);
}));

test("slot job stops when actor authorization expires after one file", async () => fixture(async ({ c, provider, root, a }) => {
  const sent = [];
  const actor = { id: "operator-a", role: "admin", expires: Date.now() + 60000 };
  provider.action = async (_serial, action) => {
    sent.push(path.basename(action.file));
    actor.expires = Date.now() - 1;
    return "ok";
  };
  await c.access.context.run(actor, async () => {
    const plan = await c.prepareSlotFiles(root, [a.id]);
    const job = await finished(c, (await c.runSlotFiles(plan.token)).id);
    assert.deepEqual(sent, ["a.jpg"]);
    assert.equal(job.targets[0].state, "failed");
    assert.match(job.targets[0].error, /session หมดอายุ/);
  });
}));
