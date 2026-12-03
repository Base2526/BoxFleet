/* global window */
const { _electron } = require("playwright-core"),
  { once } = require("node:events");
const assert = require("node:assert/strict"),
  http = require("node:http"),
  crypto = require("node:crypto"),
  fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const { DeviceAgent } = require("../backend/core.cjs"),
  { SimProvider } = require("../backend/providers.cjs");
async function main() {
  const agent = new DeviceAgent({ provider: new SimProvider(2) });
  await agent.refresh();
  const calls = [],
    token = crypto.randomUUID();
  let failed = false;
  const server = http.createServer(async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.headers.authorization !== "Bearer " + token)
      return reply(403, { error: "auth" });
    if (req.method === "GET" && req.url === "/v1/devices")
      return reply(200, {
        protocol: 2,
        devices: agent.devices,
        mediaBinding: 1,
        at: new Date(),
      });
    if (req.url === "/v1/action") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const x = JSON.parse(Buffer.concat(chunks));
      calls.push([x.serial, x.action.type]);
      if (!failed && x.serial === "SIM-001" && x.action.type === "home") {
        failed = true;
        return reply(409, { error: "Home rejected by fixture" });
      }
      return reply(200, { result: "ok" });
    }
    return reply(404, { error: "unsupported" });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "box-retry-ui-"));
  let app;
  try {
    app = await _electron.launch({
      executablePath: process.argv[2],
      args: ["--user-data-dir=" + root],
      env: { ...process.env, BOX_PHONE_SIMULATOR: "0" },
    });
    const w = await app.firstWindow();
    await w.evaluate((cfg) => window.boxPhone.addHost(cfg), {
      name: "fixture",
      url: "http://127.0.0.1:" + server.address().port,
      token,
    });
    await w.evaluate(async () => {
      const api = window.boxPhone,
        s = await api.snapshot(),
        [m] = await api.saveMacro({
          name: "retry QA",
          steps: [{ type: "text", text: "QA" }, { type: "home" }],
        });
      await api.runMacro({
        macroId: m.id,
        deviceIds: s.devices.map((d) => d.id),
      });
    });
    await w.locator("nav button").filter({ hasText: "งานและผลลัพธ์" }).click();
    const button = w.getByRole("button", { name: "ทำต่อจากขั้นที่พลาด" });
    await button.waitFor();
    const dialogPromise = w.waitForEvent("dialog");
    const click = button.click();
    const dialog = await dialogPromise;
    assert.match(dialog.message(), /ขั้น 2/);
    await dialog.accept();
    await click;
    await w.waitForFunction(async () => {
      const s = await window.boxPhone.snapshot();
      return s.jobs.length === 2 && s.jobs.every((j) => j.state !== "running");
    });
    const jobs = await w.evaluate(
      async () => (await window.boxPhone.snapshot()).jobs,
    );
    assert.deepEqual(
      calls.filter(([s]) => s === "SIM-001").map(([, a]) => a),
      ["text", "home", "home"],
    );
    assert.deepEqual(
      calls.filter(([s]) => s === "SIM-002").map(([, a]) => a),
      ["text", "home"],
    );
    assert.equal(await button.count(), 0);
    const r = {
      at: new Date(),
      packaged: true,
      provider: "HTTP fixture using two Box simulator identities",
      registry: 2,
      commandReady: 2,
      liveScreens: 0,
      confirmedStep: 2,
      calls,
      jobs: jobs.map((j) => ({
        state: j.state,
        targets: j.targets.map((t) => ({
          id: t.deviceId,
          state: t.state,
          steps: t.steps.map((s) => ({
            type: s.command.type,
            state: s.state,
            attempts: s.attempts.length,
          })),
        })),
      })),
    };
    console.log(JSON.stringify(r, null, 2));
  } finally {
    await app?.close();
    agent.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await fs.rm(root, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
