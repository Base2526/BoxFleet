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
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "boxfleet-agent-"));
  const child = spawn(
    process.execPath,
    [path.join(__dirname, "..", "backend", "agent-server.cjs")],
    {
      env: {
        ...process.env,
        BOXFLEET_AGENT_TOKEN: token,
        BOXFLEET_AGENT_BIND: "127.0.0.1",
        BOXFLEET_AGENT_PORT: String(port),
        BOXFLEET_AGENT_LOG_DIR: directory,
        BOXFLEET_SIMULATOR: "3",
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
    const diagnosticEvents = [];
    const coordinator = new Coordinator({
      store,
      agent: new DeviceAgent({ provider: new SimProvider(1) }),
      diagnosticLog: { record: (code, data) => diagnosticEvents.push({ code, data }) },
    });
    try {
      await coordinator.addHost({ name: "remote simulator", url, token });
      const remote = coordinator
        .devices()
        .filter((item) => item.hostId !== "local");
      assert.equal(coordinator.snapshot().hosts.find((host) => host.id === remote[0].hostId).logStatus.writable, true);
      assert.equal(remote.length, 3);
      assert.equal(new Set(remote.map((item) => item.id)).size, 3);
      assert.match(
        await coordinator.screenshot(remote[0].id),
        /^data:image\/svg\+xml;base64,/,
      );
      assert.ok(await coordinator.action(remote[0].id, { type: "home" }));
      const correlationId = store.data.audit.at(-1).correlationId;
      const session = await coordinator.media({ op: "open", deviceId: remote[0].id,
        profile: { fps: 5, width: 360, mbps: 1 } });
      await coordinator.media({ op: "stop", handle: session.handle });
      const liveCorrelation = diagnosticEvents.find((entry) => entry.code === "FEATURE_RESULT" &&
        entry.data.feature === "live_open").data.correlationId;
      const source = coordinator.videoQaSaveSource({ platform: "facebook", kind: "page", label: "FB-PAGE-A",
        url: "https://facebook.com/example-page" });
      const video = coordinator.videoQaSaveVideo({ sourceId: source.id, kind: "video", label: "VID-001",
        url: "https://facebook.com/example-page/videos/1", order: 1 });
      coordinator.videoQaSaveViewer({ deviceId: remote[0].id, platform: "facebook", label: "VIEWER-A" });
      const plan = coordinator.videoQaSavePlan({ name: "agent fixture", mode: "distribute", videoIds: [video.id],
        deviceIds: [remote[0].id], maxRounds: 1, endsAt: new Date(Date.now() + 60000).toISOString() });
      const { id: qaRunId } = coordinator.videoQaStart(plan.id);
      const qaItemId = coordinator.store.data.videoQaRuns[0].items[0].id;
      coordinator.videoQaBegin({ runId: qaRunId, itemId: qaItemId });
      coordinator.videoQaRecord({ runId: qaRunId, itemId: qaItemId, state: "target_verified" });
      await coordinator.videoQaObserve({ runId: qaRunId, itemId: qaItemId });
      const qaCorrelation = coordinator.store.data.videoQaRuns[0].items[0].correlationId;
      const pairingCorrelation = "00000000-0000-4000-8000-000000000123";
      const pairingResponse = await fetch(`${url}/v1/wireless`, { method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ mode: "pair", address: "127.0.0.1", port: 1234,
          code: "654321", correlationId: pairingCorrelation }) });
      assert.equal(pairingResponse.status, 400);
      const evidenceResponse = await fetch(`${url}/v1/diagnostic?hours=24`, {
        headers: { authorization: `Bearer ${token}` },
      });
      assert.equal(evidenceResponse.status, 200);
      const evidence = await evidenceResponse.json();
      assert(evidence.events.some((row) => row.code === "AGENT_ACTION" && row.correlationId === correlationId));
      assert(evidence.events.some((row) => row.code === "AGENT_FEATURE" && row.correlationId === liveCorrelation && row.feature === "live_open"));
      assert(evidence.events.some((row) => row.code === "AGENT_FEATURE" && row.correlationId === qaCorrelation && row.feature === "video_qa_frame_sampled"));
      assert(diagnosticEvents.some((entry) => entry.code === "VIDEO_QA_EVENT" && entry.data.correlationId === qaCorrelation && entry.data.runId === qaRunId));
      assert(evidence.events.some((row) => row.code === "AGENT_FEATURE" && row.correlationId === pairingCorrelation &&
        row.feature === "wireless_pair" && row.outcome === "failed" && row.stage === "validation"));
      assert(!JSON.stringify(evidence).includes(token));
      assert(!JSON.stringify(evidence).includes("654321"));
      const deniedEvidence = await fetch(`${url}/v1/diagnostic?hours=24`);
      assert.equal(deniedEvidence.status, 401);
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
          BOXFLEET_AGENT_BIND: "127.0.0.1",
          BOXFLEET_AGENT_PORT: String(port),
          BOXFLEET_AGENT_LOG_DIR: dir,
          BOXFLEET_AGENT_TOKEN: token,
          BOXFLEET_SIMULATOR: "1",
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
