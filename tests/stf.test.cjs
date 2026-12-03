const test = require("node:test"),
  assert = require("node:assert/strict");
const { EventEmitter } = require("node:events"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { Coordinator, DeviceAgent } = require("../backend/core.cjs"),
  { JsonStore } = require("../backend/store.cjs"),
  { SimProvider } = require("../backend/providers.cjs");
const { Stf, origin, command } = require("../backend/stf.cjs");
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "stf-contract-"));
  const row = {
    serial: "TEST-1",
    platform: "Android",
    channel: "worker-a",
    provider: { name: "lab-a" },
    status: 3,
    present: true,
    ready: true,
    owner: null,
    display: { width: 400, height: 800, rotation: 0 },
  };
  const state = {
    row,
    calls: [],
    fail: false,
    generation: 0,
    actions: 0,
    drop: false,
  };
  const email = "box@example.test";
  const fetchImpl = async (url, options) => {
    assert.equal(options.headers.authorization, "Bearer ephemeral-token");
    const u = new URL(url),
      p = u.pathname.slice(7),
      m = options.method;
    state.calls.push([m, p]);
    if (state.fail) throw Error("offline");
    function response(data, status = 200) {
      return new Response(JSON.stringify(data), { status });
    }
    if (p === "/user") return response({ success: true, user: { email } });
    if (p === "/devices") return response({ success: true, devices: [row] });
    if (p === "/devices/TEST-1")
      return response({ success: true, device: row });
    if (p === "/user/devices" && m === "POST") {
      if (row.owner) return response({}, 403);
      row.owner = {
        email,
        name: "Lab user",
        reservationId: "grant-" + ++state.generation,
      };
      return response({
        success: true,
        owner: row.owner,
        deviceChannel: row.channel,
      });
    }
    if (p === "/user/devices/TEST-1" && m === "DELETE") {
      if (
        u.searchParams.get("reservationId") !== row.owner?.reservationId ||
        u.searchParams.get("deviceChannel") !== row.channel
      )
        return response({}, 409);
      row.owner = null;
      return response({ success: true });
    }
    if (p === "/user/devices/TEST-1" && m === "GET")
      return row.owner?.email === email
        ? response({ success: true, device: row })
        : response({}, 403);
    throw Error("unexpected mock request");
  };
  const make = () =>
    new Coordinator({
      store: new JsonStore(path.join(root, "store")),
      agent: new DeviceAgent({ provider: new SimProvider(0) }),
      fetchImpl,
    });
  const c = make();
  t.after(() => {
    c.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  async function add() {
    const host = await c.addHost({
      kind: "stf",
      name: "lab",
      url: "http://127.0.0.1:17101",
      token: "ephemeral-token",
    });
    const stf = c.stf.get(host.id),
      socket = new EventEmitter();
    socket.connected = true;
    socket.disconnect = () => {
      socket.connected = false;
    };
    stf.socket = socket;
    socket.on("shell.command", (ch, tx, body) => {
      assert.equal(ch, row.channel);
      if (body.command === "pm list instrumentation") {
        socket.emit("tx.done", tx, {
          seq: 0,
          source: row.serial,
          success: true,
        });
        return;
      }
      state.actions++;
      if (state.drop) {
        socket.emit("disconnect");
        return;
      }
      // Two STF processors can deliver the terminal packet before stdout.
      socket.emit("tx.done", tx, {
        seq: 1,
        source: row.serial,
        success: true,
      });
      socket.emit("tx.progress", tx, {
        seq: 0,
        source: row.serial,
        data: body.command.split("echo ").at(-1),
      });
    });
    return { host, stf, id: c.devices()[0].id };
  }
  return { state, row, c, make, add };
}
test("STF origin, TLS and retired token fail closed", async () => {
  for (const v of [
    "http://remote.test",
    "https://a:b@x",
    "https://x/api/v1",
    "wrong",
  ])
    assert.throws(() => origin(v));
  const client = new Stf(
    { url: "https://example.test" },
    "token",
    async () => new Response("", { status: 401 }),
  );
  await assert.rejects(client.test(), /token/);
});
test("manual STF lease, unordered receipts and unknown result without replay", async (t) => {
  const { c, add, state } = fixture(t);
  const { id } = await add();
  assert.equal(
    c.preview({ deviceIds: [id], action: { type: "home" } })[0].steps[0]
      .supported,
    false,
  );
  await assert.rejects(c.action(id, { type: "home" }));
  assert.equal(state.actions, 0);
  await c.reserve(id, 5);
  await c.action(id, { type: "home" });
  state.drop = true;
  await assert.rejects(c.action(id, { type: "home" }), { unknown: true });
  assert.equal(state.actions, 2);
  assert.equal(c.snapshot().audit[0].state, "unknown");
});
test("STF queued command is fenced when the same account reacquires", async (t) => {
  const { c, add, row, state } = fixture(t);
  const { id, stf } = await add();
  await c.reserve(id, 5);
  let unlock, entered;
  const entry = new Promise((r) => (entered = r));
  const hold = c.access.run(
    id,
    "test",
    c.store.data.settings,
    () =>
      new Promise((r) => {
        unlock = r;
        entered();
      }),
  );
  await entry;
  const pending = c.action(id, { type: "home" });
  row.owner.reservationId = "other-reservation";
  unlock();
  await hold;
  await assert.rejects(pending, /สิทธิ์/);
  assert.equal(state.actions, 0);
  await assert.rejects(stf.release(c.devices()[0], "desktop"), /จอง/);
  assert.equal(row.owner.reservationId, "other-reservation");
});
test("offline STF and changed runtime keep the old target fenced", async (t) => {
  const { c, add, state, row } = fixture(t);
  const { id, stf } = await add();
  await c.reserve(id, 5);
  state.fail = true;
  await c.pollHosts();
  assert.equal(c.devices()[0].state, "offline");
  assert.equal(stf.grants.size, 0);
  state.fail = false;
  row.channel = "new-worker";
  row.owner = null;
  await c.pollHosts();
  await assert.rejects(
    c.action(id, { type: "home" }, { connectionId: "worker-a" }),
  );
  assert.equal(state.actions, 0);
});
test("a returning provider reusing its upstream channel receives a new connection generation", async (t) => {
  const { c, add, row, state } = fixture(t);
  const { id } = await add();
  const oldConnection = c.devices()[0].connectionId;
  row.present = false;
  await c.pollHosts();
  row.present = true;
  await c.pollHosts();
  const current = c.devices()[0];
  assert.equal(current.id, id);
  assert.notEqual(current.connectionId, oldConnection);
  await c.reserve(id, 5);
  await assert.rejects(
    c.action(id, { type: "home" }, { connectionId: oldConnection }),
  );
  assert.equal(state.actions, 0);
});
test("provider move and ADB duplicate preserve metadata and require explicit primary route", async (t) => {
  const { c, add, row } = fixture(t);
  const { id } = await add();
  c.setDevice({ id, name: "Original" });
  c.agent.devices = [
    {
      serial: row.serial,
      hostId: "local",
      state: "device",
      connectionId: "local-1",
      platform: "Android",
    },
  ];
  c.persistDevices();
  for (const d of c.devices()) assert(d.identityPending);
  c.selectRoute(id);
  assert.equal(c.resolveDevice(id).name, "Original");
  assert.throws(() =>
    c.resolveDevice(c.devices().find((d) => d.hostId === "local").id),
  );
  row.provider.name = "lab-b";
  row.channel = "worker-b";
  await c.pollHosts();
  const moved = c.devices().find((d) => d.providerName === "lab-b");
  assert.notEqual(moved.id, id);
  assert(moved.identityPending);
  assert.equal(c.devices().find((d) => d.id === id).state, "disconnected");
  const copy = c.store.export();
  c.store.import(copy);
  assert.equal(c.devices().find((d) => d.id === id).name, "Original");
  assert(!JSON.stringify(copy).includes("ephemeral-token"));
});
test("identical serials on two separate STF instances remain addressable as independent devices", async (t) => {
  const { c, add } = fixture(t);
  await add();
  await c.addHost({
    kind: "stf",
    name: "separate installation",
    url: "http://127.0.0.1:17103",
    token: "ephemeral-token",
  });
  const both = c.devices();
  assert.equal(both.length, 2);
  assert.equal(both[0].serial, both[1].serial);
  assert.notEqual(both[0].hostId, both[1].hostId);
  assert.notEqual(both[0].id, both[1].id);
  assert(both.every((d) => d.identityPending));
  for (const d of both) c.selectRoute(d.id, true);
  for (const d of both) assert.equal(c.resolveDevice(d.id).hostId, d.hostId);
});
test("restart clears only the matching outstanding STF reservation on reauthentication", async (t) => {
  const { c, add, make, row } = fixture(t);
  const { id, host } = await add();
  await c.reserve(id, 5);
  assert(!c.store.export().stfCleanup);
  const next = make();
  t.after(() => next.close());
  await next.reauthHost({ hostId: host.id, token: "ephemeral-token" });
  assert.equal(row.owner, null);
  assert.equal(next.devices()[0].id, id);
  await assert.rejects(next.action(id, { type: "home" }));
});
test("rotated STF coordinates use the device display, reject malformed commands", () => {
  const d = { width: 400, height: 800, rotation: 90 };
  assert.equal(
    command({ type: "tap", normalized: true, x: 1, y: 1 }, d),
    "input tap 799 399",
  );
  assert.throws(() => command({ type: "launch", package: "app;cmd" }, d));
  assert.throws(() =>
    command({ type: "tap", normalized: true, x: NaN, y: 0 }, d),
  );
});

test("STF width is negotiated on screen WS; parallel opens stop at four per provider and release their slots", async (t) => {
  const { c, add, row } = fixture(t),
    { id, stf } = await add();
  await c.reserve(id, 1);
  const { WebSocketServer } = require("ws"),
    { once } = require("node:events");
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const controls = [];
  server.on("connection", (ws) =>
    ws.on("message", (data) => controls.push(data.toString())),
  );
  row.display.url = "ws://127.0.0.1:" + server.address().port;
  try {
    const runs = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        c.media({
          op: "open",
          deviceId: id,
          profile: { width: 360, fps: 20, mbps: 8 },
        }),
      ),
    );
    assert.equal(runs.filter((r) => r.status === "fulfilled").length, 4);
    assert.equal(runs.filter((r) => r.status === "rejected").length, 1);
    for (let i = 0; i < 100 && controls.length < 8; i++)
      await new Promise((r) => setTimeout(r, 10));
    assert.equal(controls.filter((x) => x === "size 360x720").length, 4);
    assert.equal(controls.filter((x) => x === "on").length, 4);
    assert.equal(controls.length, 8);
    for (const r of runs.filter((r) => r.status === "fulfilled"))
      await c.media({ op: "stop", handle: r.value.handle });
    assert.equal(stf.streams.size, 0);
  } finally {
    for (const ws of server.clients) ws.terminate();
    await new Promise((r) => server.close(r));
  }
});
test("STF configured timeout reaches the input worker; a queue deadline expires before dispatch", async (t) => {
  const { c, add } = fixture(t),
    { id, stf } = await add();
  await c.reserve(id, 1);
  let timeout;
  stf.socket.on("shell.command", (_ch, _tx, msg) => (timeout = msg.timeout));
  await c.action(id, { type: "home", timeoutMs: 1234 });
  assert.equal(timeout, 1234);
  const { Access } = require("../backend/access.cjs"),
    access = new Access();
  let release;
  const held = access.run(
    "A",
    "host",
    { maxConcurrent: 1 },
    () => new Promise((r) => (release = r)),
  );
  let dispatched = 0;
  try {
    await assert.rejects(
      access.run("B", "host", { maxConcurrent: 1 }, () => dispatched++, {
        deadline: Date.now() + 25,
      }),
      /ยังไม่ได้ส่ง/,
    );
    assert.equal(dispatched, 0);
  } finally {
    release();
    await held;
  }
});
