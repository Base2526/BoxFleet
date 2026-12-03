const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  https = require("node:https");
const { execFileSync } = require("node:child_process");
const { once } = require("node:events");
const { Coordinator, DeviceAgent } = require("../backend/core.cjs");
const { JsonStore } = require("../backend/store.cjs");
const { SimProvider } = require("../backend/providers.cjs");
const { startOperator } = require("../backend/operator.cjs");
test("HTTPS operator API refuses viewer input, expires tokens and enforces reservations", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "box-tls-")),
    key = path.join(dir, "key"),
    cert = path.join(dir, "cert");
  const diagnosticEvents = [];
  const c = new Coordinator({
    store: new JsonStore(path.join(dir, "store")),
    agent: new DeviceAgent({ provider: new SimProvider(1) }),
    diagnosticLog: { record: (code, data) => diagnosticEvents.push({ code, data }) },
  });
  let server;
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-nodes",
        "-newkey",
        "rsa:2048",
        "-keyout",
        key,
        "-out",
        cert,
        "-subj",
        "/CN=localhost",
        "-days",
        "1",
      ],
      { stdio: "ignore" },
    );
    const accounts = ["viewer", "operator", "admin", "expired"].map(
      (id, i) => ({
        id,
        role: id === "expired" ? "operator" : id,
        expires: new Date(Date.now() + (i === 3 ? -1000 : 60000)).toISOString(),
        token: id.padEnd(36, "_"),
      }),
    );
    const file = path.join(dir, "cfg");
    fs.writeFileSync(file, JSON.stringify({ accounts, cert, key, port: 0 }));
    server = startOperator(c, file);
    await once(server, "listening");
    await c.refresh();
    const deviceId = c.devices()[0].id;
    async function request(id, route, body) {
      return new Promise((resolve, reject) => {
        const req = https.request(
          {
            hostname: "127.0.0.1",
            servername: "localhost",
            ca: fs.readFileSync(cert),
            port: server.address().port,
            path: route,
            method: "POST",
            headers: {
              authorization:
                "Bearer " + accounts.find((a) => a.id === id).token,
            },
          },
          (res) => {
            res.resume();
            resolve(res.statusCode);
          },
        );
        req.on("error", reject);
        req.end(JSON.stringify(body));
      });
    }
    const input = { deviceIds: [deviceId], action: { type: "home" } };
    assert.equal(await request("viewer", "/v1/batch", input), 403);
    assert.equal(await request("expired", "/v1/batch", input), 401);
    assert.equal(
      await request("operator", "/v1/reserve", { deviceId, minutes: 1 }),
      200,
    );
    assert.equal(
      await request("admin", "/v1/reserve", { deviceId, minutes: 1 }),
      403,
    );
    await assert.rejects(c.action(deviceId, { type: "home" }), /จอง/);
    assert.equal(await request("operator", "/v1/batch", input), 202);
    while (c.store.data.jobs[0].state === "running")
      await new Promise((r) => setTimeout(r, 10));
    assert.equal(c.store.data.jobs[0].actor, "operator");
    assert.equal(c.store.data.jobs[0].state, "completed");
    assert(diagnosticEvents.some((entry) => entry.code === "OPERATOR_FEATURE" &&
      entry.data.feature === "operator_reserve" && entry.data.outcome === "succeeded"));
    assert(diagnosticEvents.some((entry) => entry.code === "OPERATOR_FEATURE" &&
      entry.data.feature === "operator_batch" && entry.data.outcome === "failed" && entry.data.stage === "validation"));
    assert(diagnosticEvents.some((entry) => entry.code === "OPERATOR_FEATURE" &&
      entry.data.feature === "operator_batch" && entry.data.outcome === "succeeded"));
  } finally {
    server?.close();
    c.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
