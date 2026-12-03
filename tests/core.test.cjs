const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { JsonStore } = require("../backend/store.cjs");
const { DeviceAgent, Coordinator } = require("../backend/core.cjs");
const { SimProvider } = require("../backend/providers.cjs");

function setup(count = 12, provider = new SimProvider(count)) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "boxfleet-test-"));
  const store = new JsonStore(path.join(directory, "data.json"));
  const agent = new DeviceAgent({ provider });
  const coordinator = new Coordinator({ store, agent });
  return {
    coordinator,
    store,
    agent,
    cleanup: () => {
      coordinator.close();
      fs.rmSync(directory, { recursive: true, force: true });
    },
  };
}
async function complete(jobId, coordinator, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const job = coordinator.store.data.jobs.find((item) => item.id === jobId);
    if (job?.state !== "running") return job;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for job");
}

test("registers 200 simulated devices with stable unique identifiers", async () => {
  const { coordinator, cleanup } = setup(200);
  try {
    await coordinator.refresh();
    const devices = coordinator.devices();
    assert.equal(devices.length, 200);
    assert.equal(new Set(devices.map((item) => item.id)).size, 200);
    assert.equal(
      devices.filter((item) => item.state === "unauthorized").length,
      1,
    );
    assert.equal(coordinator.snapshot().simulator, true);
  } finally {
    cleanup();
  }
});

test("internal IDs persist across restart and are independent of ADB serial text", async () => {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "boxfleet-identity-"),
  );
  try {
    const file = path.join(directory, "data.json");
    const first = new Coordinator({
      store: new JsonStore(file),
      agent: new DeviceAgent({ provider: new SimProvider(2) }),
    });
    await first.refresh();
    const firstIds = first.devices().map((item) => item.id);
    assert.ok(firstIds.every((key) => !key.includes("SIM-")));
    first.close();
    const second = new Coordinator({
      store: new JsonStore(file),
      agent: new DeviceAgent({ provider: new SimProvider(2) }),
    });
    await second.refresh();
    assert.deepEqual(
      second.devices().map((item) => item.id),
      firstIds,
    );
    second.close();
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("duplicate serial is visible as error and cannot receive actions", async () => {
  const provider = new SimProvider(1);
  provider.list = async () => [
    { serial: "DUPLICATE", state: "device", model: "A" },
    { serial: "DUPLICATE", state: "device", model: "B" },
  ];
  const { coordinator, cleanup } = setup(1, provider);
  try {
    await coordinator.refresh();
    assert.equal(coordinator.devices().length, 1);
    assert.equal(coordinator.devices()[0].state, "error");
    await assert.rejects(
      () => coordinator.action(coordinator.devices()[0].id, { type: "home" }),
      /not ready/,
    );
  } finally {
    cleanup();
  }
});

test("records device disconnect and preserves its registry entry", async () => {
  const provider = new SimProvider(1);
  const { coordinator, cleanup } = setup(1, provider);
  try {
    await coordinator.refresh();
    const key = coordinator.devices()[0].id;
    provider.list = async () => [];
    await coordinator.refresh();
    assert.equal(coordinator.devices()[0].id, key);
    assert.equal(coordinator.devices()[0].state, "disconnected");
    assert.equal(coordinator.snapshot().events[0].to, "disconnected");
  } finally {
    cleanup();
  }
});

test("runs a bounded batch over 200 simulated targets and reports each result", async () => {
  const { coordinator, cleanup } = setup(200);
  try {
    await coordinator.refresh();
    const ids = coordinator.devices().map((item) => item.id);
    const { id } = await coordinator.batch({
      deviceIds: ids,
      action: { type: "home" },
      concurrency: 8,
    });
    const job = await complete(id, coordinator);
    assert.equal(job.targets.length, 200);
    assert.equal(
      job.targets.filter((item) => item.state === "succeeded").length,
      199,
    );
    assert.equal(
      job.targets.filter((item) => item.state === "failed").length,
      1,
    );
    assert.equal(job.state, "completed-with-errors");
  } finally {
    cleanup();
  }
});

test("batch isolates a rejected device and completes remaining targets", async () => {
  const { coordinator, cleanup } = setup(12);
  try {
    await coordinator.refresh();
    const ids = coordinator
      .devices()
      .slice(6, 10)
      .map((item) => item.id);
    const { id } = await coordinator.batch({
      deviceIds: ids,
      action: { type: "home" },
      concurrency: 2,
    });
    const job = await complete(id, coordinator);
    assert.equal(job.state, "completed-with-errors");
    assert.equal(
      job.targets.filter((item) => item.state === "succeeded").length,
      3,
    );
    assert.equal(
      job.targets.filter((item) => item.state === "failed").length,
      1,
    );
  } finally {
    cleanup();
  }
});

test("retryFailed sends only failed targets after device recovers", async () => {
  const provider = new SimProvider(10);
  const { coordinator, cleanup } = setup(10, provider);
  try {
    await coordinator.refresh();
    const ids = coordinator
      .devices()
      .slice(7, 9)
      .map((item) => item.id);
    const first = await coordinator.batch({
      deviceIds: ids,
      action: { type: "home" },
    });
    assert.equal(
      (await complete(first.id, coordinator)).state,
      "completed-with-errors",
    );
    const originalList = provider.list.bind(provider);
    provider.list = async () =>
      (await originalList()).map((item) => ({ ...item, state: "device" }));
    await coordinator.refresh();
    const retry = await coordinator.retryFailed(first.id);
    const result = await complete(retry.id, coordinator);
    assert.equal(result.targets.length, 1);
    assert.equal(result.targets[0].deviceId, ids[0]);
    assert.equal(result.state, "completed");
  } finally {
    cleanup();
  }
});

test("commands to one device are serialized", async () => {
  let active = 0;
  let maximum = 0;
  const provider = new SimProvider(1);
  provider.action = async () => {
    active++;
    maximum = Math.max(maximum, active);
    await new Promise((resolve) => setTimeout(resolve, 15));
    active--;
  };
  const { agent, cleanup } = setup(1, provider);
  try {
    await agent.refresh();
    await Promise.all(
      Array.from({ length: 10 }, () =>
        agent.action("SIM-001", { type: "home" }),
      ),
    );
    assert.equal(maximum, 1);
  } finally {
    cleanup();
  }
});

test("macro limits concurrency and cancellation marks unstarted targets", async () => {
  let active = 0;
  let maximum = 0;
  const provider = new SimProvider(20);
  provider.action = async () => {
    active++;
    maximum = Math.max(maximum, active);
    await new Promise((resolve) => setTimeout(resolve, 35));
    active--;
  };
  const { coordinator, store, cleanup } = setup(20, provider);
  try {
    await coordinator.refresh();
    coordinator.setSettings({ maxConcurrent: 2 });
    coordinator.saveMacro({
      name: "Home twice",
      steps: [{ type: "home" }, { type: "home" }],
    });
    const { id } = await coordinator.runMacro({
      macroId: store.data.macros[0].id,
      deviceIds: coordinator
        .devices()
        .filter((item) => item.state === "device")
        .map((item) => item.id),
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    coordinator.cancelJob(id);
    const job = await complete(id, coordinator);
    assert.equal(job.state, "cancelled");
    assert.ok(job.targets.some((item) => item.state === "cancelled"));
    assert.ok(maximum <= 2);
  } finally {
    cleanup();
  }
});

test("unfinished jobs are recovered as interrupted", () => {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "boxfleet-recovery-"),
  );
  try {
    const store = new JsonStore(path.join(directory, "data.json"));
    store.data.jobs.push({
      id: "job",
      state: "running",
      targets: [{ deviceId: "local|SIM-001", state: "running" }],
    });
    store.save();
    const coordinator = new Coordinator({
      store: new JsonStore(store.file),
      agent: new DeviceAgent({ provider: new SimProvider(1) }),
    });
    assert.equal(coordinator.store.data.jobs[0].state, "interrupted");
    assert.equal(coordinator.store.data.jobs[0].targets[0].state, "unknown");
    coordinator.close();
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("overdue schedule runs once, skips overlapping jobs and disables changed versions", async () => {
  const { coordinator: c, store, cleanup } = setup(1);
  const logEvents = [];
  c.diagnosticLog = { record: (code, data) => logEvents.push({ code, data }) };
  try {
    await c.refresh();
    const [macro] = c.saveMacro({
      name: "scheduled",
      steps: [{ type: "wait", ms: 100 }, { type: "home" }],
    });
    const schedule = c.setSchedule({
      macroId: macro.id,
      deviceIds: [c.devices()[0].id],
      intervalMinutes: 1,
    });
    schedule.nextRunAt = new Date(0).toISOString();
    await Promise.all([c.tickSchedules(), c.tickSchedules()]);
    schedule.nextRunAt = new Date(0).toISOString();
    await c.tickSchedules();
    assert.equal(store.data.jobs.length, 1);
    assert(logEvents.some((event) => event.code === "SCHEDULE_DUE"));
    const started = logEvents.find((event) => event.code === "SCHEDULE_STARTED");
    assert.equal(started.data.jobId, schedule.lastJobId);
    assert(logEvents.some((event) => event.code === "SCHEDULE_SKIPPED" && event.data.reasonCode === "overlap"));
    await complete(schedule.lastJobId, c);
    assert(logEvents.some((event) => event.code === "SCHEDULE_FINISHED" && event.data.jobId === schedule.lastJobId));
    c.saveMacro({ id: macro.id, name: "changed", steps: [{ type: "back" }] });
    schedule.nextRunAt = new Date(0).toISOString();
    await c.tickSchedules();
    assert.equal(schedule.enabled, false);
    assert(logEvents.some((event) => event.code === "SCHEDULE_DISABLED" && event.data.reasonCode === "macro_changed"));
    assert.equal(store.data.jobs.length, 1);
  } finally {
    cleanup();
  }
});

test("scheduled job failure is reported after the job finishes", async () => {
  const { coordinator: c, cleanup } = setup(1);
  const events = [];
  c.diagnosticLog = { record: (code, data) => events.push({ code, data }) };
  try {
    await c.refresh();
    const [macro] = c.saveMacro({ name: "failed schedule", steps: [{ type: "home" }] });
    const schedule = c.setSchedule({ macroId: macro.id, deviceIds: [c.devices()[0].id], intervalMinutes: 1 });
    c.action = async () => { throw Error("synthetic provider failure"); };
    schedule.nextRunAt = new Date(0).toISOString();
    await c.tickSchedules();
    await complete(schedule.lastJobId, c);
    assert(events.some((event) => event.code === "SCHEDULE_RUN_FAILED" &&
      event.data.jobId === schedule.lastJobId && event.data.outcome === "failed"));
  } finally { cleanup(); }
});

test("scheduler records unavailable owner and failed launch with separate run IDs", async () => {
  const { coordinator: c, cleanup } = setup(1);
  const events = [];
  c.diagnosticLog = { record: (code, data) => events.push({ code, data }) };
  try {
    await c.refresh();
    const [macro] = c.saveMacro({ name: "schedule evidence", steps: [{ type: "home" }] });
    const schedule = c.setSchedule({ macroId: macro.id, deviceIds: [c.devices()[0].id], intervalMinutes: 1 });
    schedule.nextRunAt = new Date(0).toISOString();
    c.accounts = [];
    await c.tickSchedules();
    assert(events.some((event) => event.code === "SCHEDULE_DISABLED" && event.data.reasonCode === "owner_unavailable"));
    c.accounts = undefined;
    schedule.enabled = true;
    schedule.nextRunAt = new Date(0).toISOString();
    c.runMacro = async () => { throw Error("test launch failure"); };
    await assert.rejects(c.tickSchedules());
    const failure = events.find((event) => event.code === "SCHEDULE_RUN_FAILED");
    assert(failure);
    assert.equal(failure.data.reasonCode, "unknown");
    assert.notEqual(failure.data.runId, events.find((event) => event.code === "SCHEDULE_DISABLED").data.runId);
  } finally { cleanup(); }
});

test("imported legacy profile retains UUID, can record new commands and restores previous bytes", async () => {
  const { coordinator: c, store, cleanup } = setup(1);
  try {
    await c.refresh();
    const key = c.devices()[0].id;
    c.setDevice({ id: key, name: "ช่องหนึ่ง", tags: ["QA"], location: "ชั้น1-3" });
    const prior = fs.readFileSync(store.file, "utf8"),
      old = store.export();
    delete old.audit;
    delete old.devices[key].platform;
    store.import(old);
    await c.action(key, { type: "home" });
    assert.equal(store.data.audit[0].state, "succeeded");
    assert.equal(c.devices()[0].name, "ช่องหนึ่ง");
    assert.equal(fs.readFileSync(store.file + ".previous", "utf8"), prior);
  } finally {
    cleanup();
  }
});

test("numbered slots stay bound to registry identity and reject duplicates", async () => {
  const { coordinator: c, agent, store, cleanup } = setup(2);
  try {
    await c.refresh();
    const [a, b] = c.devices();
    c.setDevice({ id: a.id, slot: 7 });
    assert.equal(c.devices().find((d) => d.id === a.id).slot, 7);
    assert.throws(() => c.setDevice({ id: b.id, slot: 7 }), /ช่องนี้/);
    assert.throws(() => c.setDevice({ id: b.id, slot: 201 }), /1–200/);
    const list = await agent.provider.list();
    agent.provider.list = async () => [list[1], list[0]];
    await c.refresh();
    assert.equal(c.devices().find((d) => d.id === a.id).slot, 7);
    const copy = store.export();
    copy.devices[b.id].slot = 7;
    assert.throws(() => store.import(copy), /ช่องซ้ำ/);
  } finally {
    cleanup();
  }
});

test("app inspection and destructive app actions use the current device and role", async () => {
  const { coordinator: c, agent, cleanup } = setup(2);
  try {
    await c.refresh();
    const d = c.devices()[0];
    assert.match(await c.action(d.id, { type: "app-list" }), /com.example.simulated/);
    assert.equal(await c.action(d.id, { type: "app-foreground" }), "com.example.simulated");
    await assert.rejects(c.action(d.id, { type: "app-export", package: "com.example.simulated", file: "C:\\tmp\\x.apk" }), /หน้าต่างบันทึก/);
    await assert.rejects(c.action(d.id, { type: "app-clear", package: "com.example.simulated" }), /หน้าต่างยืนยัน/);
    const operator = { id: "tester", role: "operator", expires: Date.now() + 60000 };
    await c.access.context.run(operator, async () => {
      assert.equal(c.preview({ deviceIds: [d.id], action: { type: "app-clear", package: "com.example.simulated" } })[0].steps[0].supported, false);
      await assert.rejects(c.action(d.id, { type: "app-clear", package: "com.example.simulated" }, { trustedAppMutation: true }), /สิทธิ์/);
      assert.equal(await c.action(d.id, { type: "app-stop", package: "com.example.simulated" }), "Simulated success");
    });
    const old = d.connectionId;
    const list = await agent.provider.list();
    agent.provider.list = async () => [{ ...list[0], transportId: "changed" }, list[1]];
    await c.refresh();
    await assert.rejects(c.action(d.id, { type: "app-uninstall", package: "com.example.simulated" }, { connectionId: old, trustedAppMutation: true }), /ปลายทางเปลี่ยน/);
  } finally { cleanup(); }
});

test("changed serial at same port is quarantined until reconciled by administrator", async () => {
  const { coordinator: c, agent, cleanup } = setup(2);
  try {
    await c.refresh();
    const [a, b] = c.devices();
    c.setDevice({ id: a.id, name: "เดิม", location: "A-01" });
    const list = await agent.provider.list();
    agent.provider.list = async () => [
      { ...list[0], serial: "SIM-003", transportId: "3" },
      list[1],
    ];
    await c.refresh();
    const replacement = c.devices().find((d) => d.serial === "SIM-003");
    assert(replacement.identityPending);
    await assert.rejects(c.action(replacement.id, { type: "home" }));
    await c.action(b.id, { type: "home" });
    c.reconcile(a.id, replacement.id);
    const restored = c.resolveDevice(a.id);
    assert.equal(restored.serial, "SIM-003");
    assert.equal(restored.name, "เดิม");
    assert.deepEqual(
      c.store.data.identities.find((d) => d.id === a.id).history,
      [a.serial],
    );
  } finally {
    cleanup();
  }
});

test("concurrent jobs share the configured global and per-host budgets", async () => {
  const { coordinator: c, agent, store, cleanup } = setup(6);
  try {
    await c.refresh();
    c.setSettings({ maxConcurrent: 3, hostConcurrent: 2 });
    const remoteId = "secondary";
    store.data.hosts.push({
      id: remoteId,
      name: "test",
      url: "http://127.0.0.1:4777",
    });
    c.remoteDevices.set(
      remoteId,
      (await agent.provider.list()).map((d) => ({
        ...d,
        hostId: remoteId,
        connectionId: "generation-1",
      })),
    );
    const counts = new Map(),
      maxima = new Map();
    let globalPeak = 0;
    async function observe(h) {
      counts.set(h, (counts.get(h) || 0) + 1);
      maxima.set(h, Math.max(maxima.get(h) || 0, counts.get(h)));
      globalPeak = Math.max(
        globalPeak,
        [...counts.values()].reduce((a, b) => a + b, 0),
      );
      await new Promise((r) => setTimeout(r, 17));
      counts.set(h, counts.get(h) - 1);
    }
    agent.provider.action = () => observe("local");
    c.requestHost = () => observe(remoteId);
    const ids = c.devices().map((d) => d.id);
    const jobs = await Promise.all(
      [ids, ids.slice().reverse()].map((deviceIds) =>
        c.batch({ deviceIds, action: { type: "home" }, concurrency: 16 }),
      ),
    );
    for (const j of jobs)
      assert.equal((await complete(j.id, c)).state, "completed");
    assert.equal(globalPeak, 3);
    assert([...maxima.values()].every((n) => n <= 2));
  } finally {
    cleanup();
  }
});

test("profiles, order, notes and per-device values survive backup and replay", async () => {
  const { coordinator: c, store, agent, cleanup } = setup(2);
  try {
    await c.refresh();
    const ids = c.devices().map((d) => d.id);
    const profile = {
      fps: 5,
      mbps: 1,
      width: 360,
      maxConcurrent: 2,
      hostConcurrent: 1,
      timeoutMs: 6000,
      delayMs: 1,
    };
    c.setSettings({
      ...profile,
      profiles: { lab: profile },
      layout: ids.slice().reverse(),
      sort: "manual",
      snippets: "สวัสดี",
      theme: "light",
      keys: { home: "a", back: "b", recent: "r" },
    });
    for (const id of ids)
      c.setDevice({ id, tags: ["QA"], note: "ทดสอบ", location: "rack-2" });
    const out = {};
    agent.provider.action = async (id, a) => {
      out[id] = a.text;
    };
    const job = await c.batch({
      deviceIds: ids,
      action: { type: "text" },
      values: { [ids[0]]: "หนึ่ง", [ids[1]]: "สอง" },
    });
    await complete(job.id, c);
    assert.deepEqual(out, { "SIM-001": "หนึ่ง", "SIM-002": "สอง" });
    store.import(store.export());
    assert.deepEqual(store.data.settings.profiles.lab, profile);
    assert.deepEqual(store.data.settings.layout, ids.slice().reverse());
    assert.equal(store.data.settings.theme, "light");
    assert.equal(store.data.settings.keys.home, "a");
    assert.equal(store.data.settings.snippets, "สวัสดี");
    assert(
      c.devices().every((d) => d.tags.includes("QA") && d.note === "ทดสอบ"),
    );
  } finally {
    cleanup();
  }
});

test("agent offline and incompatible snapshots block input, recovery retains identity", async () => {
  const { coordinator: c, agent, store, cleanup } = setup(1);
  try {
    const devices = (await agent.provider.list()).map((d) => ({
      ...d,
      connectionId: "old",
    }));
    const host = { id: "host", name: "test", url: "http://127.0.0.1:4777" };
    store.data.hosts.push(host);
    c.requestHost = async () => ({ protocol: 2, devices });
    await c.refresh();
    const original = c.devices().find((d) => d.hostId === "host");
    c.requestHost = async () => {
      throw Error("network disconnected");
    };
    await c.pollHosts();
    assert.equal(
      c.devices().find((d) => d.id === original.id).state,
      "offline",
    );
    await assert.rejects(c.action(original.id, { type: "home" }));
    c.requestHost = async () => ({ protocol: 1, devices });
    await c.pollHosts();
    assert.match(c.remoteErrors.get(host.id), /คนละรุ่น/);
    c.requestHost = async () => ({
      protocol: 2,
      devices: devices.map((d) => ({ ...d, connectionId: "new" })),
    });
    await c.pollHosts();
    assert.equal(c.resolveDevice(original.id).connectionId, "new");
  } finally {
    cleanup();
  }
});

test("disk full after delivery reports unknown, and before delivery blocks input", async () => {
  const { coordinator: c, store, agent, cleanup } = setup(1);
  try {
    await c.refresh();
    const key = c.devices()[0].id;
    let calls = 0,
      writes = 0;
    agent.provider.action = async () => {
      calls++;
    };
    store.save = () => {
      if (++writes >= 2) throw Error("ENOSPC");
    };
    await assert.rejects(
      c.action(key, { type: "home" }),
      (e) => e.unknown === true,
    );
    assert.equal(calls, 1);
    await assert.rejects(c.action(key, { type: "home" }), /ยังไม่ได้ส่ง/);
    assert.equal(calls, 1);
  } finally {
    cleanup();
  }
});

test("importing a live backup without an identity table recovers immediately and permits another import", async () => {
  const { coordinator: c, store, cleanup } = setup(1);
  try {
    await c.refresh();
    const device = c.devices()[0];
    const backup = store.export();
    delete backup.identities;
    backup.jobs = [
      {
        id: "old",
        state: "running",
        action: { type: "home" },
        targets: [{ deviceId: device.id, state: "running" }],
      },
    ];
    store.import(backup);
    await c.refresh();
    assert.equal(c.devices().length, 1);
    assert.equal(c.devices()[0].id, device.id);
    assert.equal(store.data.jobs[0].targets[0].state, "unknown");
    store.import(store.export());
    await c.action(device.id, { type: "home" });
  } finally {
    cleanup();
  }
});

test("retry resumes the failed Macro step without retyping confirmed text", async () => {
  const { coordinator: c, agent, cleanup } = setup(1);
  const calls = [];
  try {
    await c.refresh();
    agent.provider.action = async (_serial, action) => {
      calls.push(action.type);
      if (calls.length === 2) throw Error("Home failed");
      return "ok";
    };
    const device = c.devices()[0];
    const [macro] = c.saveMacro({
      name: "resume",
      steps: [{ type: "text", text: "hello" }, { type: "home" }],
    });
    const job = await complete(
      (await c.runMacro({ macroId: macro.id, deviceIds: [device.id] })).id,
      c,
    );
    assert.equal(job.targets[0].state, "failed");
    const next = await c.retryFailed({ id: job.id, ids: [device.id] });
    assert.equal((await complete(next.id, c)).targets[0].state, "succeeded");
    assert.deepEqual(calls, ["text", "home", "home"]);
    await assert.rejects(c.retryFailed({ id: job.id, ids: [device.id] }));
  } finally {
    cleanup();
  }
});
