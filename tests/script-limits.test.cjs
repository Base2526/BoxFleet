const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { compileScript } = require("../backend/script.cjs");
const { JsonStore } = require("../backend/store.cjs");
const { DeviceAgent, Coordinator } = require("../backend/core.cjs");
const { SimProvider } = require("../backend/providers.cjs");

test("script allowlist and byte budget reject unbounded input", () => {
  assert.throws(() => compileScript(Array.from({ length: 21 }, () => ({ type: "tap", x: 1, y: 1 }))), /20/);
  assert.throws(() => compileScript([{ type: "shell", command: "id" }]), /tap\/swipe/);
  assert.throws(() => compileScript([{ type: "text", text: "ก".repeat(2000) }, { type: "text", text: "ก".repeat(2000) }]), /8 KiB/);
});

test("script runtime stops before the next device command", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "box-script-limit-"));
  const provider = new SimProvider(1);
  const sent = [];
  provider.action = async (_serial, action) => sent.push(action.type);
  const c = new Coordinator({ store: new JsonStore(path.join(root, "data.json")), agent: new DeviceAgent({ provider }) });
  try {
    await c.refresh();
    const script = c.saveScript({ name: "deadline", steps: [{ type: "wait", ms: 30 }, { type: "tap", x: 1, y: 2 }] });
    const { id } = await c.runScript({ scriptId: script.id, deviceIds: [c.devices()[0].id], maxRuntimeMs: 10 });
    const job = c.store.data.jobs.find((item) => item.id === id);
    for (let i = 0; i < 100 && job.state === "running"; i++)
      await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(job.targets[0].state, "failed");
    assert.equal(job.targets[0].steps[0].state, "failed");
    assert.deepEqual(sent, []);
  } finally { c.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
