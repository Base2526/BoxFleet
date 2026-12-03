const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const net = require("node:net");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { JsonStore } = require("../backend/store.cjs");
const { DeviceAgent, Coordinator } = require("../backend/core.cjs");
const { SimProvider } = require("../backend/providers.cjs");

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test("loopback agent rejects bad token and serves remote devices, actions and images", async () => {
  const port = await freePort();
  const token = "test-token-0123456789abcdef";
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "box-phone-agent-"));
  const child = spawn(
    process.execPath,
    [path.join(__dirname, "..", "backend", "agent-server.cjs")],
    {
      env: {
        ...process.env,
        BOX_PHONE_AGENT_TOKEN: token,
        BOX_PHONE_AGENT_BIND: "127.0.0.1",
        BOX_PHONE_AGENT_PORT: String(port),
        BOX_PHONE_SIMULATOR: "3",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("Agent did not start")),
        5000,
      );
      child.stdout.once("data", () => {
        clearTimeout(timeout);
        resolve();
      });
      child.once("exit", (code) => {
        clearTimeout(timeout);
        reject(new Error(`Agent exited: ${code}`));
      });
    });
    const url = `http://127.0.0.1:${port}`;
    const denied = await fetch(`${url}/v1/devices`, {
      headers: { authorization: "Bearer wrong" },
    });
    assert.equal(denied.status, 401);
    const store = new JsonStore(path.join(directory, "data.json"));
    const coordinator = new Coordinator({
      store,
      agent: new DeviceAgent({ provider: new SimProvider(1) }),
    });
    try {
      await coordinator.addHost({ name: "remote simulator", url, token });
      const remote = coordinator
        .devices()
        .filter((item) => item.hostId !== "local");
      assert.equal(remote.length, 3);
      assert.equal(new Set(remote.map((item) => item.id)).size, 3);
      assert.match(
        await coordinator.screenshot(remote[0].id),
        /^data:image\/svg\+xml;base64,/,
      );
      assert.ok(await coordinator.action(remote[0].id, { type: "home" }));
      assert.equal(
        (await coordinator.detail(remote[0].id)).resolution,
        "1080x2400",
      );
    } finally {
      coordinator.close();
    }
  } finally {
    child.kill("SIGTERM");
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("stopping and restarting an Agent preserves registry and permits local commands during outage", async () => {
  const { once } = require("node:events");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "box-offline-"));
  const c = new Coordinator({
    store: new JsonStore(path.join(dir, "data")),
    agent: new DeviceAgent({ provider: new SimProvider(1) }),
  });
  const port = await freePort(),
    token = "agent-restart-qa-long-token";
  let child;
  async function start() {
    child = spawn(
      process.execPath,
      [path.join(__dirname, "../backend/agent-server.cjs")],
      {
        env: {
          ...process.env,
          BOX_PHONE_AGENT_BIND: "127.0.0.1",
          BOX_PHONE_AGENT_PORT: String(port),
          BOX_PHONE_AGENT_TOKEN: token,
          BOX_PHONE_SIMULATOR: "1",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    await once(child.stdout, "data");
  }
  try {
    await c.refresh();
    await start();
    await c.addHost({ name: "lab", url: "http://127.0.0.1:" + port, token });
    const [local, remote] = c.devices();
    c.setDevice({ id: remote.id, location: "B-3" });
    const exit = once(child, "exit");
    child.kill();
    await exit;
    child = null;
    await c.pollHosts();
    assert.equal(c.devices().find((d) => d.id === remote.id).state, "offline");
    await assert.rejects(c.action(remote.id, { type: "home" }));
    await c.action(local.id, { type: "home" });
    await start();
    await c.pollHosts();
    const online = c.resolveDevice(remote.id);
    assert.equal(online.location, "B-3");
    assert.notEqual(online.connectionId, remote.connectionId);
    await c.action(remote.id, { type: "home" });
  } finally {
    child?.kill();
    c.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
