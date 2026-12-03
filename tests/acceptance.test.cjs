const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { JsonStore } = require("../backend/store.cjs");
const { DeviceAgent, Coordinator } = require("../backend/core.cjs");
const { SimProvider } = require("../backend/providers.cjs");
const { pack, unpack } = require("../backend/transfer.cjs");
const { Access } = require("../backend/access.cjs");
const { AppleProvider } = require("../backend/apple.cjs");
const { findTarget, expand } = require("../backend/targets.cjs");
const { wireless } = require("../backend/wireless.cjs");
const { Writable } = require("node:stream");
test("transport replacement cancels queued input for A, B still works", async () => {
  let release;
  const gate = new Promise((r) => (release = r)),
    sent = [];
  const provider = new SimProvider(2);
  provider.action = async (serial) => {
    sent.push(serial);
    if (serial === "SIM-001") await gate;
  };
  const agent = new DeviceAgent({ provider });
  await agent.refresh();
  const first = agent.action("SIM-001", { type: "home" }),
    second = agent.action("SIM-001", { type: "home" });
  await agent.action("SIM-002", { type: "home" });
  agent.devices[0].transportId = "new";
  release();
  await first;
  await assert.rejects(second, /เปลี่ยน/);
  assert.deepEqual(sent, ["SIM-001", "SIM-002"]);
  agent.close();
});
test("wireless uses pairing port and sends code only through stdin", async () => {
  let args,
    stdin = "";
  function fake(_file, argv, _opts, done) {
    args = argv;
    setImmediate(() => done(null, "Successfully paired"));
    return {
      stdin: new Writable({
        write(chunk, _encoding, cb) {
          stdin += chunk;
          cb();
        },
      }),
    };
  }
  await wireless(
    { mode: "pair", address: "127.0.0.1", port: 40001, code: "654321" },
    fake,
  );
  assert.deepEqual(args, ["pair", "127.0.0.1:40001"]);
  assert.equal(stdin, "654321\n");
});
test("real-device Appium actions require matching session and supported capability", async () => {
  const p = new AppleProvider();
  p.rows.set("ios:qa", {
    serial: "ios:qa",
    state: "device",
    capabilities: ["detail"],
  });
  await assert.rejects(p.action("ios:qa", { type: "home" }), /ไม่พร้อม/);
});
test("provider locates unique UI element and rejects ambiguous selectors", () => {
  const node = '<node text="OK" bounds="[0,0][200,100]"/>';
  const selector = { by: "text", value: "OK" };
  assert.deepEqual(
    findTarget("<hierarchy>" + node + "</hierarchy>", selector),
    { x: 100, y: 50 },
  );
  assert.throws(
    () => findTarget("<hierarchy>" + node + node + "</hierarchy>", selector),
    /2 รายการ/,
  );
});
test("preview expands actual branch and device variables without issuing input", () => {
  assert.deepEqual(
    expand(
      [
        {
          type: "if",
          field: "platform",
          equals: "Android",
          then: [{ type: "text", text: "id={{serial}}" }],
          else: [],
        },
      ],
      { serial: "A", platform: "Android" },
    ),
    [{ type: "text", text: "id=A" }],
  );
});
test("invalid import or ENOSPC preserves previous file and memory", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-"));
  try {
    const store = new JsonStore(path.join(dir, "data"));
    store.save();
    const before = fs.readFileSync(store.file, "utf8");
    assert.throws(() => store.import({ ...store.export(), groups: [{}] }));
    const data = store.data;
    store.save = () => {
      throw Error("ENOSPC");
    };
    assert.throws(() => store.import(data), /ENOSPC/);
    assert.equal(store.data, data);
    assert.equal(fs.readFileSync(store.file, "utf8"), before);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test("remote file bytes checked before use and temporary copy removed", async () => {
  const asset = await pack(__filename);
  let used;
  await unpack(asset, async (file) => {
    used = file;
    assert.deepEqual(fs.readFileSync(file), fs.readFileSync(__filename));
  });
  assert.equal(fs.existsSync(used), false);
  await assert.rejects(
    unpack({ ...asset, sha256: "bad" }, () => assert.fail()),
    /ไม่ครบ/,
  );
});
test("backend leases and permissions apply to actions from independent actors", async () => {
  const access = new Access(),
    run = (id, role, fn) =>
      access.context.run({ id, role, expires: Date.now() + 10000 }, fn);
  run("a", "operator", () => access.reserve("device", 1));
  assert.throws(
    () => run("b", "operator", () => access.reserve("device", 1)),
    /จอง/,
  );
  await assert.rejects(
    run("viewer", "viewer", () =>
      access.run("device", "host", { maxConcurrent: 1 }, () => assert.fail()),
    ),
    /สิทธิ์/,
  );
});
test("remote lost response classified unknown and excluded from retry failed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unknown-"));
  const c = new Coordinator({
    store: new JsonStore(path.join(dir, "store")),
    agent: new DeviceAgent({ provider: new SimProvider(0) }),
    fetchImpl: async () => {
      throw Error("connection lost");
    },
  });
  try {
    c.store.data.hosts.push({ id: "h", name: "qa", url: "https://localhost" });
    c.remoteTokens.set("h", "token");
    c.remoteDevices.set("h", [{ hostId: "h", serial: "qa", state: "device" }]);
    const { id } = await c.batch({
      deviceIds: [c.devices()[0].id],
      action: { type: "home" },
    });
    while (c.store.data.jobs[0].state === "running")
      await new Promise((r) => setTimeout(r, 5));
    assert.equal(c.store.data.jobs[0].targets[0].state, "unknown");
    await assert.rejects(c.retryFailed(id));
  } finally {
    c.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("diagnostics drops file content, token, pairing code, clipboard and command payload", () => {
  const secret = "SENSITIVE_TEST_VALUE";
  const snapshot = {
    hosts: [{ id: "H", error: secret, token: secret }],
    devices: [{ id: "D", clipboard: secret, note: secret }],
    jobs: [
      {
        action: { type: "text", text: secret },
        values: { D: secret },
        targets: [{ deviceId: "D", correlationId: "C", error: secret }],
      },
    ],
    audit: [{ type: "text", correlationId: "C", text: secret }],
    events: [{ pairingCode: secret }],
    metrics: { cpuPercent: 0 },
  };
  const out = require("../backend/diagnostics.cjs").diagnostics(snapshot);
  assert(!JSON.stringify(out).includes(secret));
  assert.equal(
    out.jobs[0].targets[0].correlationId,
    out.audit[0].correlationId,
  );
});

test("Appium session sends input only to the bound UDID, uses screen points and active element", async () => {
  const http = require("node:http"),
    { once } = require("node:events");
  const calls = [],
    p = new AppleProvider(),
    png = Buffer.alloc(24);
  png.writeUInt32BE(750, 16);
  png.writeUInt32BE(1334, 20);
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push({
      route: req.url,
      method: req.method,
      body: body ? JSON.parse(body) : null,
    });
    const value = req.url === "/session/fixture-A"
      ? { udid: "A" }
      : req.url.endsWith("/rect")
      ? { width: 375, height: 667 }
      : req.url.endsWith("/screenshot")
        ? png.toString("base64")
        : req.url.endsWith("/active")
          ? { "element-6066-11e4-a52e-4f735466cecf": "field" }
          : {};
    res.end(JSON.stringify({ value }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    p.sessions.A =
      "http://127.0.0.1:" + server.address().port + "/session/fixture-A";
    p.rows.set("ios:A", {
      state: "device",
      udid: "A",
      platform: "iOS",
      capabilities: ["tap", "text"],
    });
    await p.action("ios:A", { type: "tap", x: 200, y: 400 });
    assert.deepEqual(calls.at(-1).body.args, [{ x: 100, y: 200 }]);
    await p.action("ios:A", { type: "text", text: "ทดสอบ 😊" });
    assert.deepEqual(calls.at(-1).body, { text: "ทดสอบ 😊" });
    assert(calls.every((c) => c.route === "/session/fixture-A" || c.route.startsWith("/session/fixture-A/")));
    await assert.rejects(p.action("ios:B", { type: "tap", x: 0, y: 0 }));
  } finally {
    server.close();
  }
});

test("synthetic screens stay inside the simulator, enforce per-host limit and release slots", async () => {
  const agent = new DeviceAgent({ provider: new SimProvider(5) });
  try {
    await agent.refresh();
    const sessions = agent.devices
      .slice(0, 4)
      .map((d) => agent.media.open(d.serial, { fps: 5 }));
    await new Promise((r) => setImmediate(r));
    assert.match(agent.media.read(sessions[0].id, 0).image, /^data:image\/svg/);
    assert.throws(() => agent.media.open("SIM-005"), /4 จอ/);
    agent.media.stop(sessions[0].id);
    assert.throws(() => agent.media.read(sessions[0].id, 0));
    agent.media.open("SIM-005");
    assert.equal(agent.media.sessions.size, 4);
  } finally {
    agent.close();
  }
});
