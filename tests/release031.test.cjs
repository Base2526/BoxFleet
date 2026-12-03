const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  fsp = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const crypto = require("node:crypto");
const { Coordinator, DeviceAgent } = require("../backend/core.cjs");
const {
  JsonStore,
  defaults,
  recoverRegistryAndJobs,
} = require("../backend/store.cjs");
const { SimProvider } = require("../backend/providers.cjs");
const { captureFailure } = require("../backend/evidence.cjs");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function rig(t, n = 2) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "box-031-unit-"));
  const p = new SimProvider(n);
  const c = new Coordinator({
    agent: new DeviceAgent({ provider: p }),
    store: new JsonStore(path.join(dir, "db")),
  });
  t.after(() => {
    c.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await c.refresh();
  return { c, p, dir, ids: c.devices().map((d) => d.id) };
}
async function done(c, job) {
  for (let i = 0; i < 500; i++) {
    const j = c.store.data.jobs.find((j) => j.id === job.id);
    if (j.state !== "running") return j;
    await sleep(10);
  }
  throw Error("job timeout");
}
const actor = (id, role = "operator") => ({
  id,
  role,
  expires: Date.now() + 60000,
});
test("journal restart distinguishes queued A, waiting B, sent C and acknowledged D; legacy remains unknown", () => {
  const d = defaults();
  const row = (status, cmd) => ({
    state: status,
    command: { type: cmd },
    attempts: [{ state: status === "running" ? "queued" : status }],
  });
  d.jobs = [
    {
      state: "running",
      journalVersion: 1,
      targets: [
        { state: "queued" },
        {
          state: "running",
          steps: [row("running", "wait"), row("queued", "home")],
        },
        {
          state: "running",
          steps: [
            {
              state: "running",
              command: { type: "text" },
              attempts: [{ state: "sending" }],
            },
          ],
        },
        { state: "running", dispatchState: "succeeded" },
        { state: "succeeded" },
      ],
    },
    { state: "running", targets: [{ state: "queued" }] },
  ];
  recoverRegistryAndJobs(d);
  assert.deepEqual(
    d.jobs[0].targets.map((t) => t.state),
    ["cancelled", "cancelled", "unknown", "succeeded", "succeeded"],
  );
  assert.equal(d.jobs[1].targets[0].state, "unknown");
  const after = JSON.stringify(d);
  recoverRegistryAndJobs(d);
  assert.equal(JSON.stringify(d), after);
});
test("unknown Macro retry needs the exact target and step; concurrent clicks dispatch once, successful B stays untouched", async (t) => {
  const { c, p, ids } = await rig(t);
  const calls = [];
  let dropped = false;
  p.action = async (s, a) => {
    calls.push([s, a.type]);
    if (s === "SIM-001" && a.type === "home" && !dropped) {
      dropped = true;
      throw Object.assign(Error("reply lost"), { unknown: true });
    }
  };
  const [m] = c.saveMacro({
    name: "pair",
    steps: [{ type: "text", text: "sample" }, { type: "home" }],
  });
  const j = await done(c, await c.runMacro({ macroId: m.id, deviceIds: ids }));
  const a = j.targets.find((t) => t.state === "unknown");
  assert(a);
  assert.equal(a.step, 2);
  assert.equal(
    j.targets.find((t) => t.deviceId !== a.deviceId).state,
    "succeeded",
  );
  await assert.rejects(
    c.retryFailed({
      id: j.id,
      ids: [a.deviceId],
      confirmUnknown: true,
      step: 1,
    }),
  );
  const opts = { id: j.id, ids: [a.deviceId], confirmUnknown: true, step: 2 };
  const results = await Promise.allSettled([
    c.retryFailed(opts),
    c.retryFailed(opts),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const child = await done(
    c,
    results.find((r) => r.status === "fulfilled").value,
  );
  assert.equal(child.targets.length, 1);
  assert.equal(child.retryOf, j.id);
  assert.deepEqual(
    child.targets[0].steps.map((s) => s.attempts.length),
    [1, 2],
  );
  assert.deepEqual(
    calls.filter(([s]) => s === "SIM-001").map(([, a]) => a),
    ["text", "home", "home"],
  );
  assert.equal(calls.filter(([s]) => s === "SIM-002").length, 2);
});
test("preview uses one registry snapshot per 200 targets and matches operator/lease/per-device values", async (t) => {
  const { c, ids } = await rig(t, 200);
  let scans = 0;
  const devices = c.devices.bind(c);
  c.devices = () => {
    scans++;
    return devices();
  };
  const own = actor("owner");
  await c.access.context.run(own, async () => {
    await c.reserve(ids[0], 2);
    scans = 0;
    const rows = c.preview({
      deviceIds: ids,
      action: { type: "text", text: "default" },
      values: { [ids[0]]: "เฉพาะ" },
    });
    assert.equal(scans, 1);
    assert.equal(rows.length, 200);
    assert.equal(rows[0].boxOwner, own.id);
    assert.equal(rows[0].steps[0].text, "เฉพาะ");
    assert.equal(rows[1].steps[0].text, "default");
    assert.equal(
      c.preview({ deviceIds: [ids[0]], action: { type: "install" } })[0]
        .steps[0].supported,
      false,
    );
  });
  for (const who of [actor("other"), actor("viewer", "viewer")])
    await c.access.context.run(who, async () => {
      assert.equal(
        c.preview({ deviceIds: [ids[0]], action: { type: "home" } })[0].steps[0]
          .supported,
        false,
      );
      await assert.rejects(c.action(ids[0], { type: "home" }));
    });
});
for (const mode of ["release", "logout"])
  test(
    mode + " fences queued A while B and confirmed A retain their results",
    async (t) => {
      const { c, p, ids } = await rig(t);
      const [a, b] = ids,
        owner = actor("a"),
        other = actor("b");
      let unlock, entered;
      const blocked = new Promise((r) => (unlock = r)),
        started = new Promise((r) => (entered = r));
      const calls = [];
      p.action = async (s) => {
        calls.push(s);
        if (s === "SIM-001") {
          entered();
          await blocked;
        }
      };
      await c.access.context.run(owner, async () => {
        await c.reserve(a, 1);
        const first = c.action(a, { type: "home" });
        await started;
        const second = c.action(a, { type: "back" });
        const denied = assert.rejects(second);
        try {
          if (mode === "release") await c.reserve(a, 0);
          else {
            owner.revoked = true;
            await c.endActor(owner.id);
          }
          await c.access.context.run(other, () =>
            c.action(b, { type: "home" }),
          );
        } finally {
          unlock();
        }
        await first;
        await denied;
      });
      assert.deepEqual(calls, ["SIM-001", "SIM-002"]);
    },
  );
test("same filename changes between A and B: original bytes at A, B and retry reject changed bytes", async (t) => {
  const { c, p, dir, ids } = await rig(t);
  const file = path.join(dir, "qa.bin");
  fs.writeFileSync(file, "first");
  const received = [];
  p.action = async (s, a) => {
    received.push([s, fs.readFileSync(a.file, "utf8")]);
    fs.writeFileSync(file, "different");
  };
  const j = await done(
    c,
    await c.batch({
      deviceIds: ids,
      concurrency: 1,
      action: { type: "push", file },
    }),
  );
  assert.deepEqual(received, [["SIM-001", "first"]]);
  assert.deepEqual(
    j.targets.map((r) => r.state),
    ["succeeded", "failed"],
  );
  assert(!j.targets[1].sentAt);
  assert.equal(j.targets[0].asset.sha256, j.targets[1].asset.sha256);
  await assert.rejects(c.retryFailed(j.id));
  fs.writeFileSync(file, "first");
  const child = await done(c, await c.retryFailed(j.id));
  assert.equal(child.targets[0].state, "succeeded");
  assert.deepEqual(received[1], ["SIM-002", "first"]);
});
test("Agent media fails closed after transport replacement at open and at read", async (t) => {
  const { c } = await rig(t);
  const d = c.agent.devices[0],
    media = c.agent.media,
    old = d.connectionId;
  d.connectionId = "replacement";
  assert.throws(() => media.open(d.serial, {}, old, d.transportId));
  assert.equal(media.sessions.size, 0);
  const s = media.open(d.serial, {}, d.connectionId, d.transportId);
  d.transportId = "99";
  assert.throws(() => media.read(s.id, 0));
  assert.equal(media.sessions.size, 0);
});
test("failure evidence decodes JPEG/PNG/SVG, rejects corrupt frames and changed lease, removes incomplete ENOSPC file", async (t) => {
  const { c, ids, dir } = await rig(t);
  const jpeg = require("jpeg-js"),
    { PNG } = require("pngjs");
  const pixels = Buffer.from([128, 64, 32, 255]);
  const png = new PNG({ width: 1, height: 1 });
  png.data = pixels;
  const d = c.resolveDevice(ids[0]);
  Object.assign(c.store.data.settings, {
    captureFailures: true,
    downloadDir: dir,
  });
  const base = {
    deviceId: d.id,
    connectionId: d.connectionId,
    hostId: d.hostId,
    generation: c.access.generation?.(d.id) ?? 0,
  };
  async function capture(type, bytes, fn) {
    c.screenshot = async () => {
      fn?.();
      return "data:image/" + type + ";base64," + bytes.toString("base64");
    };
    const target = { ...base, correlationId: crypto.randomUUID() };
    await captureFailure(c, { id: "failure" }, target);
    return target;
  }
  for (const [type, bytes, ext] of [
    ["jpeg", jpeg.encode({ width: 1, height: 1, data: pixels }).data, "jpeg"],
    ["png", PNG.sync.write(png), "png"],
    [
      "svg+xml",
      Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"),
      "svg",
    ],
  ]) {
    const r = await capture(type, bytes);
    assert.equal(path.extname(r.evidence), "." + ext);
    assert.deepEqual(fs.readFileSync(r.evidence), bytes);
    assert.equal(r.evidenceInfo.sha256, crypto.hash("sha256", bytes));
    assert.equal(r.evidenceInfo.deviceId, d.id);
    assert(Date.parse(r.evidenceInfo.at));
  }
  assert((await capture("jpeg", Buffer.from("broken"))).evidenceError);
  const pngBytes = PNG.sync.write(png);
  const original = fsp.open;
  const fake = t.mock.method(fsp, "open", async (...args) => {
    const f = await original(...args);
    return {
      close: () => f.close(),
      writeFile: async () => {
        await f.write("part");
        throw Object.assign(Error(), { code: "ENOSPC" });
      },
    };
  });
  const before = fs.readdirSync(dir).sort();
  try {
    assert.match((await capture("png", pngBytes)).evidenceError, /พื้นที่เต็ม/);
    assert.deepEqual(fs.readdirSync(dir).sort(), before);
  } finally {
    fake.mock.restore();
  }
  const revoked = await capture("png", pngBytes, () =>
    c.access.invalidate(d.id),
  );
  assert(revoked.evidenceError);
  assert.equal(revoked.evidence, undefined);
});
test("wheel swipes use normalized coordinates after rotation and reject letterbox", () => {
  const { imageCoordinates, wheelSwipe } = require("../src/coordinates.ts");
  for (const [r, x2, y2] of [
    [0, 0.5, 0.25],
    [90, 0.25, 0.5],
    [180, 0.5, 0.75],
    [270, 0.75, 0.5],
  ]) {
    const p = imageCoordinates(
      60,
      60,
      { left: 10, top: 10, width: 100, height: 100 },
      1080,
      1920,
      r,
    );
    const cmd = wheelSwipe(p.x / 1080, p.y / 1920, r, 50);
    assert.deepEqual([cmd.x2, cmd.y2], [x2, y2]);
  }
  assert.equal(
    imageCoordinates(
      2,
      30,
      { left: 0, top: 0, width: 100, height: 100 },
      1080,
      1920,
      0,
    ),
    null,
  );
});

test("old remote Agent cannot serve unbound live media; other supported commands remain available", async (t) => {
  const { c } = await rig(t, 0);
  const host = { id: "remote", name: "QA", url: "http://127.0.0.1:12345" };
  c.store.data.hosts.push(host);
  c.remoteDevices.set(host.id, [
    {
      serial: "remote-test",
      transportId: "3",
      connectionId: "one",
      hostId: host.id,
      state: "device",
    },
  ]);
  c.hostMetrics.set(host.id, { mediaBinding: false });
  const d = c.devices()[0];
  let calls = 0;
  c.requestHost = async () => {
    calls++;
    return { result: "ok" };
  };
  await assert.rejects(c.media({ op: "open", deviceId: d.id }), /BoxFleet Agent.*ยืนยันเครื่อง/);
  assert.equal(calls, 0);
  await c.action(d.id, { type: "home" });
  assert.equal(calls, 1);
});
