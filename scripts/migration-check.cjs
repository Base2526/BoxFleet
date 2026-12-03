// Pass the source roots extracted from each preserved release (backend and package.json).
const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { JsonStore } = require("../backend/store.cjs"),
  { Coordinator, DeviceAgent } = require("../backend/core.cjs"),
  { SimProvider } = require("../backend/providers.cjs");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function verify(source) {
  const version = require(path.resolve(source, "package.json")).version;
  const load = (name) =>
    require(path.resolve(source, "backend", name + ".cjs"));
  const { Coordinator: Legacy, DeviceAgent: OldAgent } = load("core");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "box-migration-")),
    file = path.join(root, "state.json");
  let old, current;
  try {
    old = new Legacy({
      store: new (load("store").JsonStore)(file),
      agent: new OldAgent({ provider: new (load("providers").SimProvider)(1) }),
    });
    await old.refresh();
    const id = old.devices()[0].id,
      [group] = old.setGroup({ name: "ทดสอบ" });
    old.setDevice({
      id,
      groupId: group.id,
      name: "ช่องเอ",
      tags: ["QA"],
      location: "1-A",
      note: "เดิม",
    });
    old.setSettings({ theme: "light", layout: [id] });
    const { id: job } = await old.batch({
      deviceIds: [id],
      action: { type: "home" },
    });
    let state;
    for (let i = 0; i < 150; i++) {
      state = old.store.data.jobs.find((j) => j.id === job)?.state;
      if (state === "completed") break;
      await delay(10);
    }
    assert.equal(state, "completed");
    const original = fs.readFileSync(file),
      backup = old.store.export(),
      layoutSupported = !!backup.settings.layout;
    old.close();
    old = null;
    const store = new JsonStore(file);
    current = new Coordinator({
      store,
      agent: new DeviceAgent({ provider: new SimProvider(1) }),
    });
    await current.refresh();
    const check = () => {
      const d = current.devices().find((d) => d.id === id);
      assert.equal(d.name, "ช่องเอ");
      assert.equal(d.groupId, group.id);
      assert.deepEqual(d.tags, ["QA"]);
      assert.equal(d.location, "1-A");
      assert.equal(d.note, "เดิม");
      assert.equal(store.data.groups[0].name, "ทดสอบ");
      assert.equal(
        store.data.jobs.find((j) => j.id === job).state,
        "completed",
      );
      assert.equal(store.data.settings.theme, "light");
      if (layoutSupported) assert.deepEqual(store.data.settings.layout, [id]);
    };
    check();
    const before = fs.readFileSync(file);
    store.import(backup);
    check();
    assert.deepEqual(fs.readFileSync(file + ".previous"), before);
    const restored = fs.readFileSync(file);
    assert.throws(() => store.import({ ...backup, jobs: "invalid" }));
    assert.deepEqual(fs.readFileSync(file), restored);
    current.close();
    current = null;
    fs.writeFileSync(file, original);
    const prev = new (load("store").JsonStore)(file);
    assert.equal(prev.data.devices[id].name, "ช่องเอ");
    assert.equal(prev.data.jobs[0].id, job);
    return {
      version,
      registry: 1,
      commandReady: 1,
      liveScreens: 0,
      layoutSupported,
      oldProfileSha256: crypto.hash("sha256", original),
      historyAndLabelsRestored: true,
      rollbackBytesVerified: true,
    };
  } finally {
    old?.close();
    current?.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}
(async () => {
  const inputs = process.argv.slice(2);
  assert.equal(inputs.length, 3);
  const results = [];
  for (const item of inputs) results.push(await verify(item));
  console.log(JSON.stringify({ at: new Date(), results }, null, 2));
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
