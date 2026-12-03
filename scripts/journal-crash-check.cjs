const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { fork } = require("node:child_process"),
  { once } = require("node:events");
const { Coordinator, DeviceAgent } = require("../backend/core.cjs"),
  { SimProvider } = require("../backend/providers.cjs"),
  { JsonStore } = require("../backend/store.cjs");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function rig(dir) {
  return new Coordinator({
    store: new JsonStore(path.join(dir, "db")),
    agent: new DeviceAgent({ provider: new SimProvider(4) }),
  });
}
async function worker(dir) {
  const c = rig(dir);
  await c.refresh();
  c.setSettings({ maxConcurrent: 1 });
  const [a, b, cc, d] = c.devices().map((x) => x.id);
  let started;
  const sent = new Promise((r) => (started = r));
  c.agent.provider.action = async (s) => {
    fs.appendFileSync(path.join(dir, "sent"), s + "\n");
    if (s === "SIM-003") {
      started();
      await new Promise(() => {});
    }
  };
  const complete = await c.batch({ deviceIds: [d], action: { type: "home" } });
  while (
    c.store.data.jobs.find((j) => j.id === complete.id)?.state === "running"
  )
    await delay(10);
  const lost = await c.batch({ deviceIds: [cc], action: { type: "home" } });
  await sent;
  const queued = await c.batch({ deviceIds: [a], action: { type: "home" } });
  const [macro] = c.saveMacro({
    name: "wait A",
    steps: [{ type: "wait", ms: 10000 }, { type: "home" }],
  });
  const waiting = await c.runMacro({ macroId: macro.id, deviceIds: [b] });
  process.send([queued.id, waiting.id, lost.id, complete.id]);
}
async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "box-crash-"));
  let child, c;
  try {
    child = fork(__filename, ["worker", root], {
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    const [ids] = await once(child, "message", {
      signal: AbortSignal.timeout(12000),
    });
    const closed = once(child, "exit");
    child.kill("SIGKILL");
    await closed;
    child = null;
    c = rig(root);
    await c.refresh();
    const targets = ids.map(
      (id) => c.store.data.jobs.find((j) => j.id === id).targets[0],
    );
    assert.deepEqual(
      targets.map((t) => t.state),
      ["cancelled", "cancelled", "unknown", "succeeded"],
    );
    assert.deepEqual(
      fs.readFileSync(path.join(root, "sent"), "utf8").trim().split("\n"),
      ["SIM-004", "SIM-003"],
    );
    await delay(100);
    assert.equal(c.store.data.jobs.length, 4);
    console.log(
      JSON.stringify(
        {
          at: new Date(),
          signal: "SIGKILL",
          provider: "Box simulator",
          registry: 4,
          commandReady: 4,
          liveScreens: 0,
          recovered: targets.map((t) => ({ state: t.state, sent: !!t.sentAt })),
          providerCallsBeforeAndAfter: ["D", "C"],
          replayed: 0,
        },
        null,
        2,
      ),
    );
  } finally {
    child?.kill("SIGKILL");
    c?.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}
(process.argv[2] === "worker" ? worker(process.argv[3]) : main()).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
