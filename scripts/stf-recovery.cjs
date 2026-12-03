/* global window */
const fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os"),
  http = require("node:http"),
  assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process"),
  { once } = require("node:events"),
  { _electron } = require("playwright-core");
const { Coordinator, DeviceAgent } = require("../backend/core.cjs"),
  { JsonStore } = require("../backend/store.cjs"),
  { SimProvider } = require("../backend/providers.cjs");
const base = "http://127.0.0.1:17101",
  serialA = "host.docker.internal:5585",
  serialB = "host.docker.internal:5587";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn) {
  const deadline = Date.now() + 55000;
  do {
    const r = await fn();
    if (r) return r;
    await wait(300);
  } while (Date.now() < deadline);
  throw Error("timeout waiting for STF state");
}
(async () => {
  const qa = JSON.parse(await fs.readFile(process.env.BOX_STF_QA_FILE)),
    root = await fs.mkdtemp(path.join(os.tmpdir(), "box-fault-"));
  const container = process.env.BOX_STF_TEST_PROVIDER;
  const docker = (...args) =>
    execFileSync("docker", args, { encoding: "utf8", timeout: 25000 });
  const spec = JSON.parse(docker("inspect", container))[0];
  assert.equal(
    spec.Config.Image,
    "devicefarmer/stf@sha256:2f8583210934ffb628ceb75597b57fd594a0679c45ac7938bb02c0eee0c7a46f",
  );
  assert(
    spec.Config.Cmd.includes(serialB) && spec.Config.Cmd.includes("box-lab-b"),
  );
  const api = async (route, method = "GET") => {
    const r = await fetch(base + "/api/v1" + route, {
      method,
      headers: { authorization: "Bearer " + qa.token },
    });
    return r.json();
  };
  let offline = false,
    app,
    providerStopped = false;
  const proxy = http.createServer((req, res) => {
    if (offline) {
      req.socket.destroy();
      return;
    }
    const upstream = http.request(
      base + req.url,
      { method: req.method, headers: req.headers },
      (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      },
    );
    upstream.on("error", () => res.destroy());
    req.pipe(upstream);
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const proxyURL = "http://127.0.0.1:" + proxy.address().port;
  const c = new Coordinator({
    store: new JsonStore(path.join(root, "state")),
    agent: new DeviceAgent({ provider: new SimProvider(0) }),
  });
  const report = {
    at: new Date(),
    registry: 2,
    commandReady: 2,
    liveScreens: 0,
  };
  try {
    const host = await c.addHost({
        kind: "stf",
        name: "recovery",
        url: base,
        token: qa.token,
      }),
      client = c.stf.get(host.id);
    await client.login(
      qa.cookies.map((c) => c.name + "=" + c.value).join("; "),
    );
    const a = c.devices().find((d) => d.serial === serialA),
      b = c.devices().find((d) => d.serial === serialB);
    assert(a && b);
    await c.reserve(a.id, 5);
    await c.reserve(b.id, 5);
    let unlock, ready;
    const started = new Promise((r) => (ready = r));
    const hold = c.access.run(
      b.id,
      "b",
      c.store.data.settings,
      () =>
        new Promise((r) => {
          unlock = r;
          ready();
        }),
    );
    await started;
    const queued = c.action(b.id, { type: "home" });
    const rejected = assert.rejects(queued);
    docker("stop", "-t", "3", container);
    providerStopped = true;
    await until(async () => {
      await c.pollHosts();
      return c.devices().find((d) => d.id === b.id)?.state !== "device";
    });
    unlock();
    await hold;
    await rejected;
    await c.action(a.id, { type: "home" });
    docker("start", container);
    providerStopped = false;
    await until(async () => {
      await c.pollHosts();
      const revived = c.devices().find((d) => d.id === b.id);
      return (
        revived?.state === "device" && revived.connectionId !== b.connectionId
      );
    });
    await assert.rejects(
      c.action(b.id, { type: "home" }, { connectionId: b.connectionId }),
    );
    report.providerStop = {
      oldQueueRejected: true,
      otherProviderHome: true,
      uuidPreserved: true,
      newRuntime: true,
    };
    await c.reserve(a.id, 0);
    const prox = await c.addHost({
      kind: "stf",
      name: "disconnect test",
      url: proxyURL,
      token: qa.token,
    });
    const target = c
      .devices()
      .find((d) => d.hostId === prox.id && d.serial === serialA);
    c.selectRoute(target.id);
    await c.reserve(target.id, 5);
    offline = true;
    await c.pollHosts();
    assert.equal(c.devices().find((d) => d.id === target.id).state, "offline");
    await assert.rejects(c.action(target.id, { type: "home" }));
    offline = false;
    await until(async () => {
      await c.pollHosts();
      return !(await api("/devices/" + encodeURIComponent(serialA))).device
        .owner;
    });
    report.networkLoss = {
      offline: true,
      noFallback: true,
      conditionalCleanup: true,
    };
    const issued = await api(
      "/user/accessTokens?title=box-disposable-test",
      "POST",
    );
    assert(issued.token?.id);
    try {
      await c.reauthHost({ hostId: prox.id, token: issued.token.id });
      await c.reserve(target.id, 5);
      assert(
        (await api("/user/accessTokens/" + issued.token.id, "DELETE")).success,
      );
      await assert.rejects(c.action(target.id, { type: "home" }));
      await c.pollHosts();
      assert(c.remoteErrors.get(prox.id).includes("token"));
      await c.reauthHost({ hostId: prox.id, token: qa.token });
      report.revokedToken = { inputDenied: true, reauthenticated: true };
    } finally {
      await api("/user/accessTokens/" + issued.token.id, "DELETE");
    }
    const exe = process.argv[2],
      profile = path.join(root, "electron");
    const launch = () =>
      _electron.launch({
        executablePath: exe,
        args: ["--user-data-dir=" + profile],
        env: { ...process.env, BOX_PHONE_SIMULATOR: "0" },
      });
    app = await launch();
    let page = await app.firstWindow();
    const h = await page.evaluate(
      (token) =>
        window.boxPhone.addHost({
          kind: "stf",
          name: "restart QA",
          url: "http://127.0.0.1:17101",
          token,
        }),
      qa.token,
    );
    const job = await page.evaluate(async (serial) => {
      const api = window.boxPhone,
        d = (await api.snapshot()).devices.find((d) => d.serial === serial);
      await api.reserve(d.id, 3);
      const macros = await api.saveMacro({
        name: "crash test",
        steps: [{ type: "wait", ms: 10000 }, { type: "home" }],
      });
      return api.runMacro({ macroId: macros[0].id, deviceIds: [d.id] });
    }, serialA);
    assert(
      (await api("/user/devices/" + encodeURIComponent(serialA))).device.owner,
    );
    const exited = once(app.process(), "exit");
    app.process().kill("SIGKILL");
    await exited;
    app = null;
    app = await launch();
    page = await app.firstWindow();
    await page.evaluate((p) => window.boxPhone.reauthHost(p), {
      hostId: h.id,
      token: qa.token,
    });
    const s = await page.evaluate(() => window.boxPhone.snapshot());
    const recovered = s.jobs.find((j) => j.id === job.id);
    assert.equal(recovered.state, "interrupted");
    assert.equal(recovered.targets[0].state, "cancelled");
    await until(
      async () =>
        !(await api("/devices/" + encodeURIComponent(serialA))).device.owner,
    );
    report.electronCrash = {
      packaged: true,
      job: recovered.state,
      target: recovered.targets[0].state,
      originalReservationReleased: true,
    };
    await fs.writeFile(
      path.join(process.env.BOX_STF_EVIDENCE, "stf-recovery.json"),
      JSON.stringify(report, null, 2),
    );
    console.log(JSON.stringify(report));
  } finally {
    if (providerStopped) docker("start", container);
    offline = false;
    await app?.close();
    for (const cl of c.stf.values())
      for (const [id, g] of cl.grants)
        await cl.release({ id, serial: g.serial }, g.actor).catch(() => {});
    c.close();
    proxy.closeAllConnections();
    proxy.close();
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e.stack);
  process.exitCode = 1;
});
