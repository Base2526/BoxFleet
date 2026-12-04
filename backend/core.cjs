const { EventEmitter } = require("node:events");
const os = require("node:os");
const crypto = require("node:crypto");
const { AdbProvider, SimProvider } = require("./providers.cjs");

const validActionTypes = new Set([
  "home",
  "back",
  "recent",
  "power",
  "volume-up",
  "volume-down",
  "tap",
  "long-press",
  "swipe",
  "text",
  "launch",
  "app-list",
  "app-foreground",
  "app-stop",
  "app-clear",
  "app-uninstall",
  "app-export",
  "app-export-bundle",
  "clipboard-copy",
  "clipboard-paste",
  "notifications-open",
  "notifications-close",
  "install",
  "push",
  "helper-status",
  "helper-remove",
  "element",
]);
const transfer = require("./transfer.cjs");
const journal = require("./journal.cjs");
const allowedStates = new Set([
  "device",
  "unauthorized",
  "offline",
  "disconnected",
  "error",
]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function safeString(value, max = 120) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new Error(`Expected a nonempty string of at most ${max} characters`);
  return value.trim();
}
function validateVariables(variables, deviceIds) {
  if (!variables || typeof variables !== "object" || Array.isArray(variables))
    throw Error("ข้อมูลรายเครื่องไม่ถูกต้อง");
  const selected = new Set(deviceIds);
  if (Object.keys(variables).length > selected.size)
    throw Error("ข้อมูลรายเครื่องเกินจำนวนที่เลือก");
  for (const [deviceId, row] of Object.entries(variables)) {
    if (!selected.has(deviceId) || !row || typeof row !== "object" || Array.isArray(row))
      throw Error("ข้อมูลรายเครื่องไม่ตรงกับเครื่องที่เลือก");
    if (Object.keys(row).length > 50) throw Error("ข้อมูลรายเครื่องมีคอลัมน์มากเกินไป");
    for (const [key, value] of Object.entries(row))
      if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key) ||
          ["serial", "name", "location", "model", "platform", "__proto__", "constructor"].includes(key) ||
          typeof value !== "string" || value.length > 2000)
        throw Error("คอลัมน์หรือค่ารายเครื่องไม่ถูกต้อง");
  }
}
function id() {
  return crypto.randomUUID();
}
function deviceId(hostId, serial) {
  return `${hostId}|${serial}`;
}

class DeviceAgent extends EventEmitter {
  constructor({
    hostId = "local",
    provider = new AdbProvider(),
    pollMs = 3000,
  } = {}) {
    super();
    this.hostId = hostId;
    this.provider = provider;
    this.pollMs = pollMs;
    this.devices = [];
    this.detailCache = new Map();
    this.queues = new Map();
    this.media = new (require("./media.cjs").MediaSessions)(this);
    this.lastError = null;
    this.lastRefresh = null;
    this.timer = null;
    this.refreshing = null;
    this.closed = false;
    this.failureStreak = 0;
  }
  get tools() {
    return this.provider.tools;
  }
  async refresh() {
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      try {
        const found = await this.provider.list();
        const counts = new Map();
        for (const item of found)
          counts.set(item.serial, (counts.get(item.serial) || 0) + 1);
        const previous = new Map(this.devices.map((d) => [d.serial, d]));
        const connectionFor = (d) => {
          const old = previous.get(d.serial);
          return old?.state === d.state &&
            old.transportId === d.transportId &&
            old.usbPath === d.usbPath &&
            old.appleTransport === d.appleTransport
            ? old.connectionId
            : id();
        };
        this.devices = found
          .filter(
            (item, index) =>
              found.findIndex(
                (candidate) => candidate.serial === item.serial,
              ) === index,
          )
          .map((item) => ({
            ...item,
            connectionId: connectionFor(item),
            id: deviceId(this.hostId, item.serial),
            hostId: this.hostId,
            state:
              counts.get(item.serial) > 1
                ? "error"
                : allowedStates.has(item.state)
                  ? item.state
                  : "error",
            error:
              counts.get(item.serial) > 1
                ? "Duplicate ADB serial on this host"
                : item.state === "unauthorized"
                  ? "ปลดล็อกโทรศัพท์แล้วกดยอมรับ USB debugging"
                  : item.state === "offline"
                    ? item.error || "ตรวจสายข้อมูล ไฟเลี้ยง หรือเครือข่ายของโฮสต์"
                    : item.error || null,
            lastSeen:
              item.platform === "iOS" && item.state !== "device"
                ? (previous.get(item.serial)?.lastSeen ?? null)
                : new Date().toISOString(),
            ...(this.detailCache.get(item.serial) || {}),
          }));
        const ready = this.devices.filter(
          (d) => d.state === "device" && !d.platform?.startsWith("iOS"),
        );
        const stale = ready
          .filter(
            (d) =>
              Date.now() -
                Date.parse(
                  this.detailCache.get(d.serial)?.readAt || "1970-01-01",
                ) >
              60000,
          )
          .slice(0, 2);
        if (!(this.provider instanceof SimProvider))
          for (const d of stale) {
            try {
              const detail = {
                ...(await this.provider.detail(d.serial)),
                readAt: new Date().toISOString(),
              };
              Object.assign(d, detail);
              this.detailCache.set(d.serial, detail);
            } catch {}
          }
        this.lastRefresh = new Date().toISOString();
        this.lastError = null;
        this.emit("update");
        return this.devices;
      } catch (error) {
        this.lastError = error.message;
        this.devices = this.devices.map((item) => ({
          ...item,
          state: "offline",
          appleTransport: undefined,
        }));
        this.emit("update");
        throw error;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }
  async enrich(serial) {
    const item = this.devices.find(
      (device) => device.serial === serial && device.state === "device",
    );
    if (!item) return null;
    const detail = {
      ...(await this.provider.detail(serial)),
      readAt: new Date().toISOString(),
    };
    this.detailCache.set(serial, detail);
    Object.assign(item, detail);
    this.emit("update");
    return item;
  }
  async action(
    serial,
    action,
    expectedTransport,
    expectedConnection,
    beforeSend = () => {},
  ) {
    if (!action || !validActionTypes.has(action.type))
      throw new Error("Unsupported action");
    if (action.type === "app-export-bundle" && this.provider instanceof SimProvider)
      throw Error("ส่งออก APK ใช้กับ Android จริงเท่านั้น");
    const item = this.devices.find((device) => device.serial === serial);
    if (!item || item.state !== "device")
      throw new Error(`Device ${serial} is not ready`);
    const previous = this.queues.get(serial) || Promise.resolve();
    const transport = expectedTransport ?? item.transportId;
    const next = previous
      .catch(() => {})
      .then(() => {
        const current = this.devices.find((d) => d.serial === serial);
        if (
          current?.state !== "device" ||
          current.transportId !== transport ||
          current.connectionId !== (expectedConnection || item.connectionId)
        )
          throw Error("การเชื่อมต่อเปลี่ยนแล้ว กรุณาเลือกเครื่องใหม่");
        if (current.capabilities && !current.capabilities.includes(action.type))
          throw Error("ระบบของเครื่องนี้ไม่รองรับคำสั่งที่เลือก");
        beforeSend();
        return this.provider.action(serial, action, transport);
      });
    this.queues.set(serial, next);
    try {
      return await next;
    } finally {
      if (this.queues.get(serial) === next) this.queues.delete(serial);
    }
  }
  async screenshot(serial, connection) {
    const item = this.devices.find((device) => device.serial === serial);
    if (!item || item.state !== "device")
      throw new Error(`Device ${serial} is not ready`);
    if (connection && connection !== item.connectionId)
      throw Error("ปลายทางภาพเปลี่ยน");
    const image = await this.provider.screenshot(serial, item.transportId);
    if (
      this.devices.find((d) => d.serial === serial)?.connectionId !==
      item.connectionId
    )
      throw Error("ทิ้งภาพของการเชื่อมต่อเดิม");
    return image;
  }
  async openMirror(serial) {
    const item = this.devices.find((device) => device.serial === serial);
    if (!item || item.state !== "device")
      throw new Error(`Device ${serial} is not ready`);
    return this.provider.openMirror(serial);
  }
  stopMirror(serial) {
    return this.provider.stopMirror(serial);
  }
  async startRecording(serial, file) {
    const item = this.devices.find((device) => device.serial === serial);
    if (!item || item.state !== "device")
      throw new Error(`Device ${serial} is not ready`);
    return this.provider.startRecording(serial, file);
  }
  stopRecording(serial) {
    return this.provider.stopRecording(serial);
  }
  start() {
    this.closed = false;
    const tick = async () => {
      try {
        await this.refresh();
        this.failureStreak = 0;
      } catch {
        this.failureStreak = Math.min(this.failureStreak + 1, 5);
      }
      if (this.closed) return;
      const delay = this.failureStreak
        ? Math.min(this.pollMs * 2 ** this.failureStreak, 60000)
        : this.pollMs;
      this.timer = setTimeout(tick, delay);
      this.timer.unref?.();
    };
    tick();
  }
  close() {
    this.closed = true;
    this.media.close();
    clearTimeout(this.timer);
    this.provider.close();
  }
}

class Coordinator extends EventEmitter {
  constructor({ store, agent, fetchImpl = fetch, diagnosticLog } = {}) {
    super();
    if (!store || !agent)
      throw new Error("Coordinator needs a store and local agent");
    transfer.reapTransfers();
    this.store = store;
    this.diagnosticLog = diagnosticLog;
    this.agent = agent;
    this.fetchImpl = fetchImpl;
    this.access = new (require("./access.cjs").Access)();
    this.remoteTokens = new Map();
    this.stf = new Map();
    this.stfPolling = new Map();
    this.mediaRoutes = new Map();
    this.pendingMediaOpens = 0;
    this.remoteDevices = new Map();
    this.remoteErrors = new Map();
    this.hostMetrics = new Map();
    this.lastDeviceStates = new Map();
    this.lastDeviceConnections = new Map();
    this.lastHostStates = new Map();
    this.jobCancels = new Set();
    this.jobPauses = new Map();
    this.slotPlans = new Map();
    this.recordingBindings = new Map();
    this.videoQaFrameHashes = new Map();
    this.adbRestarting = false;
    this.exportInFlight = false;
    this.runningSchedules = new Set();
    require("./store.cjs").recoverRegistryAndJobs(this.store.data);
    this.store.save();
    this.agent.on("update", () => {
      for (const [key, binding] of this.recordingBindings) {
        if (binding.starting) continue;
        const current = this.agent.devices.find((device) => device.serial === binding.serial);
        if (current?.state === "device" && current.connectionId === binding.connectionId) continue;
        this.recordingBindings.delete(key);
        Promise.resolve().then(() => this.agent.stopRecording(binding.serial)).catch(() => {});
      }
      this.persistDevices();
      this.emit("update");
    });
    this.pollTimer = null;
    this.scheduleTimer = null;
  }
  start() {
    this.agent.start();
    this.pollTimer = setInterval(() => this.pollHosts().catch(() => {}), 5000);
    this.scheduleTimer = setInterval(
      () => this.tickSchedules().catch(() => {}),
      1000,
    );
    this.pollTimer.unref?.();
    this.scheduleTimer.unref?.();
  }
  close() {
    clearInterval(this.pollTimer);
    clearInterval(this.scheduleTimer);
    this.agent.close();
    this.recordingBindings.clear();
    this.videoQaFrameHashes.clear();
    this.slotPlans.clear();
    this.resetStf();
  }
  log(code, data) {
    try { this.diagnosticLog?.record(code, data); } catch { /* Do not change command outcomes. */ }
  }
  assertAdbRestartSafe() {
    this.access.require("admin");
    const mirror = this.agent.provider.android?.mirrors || this.agent.provider.mirrors;
    if (this.exportInFlight || this.store.data.jobs.some((job) => job.state === "running") ||
        this.access.active.size || this.access.waiters.size || this.agent.queues.size ||
        [...this.access.leases.values()].some((lease) => lease.until > Date.now()) ||
        this.mediaRoutes.size || this.agent.media.sessions.size ||
        mirror?.size)
      throw Error("หยุดงาน จอสด หน้าต่างควบคุม และคืนเครื่องที่จองก่อนเปลี่ยน ADB key");
  }
  beginAdbRestart() {
    if (this.adbRestarting) throw Error("กำลังเปลี่ยน ADB key");
    this.assertAdbRestartSafe();
    this.adbRestarting = true;
  }
  async refreshAfterAdbRestart() {
    this.assertAdbRestartSafe();
    for (const device of this.agent.devices) this.access.invalidate(device.id);
    this.agent.devices = [];
    this.slotPlans.clear();
    return this.refresh();
  }
  async endActor(actor) {
    this.videoQaEndActor(actor);
    const releases = [];
    for (const [key, binding] of this.recordingBindings)
      if (binding.actorId === actor) {
        this.recordingBindings.delete(key);
        releases.push(Promise.resolve().then(() => this.agent.stopRecording(binding.serial)));
      }
    for (const [id, lease] of this.access.leases)
      if (lease.actor === actor) {
        this.access.invalidate(id);
        this.access.leases.delete(id);
      }
    for (const client of this.stf.values())
      for (const [id, g] of client.grants)
        if (g.actor === actor) {
          this.access.leases.delete(id);
          releases.push(client.release({ id, serial: g.serial }, actor));
        }
    await Promise.allSettled(releases);
  }
  resetStf() {
    for (const stf of this.stf.values()) stf.close();
    this.stf.clear();
  }
  stableId(item) {
    let identity = this.store.data.identities.find(
      (entry) =>
        entry.hostId === item.hostId &&
        entry.serial === item.serial &&
        (entry.providerName || "") === (item.providerName || ""),
    );
    if (!identity) {
      identity = {
        id: id(),
        hostId: item.hostId,
        serial: item.serial,
        history: [],
        providerName: item.providerName,
        usbPath: item.usbPath || null,
      };
      this.store.data.identities.push(identity);
    } else if (item.usbPath) identity.usbPath = item.usbPath;
    return identity.id;
  }
  devices() {
    const combined = [
      ...this.agent.devices,
      ...Array.from(this.remoteDevices.values()).flat(),
    ].map((item) => ({ ...item, id: this.stableId(item) }));
    for (const d of combined) {
      if (
        !d.usbPath ||
        this.store.data.identities.find((i) => i.id === d.id)?.confirmed
      )
        continue;
      const previous = this.store.data.identities.find(
        (i) =>
          i.id !== d.id &&
          i.hostId === d.hostId &&
          i.usbPath === d.usbPath &&
          !combined.some((live) => live.id === i.id),
      );
      if (previous) {
        d.identityPending = true;
        d.error = "พบ serial ใหม่ในช่องเดิม ยืนยันตัวตนก่อนส่งคำสั่ง";
      }
    }
    const seen = new Set(combined.map((item) => item.id));
    for (const [key, saved] of Object.entries(this.store.data.devices)) {
      if (!seen.has(key))
        combined.push({
          id: key,
          hostId: saved.hostId,
          serial: saved.serial,
          model: saved.model || "Android",
          state: "disconnected",
          lastSeen: saved.lastSeen || null,
        });
    }
    const rows = combined.map((item) => ({
      ...(this.store.data.devices[item.id] || {}),
      ...item,
      lastSeen:
        item.lastSeen ?? this.store.data.devices[item.id]?.lastSeen ?? null,
    }));
    const serials = new Map();
    for (const d of rows) {
      if (!serials.has(d.serial)) serials.set(d.serial, []);
      serials.get(d.serial).push(d);
    }
    for (const d of rows) {
      // Saved offline rows and older Agents can still carry the former display label.
      if (d.source === "Box Phone Agent") d.source = "BoxFleet Agent";
      d.source ||=
        d.hostId !== this.agent.hostId
          ? "BoxFleet Agent"
          : d.platform?.startsWith("iOS")
            ? "Apple บน Mac"
            : "ADB ในเครื่องนี้";
      const peers = serials.get(d.serial);
      if (
        d.routeGroup ||
        (peers.length > 1 && peers.some((p) => p.source === "DeviceFarmer STF"))
      ) {
        d.duplicateRoute = true;
        if (!d.routeApproved) {
          d.identityPending = true;
          d.error = "พบ serial เดียวกันหลายเส้นทาง ตรวจโฮสต์แล้วเลือกเส้นทางหลัก";
        }
      }
      const localLease = this.access.leases.get(d.id);
      if (d.hostId === this.agent.hostId && this.agent.media.supports60(d))
        d.capabilities = [...new Set([...(d.capabilities || []), "fps-60"])];
      if (localLease?.until > Date.now()) {
        d.boxOwner = localLease.actor;
        d.reservedByOther =
          localLease.actor !==
          (this.access.context.getStore()?.id || "desktop");
      }
      if (d.source === "DeviceFarmer STF") {
        const actor = this.access.context.getStore();
        d.capabilities =
          this.stf.get(d.hostId)?.caps(d, actor?.id || "desktop") || [];
        if (actor && actor.role !== "admin")
          d.capabilities = d.capabilities.filter(
            (c) => !["install", "push", "helper-remove", "app-clear", "app-uninstall", "app-export", "app-export-bundle"].includes(c),
          );
        d.boxSession = this.stf
          .get(d.hostId)
          ?.grant(d, actor?.id || "desktop")?.session;
        d.boxOwner = this.stf.get(d.hostId)?.grants.get(d.id)?.actor;
      }
      const actor = this.access.context.getStore();
      if (actor && actor.role !== "admin") {
        const caps = d.capabilities || [
          "detail",
          "live",
          "screenshot",
          ...validActionTypes,
        ];
        d.capabilities = caps.filter((c) =>
          actor.role === "viewer"
            ? ["detail", "live", "screenshot"].includes(c)
            : !["install", "push", "helper-remove", "app-clear", "app-uninstall", "app-export", "app-export-bundle"].includes(c),
        );
      }
    }
    return rows;
  }
  selectRoute(key, independent = false) {
    this.access.require("admin");
    const ds = this.devices(),
      d = ds.find((x) => x.id === key);
    if (!d?.duplicateRoute || d.state !== "device")
      throw Error("เลือกเส้นทางที่ออนไลน์เพื่อตรวจตัวตน");
    if (
      this.access.active.size ||
      this.store.data.jobs.some((j) => j.state === "running")
    )
      throw Error("รอคิวว่างก่อนเปลี่ยนเส้นทาง");
    for (const x of ds.filter((x) =>
      d.routeGroup ? x.routeGroup === d.routeGroup : x.serial === d.serial,
    )) {
      const stored = this.store.data.devices[x.id];
      if (stored && (!independent || x.id === key))
        stored.routeApproved = x.id === key;
    }
    this.store.save();
    this.emit("update");
  }
  linkRoutes(ids, primary) {
    this.access.require("admin");
    if (
      !Array.isArray(ids) ||
      ids.length !== 2 ||
      new Set(ids).size !== 2 ||
      !ids.includes(primary)
    )
      throw Error("เลือกสองเส้นทางและระบุเส้นทางหลัก");
    const rows = ids.map((k) => this.devices().find((d) => d.id === k));
    if (
      rows.some(
        (d) =>
          !d ||
          d.state !== "device" ||
          d.platform?.startsWith("iOS") ||
          d.routeGroup,
      ) ||
      !rows.some((d) => d.source === "DeviceFarmer STF") ||
      this.access.active.size ||
      this.store.data.jobs.some((j) => j.state === "running")
    )
      throw Error("เลือก Android สองเส้นทางที่พร้อมและรอคิวว่าง");
    const group = id();
    for (const d of rows)
      Object.assign(this.store.data.devices[d.id], {
        routeGroup: group,
        routeApproved: d.id === primary,
      });
    this.store.save();
    this.emit("update");
  }
  snapshot() {
    this.videoQaReap();
    const latest = new Map(
      (this.store.data.audit || []).map((e) => [e.deviceId, e]),
    );
    const history = new Map(
      this.store.data.identities.map((i) => [i.id, i.history || []]),
    );
    return {
      devices: this.devices().map((d) => ({
        ...d,
        lastCommand: latest.get(d.id),
        serialHistory: history.get(d.id),
      })),
      groups: this.store.data.groups,
      macros: this.store.data.macros,
      commands: this.store.data.commands || [],
      schedules: this.store.data.schedules,
      videoQaSources: this.store.data.videoQaSources,
      videoQaVideos: this.store.data.videoQaVideos,
      videoQaViewers: this.store.data.videoQaViewers,
      videoQaPlans: this.store.data.videoQaPlans,
      videoQaRuns: this.store.data.videoQaRuns.slice(-20).reverse().map((run) => ({ ...run,
        items: run.items.map(({ binding, ...item }) => item) })),
      videoQaRunsPruned: this.store.data.videoQaRunsPruned,
      videoQaCapabilities: require("./video-qa-adapters.cjs").adapters,
      jobs: this.store.data.jobs.slice(-50).reverse(),
      audit: (this.store.data.audit || []).slice(-100).reverse(),
      events: this.store.data.deviceEvents.slice(-100).reverse(),
      hosts: [
        {
          id: this.agent.hostId,
          name: os.hostname(),
          state: this.agent.lastError ? "error" : "online",
          logStatus: this.diagnosticLog?.status?.() || null,
          error: this.agent.lastError,
          lastSeen: this.agent.lastRefresh,
        },
        ...this.store.data.hosts.map(({ token, ...host }) => ({
          ...host,
          ...this.hostMetrics.get(host.id),
          state: this.remoteErrors.has(host.id)
            ? "error"
            : this.remoteDevices.has(host.id)
              ? "online"
              : "disconnected",
          error: this.remoteErrors.get(host.id) || null,
        })),
      ],
      tools: this.agent.tools,
      settings: { ...this.store.data.settings, sharedMode: !!this.accounts },
      simulator: this.agent.provider instanceof SimProvider,
      diagnosticStatus: this.diagnosticLog?.status?.() || null,
      metrics: {
        ...require("./metrics.cjs").metrics(),
        ...require("./resources.cjs").resources(),
      },
    };
  }
  persistDevices() {
    for (const item of this.devices()) {
      const oldState = this.lastDeviceStates.get(item.id);
      const oldConnection = this.lastDeviceConnections.get(item.id);
      if (oldState !== item.state) {
        this.store.data.deviceEvents.push({
          id: id(),
          deviceId: item.id,
          hostId: item.hostId,
          serial: item.serial,
          from: oldState || null,
          to: item.state,
          at: new Date().toISOString(),
        });
        this.store.data.deviceEvents =
          this.store.data.deviceEvents.slice(-2000);
        this.lastDeviceStates.set(item.id, item.state);
      }
      if (oldState !== item.state || (oldConnection && oldConnection !== item.connectionId))
        this.log("DEVICE_STATE", { deviceId: item.id, hostId: item.hostId,
          connectionId: item.connectionId, outcome: "changed" });
      this.lastDeviceConnections.set(item.id, item.connectionId);
      if (item.state === "disconnected") continue;
      const saved = this.store.data.devices[item.id] || {};
      this.store.data.devices[item.id] = {
        ...saved,
        hostId: item.hostId,
        serial: item.serial,
        usbPath: item.usbPath || null,
        model: item.model,
        platform: item.platform,
        source: item.source,
        providerName: item.providerName,
        deviceName: item.deviceName,
        systemVersion: item.systemVersion,
        lastSeen: item.lastSeen,
      };
    }
    this.store.save();
  }
  async refresh() {
    await Promise.allSettled([this.agent.refresh(), this.pollHosts()]);
    this.persistDevices();
    this.emit("update");
    return this.snapshot();
  }
  async detail(key) {
    const detail = this.devices().find((d) => d.id === key);
    if (detail?.source === "DeviceFarmer STF") return detail;
    const item = this.resolveDevice(key);
    if (item.hostId === this.agent.hostId)
      return this.agent.enrich(item.serial);
    const host = this.store.data.hosts.find((host) => host.id === item.hostId);
    const result = await this.requestHost(host, "POST", "/v1/detail", {
      serial: item.serial,
    });
    const remote = (this.remoteDevices.get(item.hostId) || []).find(
      (device) => device.serial === item.serial,
    );
    if (remote && result.device)
      Object.assign(remote, result.device, { hostId: item.hostId });
    this.emit("update");
    return result.device;
  }
  async requestHost(host, method, pathname, body) {
    if (!host || host.kind === "stf") throw Error("คำขอนี้ต้องใช้ BoxFleet Agent");
    const token = this.remoteTokens.get(host.id);
    if (!token)
      throw new Error(`กรอก token ของโฮสต์ ${host.name} เพื่อเชื่อมต่ออีกครั้ง`);
    const url = new URL(pathname, host.url);
    if (
      url.protocol !== "https:" &&
      !(url.protocol === "http:" && url.hostname === "127.0.0.1")
    )
      throw new Error("Remote agents require HTTPS");
    const response = await this.fetchImpl(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(
        pathname === "/v1/action"
          ? Math.min(
              125000,
              Math.max(
                16000,
                (Number(body?.action?.timeoutMs) || 120000) + 3000,
              ),
            )
          : 15000,
      ),
    });
    const data = pathname.startsWith("/v1/diagnostic?")
      ? await require("./bounded-json.cjs").readBoundedJson(response)
      : await response.json();
    if (!response.ok)
      throw Object.assign(
        new Error(data.error || `Host request failed: ${response.status}`),
        { responded: true, unknown: data.unknown === true },
      );
    return data;
  }
  async pollHosts() {
    await Promise.all(
      this.store.data.hosts.map(async (host) => {
        if (host.kind === "stf") return this.pollStf(host);
        try {
          const result = await this.requestHost(host, "GET", "/v1/devices");
          if (result.protocol !== 2)
            throw Error("Agent คนละรุ่น กรุณาอัปเดต Agent และ Coordinator พร้อมกัน");
          this.hostMetrics.set(host.id, {
            mediaBinding: result.mediaBinding === 1,
            metrics: result.metrics,
            lastSeen: result.at,
            logStatus: result.diagnosticStatus && typeof result.diagnosticStatus === "object" ? {
              writable: result.diagnosticStatus.writable === true,
              writeFailures: Number.isSafeInteger(result.diagnosticStatus.writeFailures) ? result.diagnosticStatus.writeFailures : 0,
              queueDropped: Number.isSafeInteger(result.diagnosticStatus.queueDropped) ? result.diagnosticStatus.queueDropped : 0,
              previousRunIncompleteObserved: result.diagnosticStatus.previousRunIncompleteObserved === true,
            } : null,
          });
          const previous = this.remoteDevices.get(host.id) || [];
          this.remoteDevices.set(
            host.id,
            (result.devices || []).map((item) => {
              const old = previous.find(
                (device) => device.serial === item.serial,
              );
              return { ...(old || {}), ...item, hostId: host.id };
            }),
          );
          this.remoteErrors.delete(host.id);
          if (this.lastHostStates?.get(host.id) !== "online") this.log("HOST_CONNECTION", { hostId: host.id, hostKind: "agent", outcome: "online" });
          this.lastHostStates.set(host.id, "online");
          this.persistDevices();
        } catch (error) {
          if (this.lastHostStates?.get(host.id) !== "offline") this.log("HOST_CONNECTION", { hostId: host.id, hostKind: "agent", outcome: "offline", reasonCode: "connection" });
          this.lastHostStates.set(host.id, "offline");
          this.remoteErrors.set(host.id, error.message);
          this.remoteDevices.set(
            host.id,
            (this.remoteDevices.get(host.id) || []).map((item) => ({
              ...item,
              state: "offline",
              appleTransport: undefined,
            })),
          );
        }
      }),
    );
    this.emit("update");
  }
  attachStf(host, client) {
    this.stf.get(host.id)?.close();
    client.host = host;
    const data = this.store.data;
    data.stfCleanup ||= {};
    client.remember = (deviceId, g, expectedReservation) => {
      if (this.stf.get(host.id) !== client) return;
      if (g)
        data.stfCleanup[deviceId] = {
          hostId: host.id,
          serial: g.serial,
          provider: g.provider,
          channel: g.channel,
          reservation: g.reservation,
          until: g.until,
        };
      else if (
        !expectedReservation ||
        data.stfCleanup[deviceId]?.reservation === expectedReservation
      )
        delete data.stfCleanup[deviceId];
      this.store.save();
    };
    client.recover = async (rows) => {
      for (const [deviceId, g] of Object.entries(data.stfCleanup)) {
        if (
          g.hostId !== host.id ||
          client.grants.has(deviceId) ||
          client.releasing.has(deviceId) ||
          this.access.active.has(deviceId) ||
          this.stf.get(host.id) !== client
        )
          continue;
        const row = rows.find((d) => d.serial === g.serial);
        if (client.matches(g, row)) await client.releaseExact(g);
        else if (!row?.present && g.until > Date.now()) continue;
        if (
          data.stfCleanup[deviceId] !== g ||
          client.grants.has(deviceId) ||
          this.access.active.has(deviceId)
        )
          continue;
        this.access.leases.delete(deviceId);
        client.remember(deviceId, null, g.reservation);
      }
    };
    this.stf.set(host.id, client);
  }
  async pollStf(host) {
    if (this.stfPolling.has(host.id)) return this.stfPolling.get(host.id);
    const client = this.stf.get(host.id);
    const poll = (async () => {
      try {
        if (!client) throw Error("กรอก token ของ STF เพื่อเชื่อมต่ออีกครั้ง");
        client.reap();
        const rows = await client.list();
        if (this.stf.get(host.id) !== client) return;
        this.remoteDevices.set(host.id, rows);
        this.hostMetrics.set(host.id, { lastSeen: new Date().toISOString() });
        this.remoteErrors.delete(host.id);
        if (this.lastHostStates?.get(host.id) !== "online") this.log("HOST_CONNECTION", { hostId: host.id, hostKind: "stf", outcome: "online" });
        this.lastHostStates.set(host.id, "online");
        this.persistDevices();
      } catch (e) {
        if (this.stf.get(host.id) !== client) return;
        if (this.lastHostStates?.get(host.id) !== "offline") this.log("HOST_CONNECTION", { hostId: host.id, hostKind: "stf", outcome: "offline", reasonCode: "connection" });
        this.lastHostStates.set(host.id, "offline");
        this.remoteErrors.set(host.id, e.message);
        if (client) {
          client.routes.clear();
          for (const key of client.grants.keys()) client.drop(key);
        }
        this.remoteDevices.set(
          host.id,
          (this.remoteDevices.get(host.id) || []).map((d) => ({
            ...d,
            state: "offline",
            capabilities: [],
          })),
        );
      }
    })();
    this.stfPolling.set(host.id, poll);
    try {
      await poll;
    } finally {
      this.stfPolling.delete(host.id);
    }
  }
  async testStf({ name, url, token }) {
    this.access.require("admin");
    safeString(name, 80);
    safeString(token, 1024);
    const { Stf, origin } = require("./stf.cjs");
    const client = new Stf(
      { id: id(), kind: "stf", name: name.trim(), url: origin(url) },
      token,
      this.fetchImpl,
    );
    const rows = await client.test();
    return { client, count: rows.filter((d) => d.platform !== "iOS").length };
  }
  async reserve(key, minutes) {
    const feature = minutes === 0 ? "release" : "reservation";
    const actorId = this.access.actor().id;
    try {
      const result = await this.reserveDevice(key, minutes);
      this.log("FEATURE_RESULT", { feature, source: "coordinator", stage: "completed", outcome: "succeeded", deviceId: key, actorId });
      return result;
    } catch (error) {
      this.log("FEATURE_RESULT", { feature, source: "coordinator", outcome: "failed", deviceId: key, actorId,
        reasonCode: error?.unknown ? "connection" : "unknown" });
      throw error;
    }
  }
  async reserveDevice(key, minutes) {
    const d = this.resolveDevice(key);
    if (d.source !== "DeviceFarmer STF")
      return this.access.reserve(key, minutes);
    const client = this.stf.get(d.hostId),
      actor = this.access.check(key);
    if (!client) throw Error("STF ออฟไลน์");
    if (minutes === 0) {
      this.access.reserve(key, 0);
      await client.release(d, actor.id);
    } else
      await this.access.run(
        key,
        d.hostId,
        this.store.data.settings,
        async () => {
          {
            if (client.releasing.has(key)) throw Error("กำลังคืนเครื่อง STF");
            if (client.grant(d, actor.id)) throw Error("มีการจอง STF อยู่แล้ว");
            this.access.reserve(key, minutes);
            try {
              await client.reserve(
                d,
                actor.id,
                this.access.leases.get(key).until,
              );
            } catch (e) {
              this.access.reserve(key, 0);
              throw e;
            }
          }
        },
      );
    await this.pollStf(this.store.data.hosts.find((h) => h.id === d.hostId));
    this.emit("update");
  }
  async addHost({ name, url, token, kind }) {
    if (kind === "stf") {
      const { client } = await this.testStf({ name, url, token });
      if (
        this.store.data.hosts.some(
          (h) => h.kind === "stf" && h.url === client.host.url,
        )
      )
        throw Error("เพิ่มระบบ STF นี้ไว้แล้ว");
      this.attachStf(client.host, client);
      this.store.data.hosts.push(client.host);
      this.store.save();
      await this.pollHosts();
      this.log("HOST_ADDED", { hostId: client.host.id, hostKind: "stf", outcome: "succeeded" });
      return client.host;
    }
    safeString(name, 80);
    safeString(token, 500);
    const parsed = new URL(url);
    if (parsed.username || parsed.password || parsed.search || parsed.hash)
      throw Error("ใช้ URL โฮสต์โดยไม่มีข้อมูลรับรองหรือ query");
    if (
      parsed.protocol !== "https:" &&
      !(parsed.protocol === "http:" && parsed.hostname === "127.0.0.1")
    )
      throw new Error("Remote agent URL must use HTTPS");
    const host = { id: id(), name: name.trim(), url: parsed.toString() };
    this.remoteTokens.set(host.id, token);
    try {
      const status = await this.requestHost(host, "GET", "/v1/devices");
      if (status.protocol !== 2) throw Error("Agent คนละรุ่น กรุณาใช้โปรโตคอล 2");
    } catch (error) {
      this.remoteTokens.delete(host.id);
      throw error;
    }
    this.store.data.hosts.push(host);
    this.store.save();
    await this.pollHosts();
    this.log("HOST_ADDED", { hostId: host.id, hostKind: "agent", outcome: "succeeded" });
    return host;
  }
  async reauthHost({ hostId, token }) {
    safeString(token, 500);
    const host = this.store.data.hosts.find((item) => item.id === hostId);
    if (!host) throw new Error("Host not found");
    if (host.kind === "stf") {
      if (this.stf.get(host.id)?.grants.size)
        throw Error("คืนเครื่องก่อนเปลี่ยนบัญชี STF");
      const { client } = await this.testStf({ ...host, token });
      this.attachStf(host, client);
    } else this.remoteTokens.set(host.id, token);
    await this.pollHosts();
    if (this.remoteErrors.has(host.id))
      throw new Error(this.remoteErrors.get(host.id));
    this.log("HOST_REAUTH", { hostId: host.id, hostKind: host.kind === "stf" ? "stf" : "agent", outcome: "succeeded" });
    return host;
  }
  removeHost(hostId) {
    const existed = this.store.data.hosts.some((host) => host.id === hostId);
    if (
      [...Object.values(this.store.data.stfCleanup || {})].some(
        (g) => g.hostId === hostId && g.until > Date.now(),
      )
    )
      throw Error("คืนเครื่อง STF ก่อนลบโฮสต์");
    this.store.data.hosts = this.store.data.hosts.filter(
      (host) => host.id !== hostId,
    );
    this.stf.get(hostId)?.close();
    this.stf.delete(hostId);
    this.remoteTokens.delete(hostId);
    this.remoteDevices.delete(hostId);
    this.remoteErrors.delete(hostId);
    this.hostMetrics.delete(hostId);
    this.lastHostStates.delete(hostId);
    this.store.save();
    if (existed) this.log("HOST_REMOVED", { hostId, outcome: "succeeded" });
    this.emit("update");
  }
  confirmNew(key) {
    const d = this.devices().find((d) => d.id === key);
    if (d?.duplicateRoute) throw Error("เลือกเส้นทางในหน้ารายละเอียด");
    if (!d?.identityPending) throw Error("เครื่องไม่ได้รอยืนยัน");
    this.store.data.identities.find((i) => i.id === key).confirmed = true;
    this.store.save();
    this.emit("update");
  }
  reconcile(oldId, newId) {
    if (this.store.data.jobs.some((j) => j.state === "running"))
      throw Error("รอให้งานเสร็จก่อนจับคู่ทะเบียน");
    const ds = this.devices(),
      old = ds.find((d) => d.id === oldId),
      next = ds.find((d) => d.id === newId);
    if (
      old?.state !== "disconnected" ||
      next?.state !== "device" ||
      old.hostId !== next.hostId ||
      old.source === "DeviceFarmer STF" ||
      next.source === "DeviceFarmer STF" ||
      (old.platform || "Android") !== (next.platform || "Android") ||
      this.access.active.size
    )
      throw Error("เลือกเครื่องที่ถอดแล้วและเครื่องใหม่บนโฮสต์และระบบเดียวกัน");
    const ident = this.store.data.identities.find((i) => i.id === oldId);
    ident.confirmed = true;
    ident.history = [...(ident.history || []), ident.serial];
    ident.serial = next.serial;
    ident.usbPath = next.usbPath;
    this.store.data.identities = this.store.data.identities.filter(
      (i) => i.id !== newId,
    );
    delete this.store.data.devices[newId];
    Object.assign(this.store.data.devices[oldId], {
      serial: next.serial,
      usbPath: next.usbPath,
    });
    this.persistDevices();
    this.emit("update");
  }
  setDevice({ id: key, name, groupId, tags, location, note, slot }) {
    const item = this.devices().find((device) => device.id === key);
    if (!item) throw new Error("Device not found");
    const current = this.store.data.devices[key] || {
      hostId: item.hostId,
      serial: item.serial,
    };
    if (name !== undefined) current.name = String(name).trim().slice(0, 100);
    if (groupId !== undefined) current.groupId = groupId || null;
    if (tags !== undefined)
      current.tags = Array.isArray(tags)
        ? tags.map((tag) => String(tag).slice(0, 40)).slice(0, 20)
        : [];
    if (location !== undefined)
      current.location = String(location).slice(0, 100);
    if (slot !== undefined) {
      if (slot !== null && (!Number.isInteger(slot) || slot < 1 || slot > 200))
        throw Error("หมายเลขช่องต้องเป็น 1–200");
      if (slot !== null && Object.entries(this.store.data.devices).some(
        ([id, device]) => id !== key && device.slot === slot,
      )) throw Error("หมายเลขช่องนี้ถูกใช้งานแล้ว");
      current.slot = slot;
    }
    if (note !== undefined) current.note = String(note).slice(0, 500);
    this.store.data.devices[key] = current;
    this.store.save();
    this.emit("update");
    return current;
  }
  setGroup({ id: groupId, name }) {
    safeString(name, 80);
    const existing = this.store.data.groups.find(
      (group) => group.id === groupId,
    );
    if (existing) existing.name = name.trim();
    else this.store.data.groups.push({ id: id(), name: name.trim() });
    this.store.save();
    this.emit("update");
    return this.store.data.groups;
  }
  deleteGroup(groupId) {
    this.store.data.groups = this.store.data.groups.filter(
      (group) => group.id !== groupId,
    );
    for (const device of Object.values(this.store.data.devices))
      if (device.groupId === groupId) device.groupId = null;
    this.store.save();
    this.emit("update");
  }
  resolveDevice(key) {
    const item = this.devices().find((device) => device.id === key);
    if (!item || item.state !== "device" || item.identityPending)
      throw new Error(
        `Device ${key} is not ready · ${item?.error || "ตรวจสายหรือการอนุญาตบนโทรศัพท์"}`,
      );
    return item;
  }
  async prepareSlotFiles(root, deviceIds, mediaScan = false) {
    const actor = this.access.require("admin");
    if (!Array.isArray(deviceIds) || !deviceIds.length || deviceIds.length > 200 ||
        new Set(deviceIds).size !== deviceIds.length ||
        deviceIds.some((key) => typeof key !== "string"))
      throw Error("เลือก 1–200 เครื่องโดยไม่ซ้ำ");
    const registry = new Map(this.devices().map((device) => [device.id, device]));
    const targets = await require("./slot-files.cjs").inspect(
      root, deviceIds.map((key) => registry.get(key) || { id: key }), mediaScan === true,
    );
    for (const target of targets)
      if (target.ready) {
        try { this.access.check(target.deviceId); }
        catch (error) { target.ready = false; target.reason = error.message; }
      }
    const token = id();
    this.slotPlans.set(token, { actor: actor.id, until: Date.now() + 300000,
      mediaScan: mediaScan === true, targets });
    for (const [key, value] of this.slotPlans)
      if (value.until <= Date.now()) this.slotPlans.delete(key);
    return { token, targets: targets.map(({ files, ...target }) => ({ ...target,
      files: files.map(({ file, ...info }) => info),
    })) };
  }
  async runSlotFiles(token) {
    const actor = this.access.require("admin");
    const plan = this.slotPlans.get(token);
    this.slotPlans.delete(token);
    if (!plan || plan.actor !== actor.id || plan.until <= Date.now())
      throw Error("แผนไฟล์หมดอายุ เลือกโฟลเดอร์ใหม่");
    if (plan.targets.some((target) => !target.ready || !target.files.length))
      throw Error("มีเครื่องหรือไฟล์ไม่พร้อม ตรวจ preview แล้วเลือกใหม่");
    const registry = new Map(this.devices().map((device) => [device.id, device]));
    for (const target of plan.targets) {
      const current = registry.get(target.deviceId);
      if (!current || current.slot !== target.slot ||
          current.connectionId !== target.connectionId ||
          current.transportId !== target.transportId ||
          current.boxSession !== target.boxSession ||
          current.hostId !== target.hostId ||
          current.state !== "device" || current.identityPending ||
          current.capabilities && !current.capabilities.includes("push"))
        throw Error("ช่องหรือการเชื่อมต่อเปลี่ยน เลือกโฟลเดอร์ใหม่");
      this.access.check(target.deviceId);
    }
    return this.runMacro({ deviceIds: plan.targets.map((target) => target.deviceId) },
      undefined, false, plan);
  }
  preview({ deviceIds, macroId, action, values = {}, variables = {}, planSeed = "" }) {
    if (
      !Array.isArray(deviceIds) ||
      !deviceIds.length ||
      deviceIds.length > 200
    )
      throw Error("เลือก 1–200 เครื่อง");
    const macro = macroId
      ? this.store.data.macros.find((m) => m.id === macroId)
      : null;
    const steps = macroId ? macro?.steps : [action];
    if (
      !steps ||
      !steps.every(
        (s) =>
          s &&
          (validActionTypes.has(s.type) ||
            s.type === "wait" ||
            s.type === "if" ||
            s.type === "loop"),
      )
    )
      throw Error("ตรวจขั้นตอน Macro");
    validateVariables(variables, deviceIds);
    const registry = new Map(this.devices().map((d) => [d.id, d]));
    const role = this.access.actor().role;
    return [...new Set(deviceIds)].map((id) => {
      const d = registry.get(id);
      return {
        id,
        name: d?.name || d?.deviceName || d?.serial,
        source: d?.source,
        hostId: d?.hostId,
        providerName: d?.providerName,
        boxOwner: d?.boxOwner,
        stfOwner: d?.stfOwner,
        route: [
          d?.source,
          d?.providerName ||
            this.store.data.hosts.find((h) => h.id === d?.hostId)?.name ||
            os.hostname(),
          [
            d?.boxOwner && "Box " + d.boxOwner,
            d?.stfOwner && "STF " + d.stfOwner,
          ]
            .filter(Boolean)
            .join(" / ") || "ว่าง",
        ].join(" · "),
        steps: require("./targets.cjs")
          .expand(action?.files ? [{ type: "push", file: action.files[id], mediaScan: action.mediaScan }] : steps, d || {}, variables[id] || {}, {
            speed: macro?.speed || 1,
            planSeed,
          })
          .map((s) => {
            const reason =
              d?.state !== "device"
                ? "เครื่องออฟไลน์"
                : action?.files && (typeof action.files[id] !== "string" || action.slotBindings?.[id] !== d.slot ||
                  action.connectionBindings?.[id] !== d.connectionId)
                  ? "ช่องหรือการเชื่อมต่อเปลี่ยน"
                : d.identityPending
                  ? "รอยืนยันเส้นทาง"
                  : d.reservedByOther
                    ? "ผู้อื่นจองเครื่อง"
                    : role === "viewer"
                      ? "สิทธิ์ดูอย่างเดียว"
                      : role !== "admin" &&
                          ["install", "push", "helper-remove", "app-clear", "app-uninstall", "app-export", "app-export-bundle"].includes(s.type)
                        ? "ต้องเป็นผู้ดูแล"
                        : s.type === "app-export"
                          ? "ใช้ปุ่มส่งออก APK ในหน้ารายละเอียด"
                        : s.type !== "wait" &&
                            d.capabilities &&
                            !d.capabilities.includes(s.type)
                          ? "เครื่องหรือ session ไม่รองรับ"
                          : "";
            return {
              ...s,
              ...(macro?.kind === "script" && s.type !== "wait" ? { timeoutMs: 15000 } : {}),
              ...(!macroId && s.type === "text" && Object.hasOwn(values, id)
                ? { text: String(values[id]) }
                : {}),
              supported: !reason,
              reason,
            };
          }),
      };
    });
  }
  async exportApp(key, pkg, file, connectionId) {
    this.access.require("admin");
    if (this.agent.provider instanceof SimProvider) throw Error("ส่งออก APK ใช้กับ Android จริงเท่านั้น");
    const device = this.resolveDevice(key);
    if (device.hostId !== this.agent.hostId || device.source === "DeviceFarmer STF" || device.platform?.startsWith("iOS"))
      throw Error("ส่งออก APK ได้เฉพาะ Android ที่ต่อกับเครื่องนี้");
    if (typeof file !== "string" || !require("node:path").isAbsolute(file) ||
        require("node:path").extname(file).toLowerCase() !== ".apk")
      throw Error("เลือกไฟล์ปลายทาง .apk");
    return this.action(key, { type: "app-export", package: pkg, file }, { connectionId, trustedExport: true });
  }
  async exportAppBundle(key, pkg, directory, connectionId) {
    this.access.require("admin");
    const bundle = require("./apk-export.cjs");
    if (!bundle.packageName.test(pkg || "")) throw Error("Package ไม่ถูกต้อง");
    const device = this.resolveDevice(key);
    if (device.source === "DeviceFarmer STF" || device.platform?.startsWith("iOS") ||
        device.capabilities && !device.capabilities.includes("app-export-bundle"))
      throw Error("Provider หรือ session นี้ไม่รองรับการส่งออก APK");
    if (device.hostId === this.agent.hostId && this.agent.provider instanceof SimProvider)
      throw Error("ส่งออก APK ใช้กับ Android จริงเท่านั้น");
    if (this.exportInFlight) throw Error("กำลังส่งออก APK อีกงานหนึ่ง รอให้เสร็จก่อน");
    this.exportInFlight = true;
    try {
      const parts = await this.action(key, { type: "app-export-bundle", package: pkg, timeoutMs: 120000 },
        { connectionId, trustedExport: true });
      return await bundle.saveBundle(directory, pkg, parts);
    } finally { this.exportInFlight = false; }
  }
  async action(key, action, context = {}) {
    const diagnosticStart = performance.now();
    if (this.adbRestarting) throw Error("กำลังรีสตาร์ต ADB server");
    if (["app-export", "app-export-bundle"].includes(action?.type) && !context.trustedExport)
      throw Error("ใช้หน้าต่างบันทึก APK เท่านั้น");
    if (["app-clear", "app-uninstall"].includes(action?.type) && !context.trustedAppMutation)
      throw Error("ใช้หน้าต่างยืนยันแอปและเป้าหมายเท่านั้น");
    context = {
      ...context,
      deadline:
        Math.min(context.deadline ?? Infinity, Date.now() +
        Math.max(1000, Math.min(120000, Number(action.timeoutMs) || 120000))),
    };
    const item = this.resolveDevice(key);
    const diagnosticId = context.correlationId || id();
    const diagnostic = { correlationId: diagnosticId, jobId: context.jobId,
      deviceId: key, hostId: item.hostId, connectionId: item.connectionId,
      actorId: this.access.context.getStore()?.id || "desktop", actionType: action.type };
    this.log("COMMAND_RECEIVED", { ...diagnostic, outcome: "started" });
    const stf = this.stf.get(item.hostId);
    const grant = stf?.grant(item, this.access.actor().id);
    const generation = context.generation ?? this.access.generation(key);
    const lease = this.access.leases.get(key);
    const leaseUntil =
      context.leaseUntil ?? (lease?.until > Date.now() ? lease.until : null);
    const checkQueue = () => {
      const currentSlot = context.expectedSlot === undefined
        ? undefined : this.devices().find((device) => device.id === key)?.slot;
      if (
        this.access.generation(key) !== generation ||
        (leaseUntil && leaseUntil <= Date.now()) ||
        (context.expectedSlot !== undefined && currentSlot !== context.expectedSlot) ||
        context.cancelled?.()
      )
        throw Object.assign(Error("ยกเลิกคำสั่งที่รอส่งหลังเปลี่ยนช่อง คืนเครื่อง หรือยกเลิกงาน"), {
          cancelled: true,
        });
      this.access.check(key);
    };
    if (
      item.source === "DeviceFarmer STF" &&
      (!grant ||
        (context.boxSession && context.boxSession !== grant.session) ||
        (context.reservation && context.reservation !== grant.reservation))
    )
      throw Error("ต้องจองเครื่อง STF ใหม่ก่อนส่งคำสั่ง");
    this.log("COMMAND_QUEUED", { ...diagnostic, outcome: "queued" });
    let finishedLogged = false;
    try { return await this.access.run(
      key,
      item.providerName
        ? JSON.stringify([item.hostId, item.providerName])
        : item.hostId,
      this.store.data.settings,
      async (queueMs) => {
        checkQueue();
        const current = this.resolveDevice(key);
        if (
          current.serial !== item.serial ||
          current.connectionId !== item.connectionId ||
          (context.connectionId &&
            context.connectionId !== current.connectionId) ||
          current.transportId !== item.transportId ||
          (context.transportId && context.transportId !== current.transportId)
        )
          throw Error("ปลายทางเปลี่ยน กรุณาตรวจทะเบียนอีกครั้ง");
        const target = context.target;
        if (target) {
          target.queueMs =
            context.enqueuedAt == null
              ? queueMs
              : performance.now() - context.enqueuedAt;
        }
        const correlationId = diagnosticId;
        const event = {
          correlationId,
          at: new Date().toISOString(),
          actor: this.access.actor().id,
          deviceId: key,
          hostId: item.hostId,
          type: action.type,
          state: "running",
        };
        this.store.data.audit.push(event);
        this.store.data.audit = this.store.data.audit.slice(-2000);
        let recordedSend = false;
        const beforeSend = () => {
          checkQueue();
          if (this.resolveDevice(key).connectionId !== current.connectionId)
            throw Error("การเชื่อมต่อเปลี่ยนก่อนส่ง");
          if (context.cancelled?.())
            throw Object.assign(Error("ยกเลิกก่อนส่ง"), { cancelled: true });
          if (event.sentAt) return;
          if (Date.now() >= context.deadline) throw Error("หมดเวลาก่อนส่งคำสั่ง");
          event.sentAt = new Date().toISOString();
          if (target) {
            target.sentAt = event.sentAt;
            target.dispatchState = "sending";
          }
          if (context.entry) {
            context.entry.sentAt = event.sentAt;
            context.entry.state = "sending";
          }
          try {
            this.store.save();
            recordedSend = true;
            this.log("COMMAND_SENDING", { ...diagnostic, outcome: "sending", durationMs: Math.round(performance.now() - diagnosticStart) });
          } catch {
            delete event.sentAt;
            if (target) {
              delete target.sentAt;
              target.dispatchState = "failed";
            }
            if (context.entry) delete context.entry.sentAt;
            throw Error("เขียนประวัติไม่ได้ ยังไม่ได้ส่งคำสั่ง");
          }
        };
        let result, failure;
        const execute = async (action) => {
          if (stf) {
            if (["install", "push", "helper-remove", "app-clear", "app-uninstall", "app-export", "app-export-bundle"].includes(action.type))
              this.access.require("admin");
            if (
              this.stf.get(item.hostId) !== stf ||
              stf.grant(current, this.access.check(key).id) !== grant
            )
              throw Error("สิทธิ์การจอง STF เปลี่ยนระหว่างเข้าคิว");
            result = await stf.action(
              current,
              grant,
              action,
              () => {
                checkQueue();
                if (
                  this.access.check(key).id !== grant.actor ||
                  stf.grant(current, grant.actor) !== grant ||
                  context.cancelled?.()
                )
                  throw Error("ยกเลิกก่อนส่งไป STF");
              },
              beforeSend,
            );
          } else
            result = await this.dispatch(
              current,
              action,
              correlationId,
              beforeSend,
            );
        };
        try {
          if (transfer.isFileAction(action) && action.asset) {
            this.access.require("admin");
            await transfer.verified(action, execute);
            if (target) target.asset = action.asset;
          } else await execute(action);
          event.state = "succeeded";
          if (stf && ["push", "install"].includes(action.type))
            event.result = String(result).slice(0, 500);
        } catch (error) {
          failure =
            error.unknown && !recordedSend
              ? Error("ขาดการยืนยันก่อนส่งคำสั่ง", { cause: error })
              : error;
          event.state = failure.cancelled
            ? "cancelled"
            : failure.unknown
              ? "unknown"
              : "failed";
        }
        if (target) target.dispatchState = event.state;
        if (context.record) {
          context.record.state = event.state;
          context.entry.state = event.state;
          context.entry.finishedAt = new Date().toISOString();
        }
        event.finishedAt = new Date().toISOString();
        try {
          this.store.save();
        } catch {
          event.state = recordedSend ? "unknown" : "failed";
          if (context.record)
            context.record.state = context.entry.state = event.state;
          if (target) target.dispatchState = event.state;
          failure = Object.assign(
            Error(
              recordedSend
                ? "บันทึกผลคำสั่งไม่ได้ กรุณาตรวจเครื่องก่อนส่งซ้ำ"
                : "เขียนประวัติไม่ได้ ยังไม่ได้ส่งคำสั่ง",
            ),
            { unknown: recordedSend },
          );
        }
        this.emit("update");
        this.log("COMMAND_FINISHED", { ...diagnostic, outcome: event.state,
          reasonCode: ["failed", "unknown"].includes(event.state) ? "unknown" : undefined,
          durationMs: Math.round(performance.now() - diagnosticStart) });
        finishedLogged = true;
        if (failure) throw failure;
        return result;
      },
      context,
    ); } catch (error) {
      if (!finishedLogged) this.log("COMMAND_FINISHED", { ...diagnostic,
        outcome: error.cancelled ? "cancelled" : error.unknown ? "unknown" : "failed",
        reasonCode: error.cancelled ? undefined : "validation",
        durationMs: Math.round(performance.now() - diagnosticStart) });
      throw error;
    }
  }
  async dispatch(item, action, correlationId, beforeSend = () => {}) {
    if (!action || !validActionTypes.has(action.type))
      throw new Error("Unsupported action");
    if (["install", "push", "helper-remove", "app-clear", "app-uninstall", "app-export", "app-export-bundle"].includes(action.type))
      this.access.require("admin");
    if (item.hostId === this.agent.hostId)
      return this.agent.action(
        item.serial,
        action,
        item.transportId,
        item.connectionId,
        beforeSend,
      );
    const host = this.store.data.hosts.find((host) => host.id === item.hostId);
    if (!host) throw new Error("Host not found");
    const payload = {
      serial: item.serial,
      transportId: item.transportId,
      connectionId: item.connectionId,
      action,
      correlationId,
    };
    if (["push", "install"].includes(action.type)) {
      payload.asset = await require("./transfer.cjs").pack(action.file);
      payload.action = { type: action.type, ...(action.type === "push" ? { mediaScan: action.mediaScan === true } : {}) };
    }
    beforeSend();
    try {
      const reply = await this.requestHost(host, "POST", "/v1/action", payload);
      return reply?.result ?? reply;
    } catch (error) {
      if (!error.responded || error.unknown) error.unknown = true;
      throw error;
    }
  }
  async screenshot(key, expected) {
    const item = this.resolveDevice(key);
    if (
      expected &&
      (expected.connectionId !== item.connectionId ||
        expected.hostId !== item.hostId)
    )
      throw Error("เส้นทางเดิมเปลี่ยนแล้ว");
    if (item.source === "DeviceFarmer STF") {
      const stf = this.stf.get(item.hostId),
        grant = stf?.grant(item, this.access.actor().id);
      if (
        !grant ||
        (expected &&
          (grant.reservation !== expected.reservation ||
            grant.actor !== this.access.actor().id))
      )
        throw Error("จองเครื่อง STF ก่อนเปิดภาพ");
      const handle = await stf.open(item, grant);
      try {
        const deadline = Date.now() + 8000;
        while (Date.now() < deadline) {
          const frame = await stf.read(handle, 0, grant);
          if (frame.image) return frame.image;
          await sleep(150);
        }
        throw Error("ยังไม่ได้รับเฟรมจาก STF");
      } finally {
        stf.stop(handle);
      }
    }
    if (item.hostId === this.agent.hostId)
      return this.agent.screenshot(item.serial, item.connectionId);
    const host = this.store.data.hosts.find((host) => host.id === item.hostId);
    return (
      await this.requestHost(host, "POST", "/v1/screenshot", {
        serial: item.serial,
        connectionId: item.connectionId,
        ...(expected?.videoQa ? { videoQa: true, correlationId: expected.correlationId } : {}),
      })
    ).image;
  }
  async media(input) {
    if (!["open", "stop"].includes(input?.op)) return this.mediaOperation(input);
    const feature = input.op === "open" ? "live_open" : "live_stop";
    const deviceId = input.deviceId || this.mediaRoutes.get(input.handle)?.deviceId;
    const correlationId = id();
    try {
      const result = await this.mediaOperation({ ...input, correlationId });
      this.log("FEATURE_RESULT", { feature, source: "coordinator", stage: "completed", outcome: "succeeded", deviceId, correlationId,
        actorId: this.access.actor().id });
      return result;
    } catch (error) {
      this.log("FEATURE_RESULT", { feature, source: "coordinator", outcome: "failed", deviceId, correlationId,
        actorId: this.access.actor().id, reasonCode: error?.unknown ? "connection" : "unknown" });
      throw error;
    }
  }
  async mediaOperation(input) {
    if (input.op === "open") {
      if (this.adbRestarting) throw Error("กำลังรีสตาร์ต ADB server");
      const actor = this.access.actor().id;
      for (const [key, old] of this.mediaRoutes)
        if (Date.now() - old.lastRead > 30000) this.mediaRoutes.delete(key);
      if (this.pendingMediaOpens + this.mediaRoutes.size >= 8)
        throw Error("ครบจำนวนจอสดรวม 8 จอแล้ว");
      this.pendingMediaOpens++;
      try {
        const d = this.resolveDevice(input.deviceId);
        if (input.profile?.fps === 60 && !d.capabilities?.includes("fps-60"))
          throw Error("เส้นทางนี้ยังไม่พิสูจน์ 60 fps");
        const host = this.store.data.hosts.find((h) => h.id === d.hostId);
        const stf = this.stf.get(d.hostId);
        const grant = stf?.grant(d, this.access.actor().id);
        if (host && !stf && !this.hostMetrics.get(host.id)?.mediaBinding)
          throw Error("อัปเดต BoxFleet Agent เป็นรุ่นที่รองรับการยืนยันเครื่องก่อนเปิดจอ");
        if (
          (input.connectionId && input.connectionId !== d.connectionId) ||
          (input.boxSession && input.boxSession !== grant?.session)
        )
          throw Error("เส้นทางของภาพเปลี่ยนแล้ว");
        const session = stf
          ? { id: await stf.open(d, grant, input.profile) }
          : host
            ? await this.requestHost(host, "POST", "/v1/media", {
                op: "open",
                correlationId: input.correlationId,
                serial: d.serial,
                connectionId: d.connectionId,
                transportId: d.transportId,
                profile: input.profile,
              })
            : this.agent.media.open(
                d.serial,
                input.profile,
                d.connectionId,
                d.transportId,
              );
        const handle = id();
        this.mediaRoutes.set(handle, {
          lastRead: Date.now(),
          host,
          stf,
          grant,
          id: session.id,
          deviceId: d.id,
          actor,
        });
        return { handle };
      } finally {
        this.pendingMediaOpens--;
      }
    }
    const route = this.mediaRoutes.get(input.handle);
    if (!route || route.actor !== this.access.actor().id)
      throw Error("ปิดจอสดแล้ว");
    if (!["read", "stop"].includes(input.op)) throw Error("คำขอจอสดไม่ถูกต้อง");
    route.lastRead = Date.now();
    if (input.op === "stop") this.mediaRoutes.delete(input.handle);
    if (route.stf) {
      if (input.op === "stop") {
        route.stf.stop(route.id);
        return {};
      }
      return route.stf.read(route.id, input.after, route.grant);
    }
    if (route.host) {
      try {
        const frame = await this.requestHost(route.host, "POST", "/v1/media", {
          op: input.op,
          ...(input.op === "stop" ? { correlationId: input.correlationId } : {}),
          id: route.id,
          after: input.after,
        });
        route.networkFailureAt = undefined;
        return frame;
      } catch (error) {
        if (
          input.op !== "read" ||
          error.responded ||
          !["TypeError", "TimeoutError", "AbortError"].includes(error.name)
        )
          throw error;
        route.networkFailureAt ??= Date.now();
        if (Date.now() - route.networkFailureAt > 20000)
          throw Error("ติดต่อ Agent ไม่ได้ กรุณาเปิดจออีกครั้ง", { cause: error });
        return {
          image: null,
          sequence: input.after,
          time: null,
          networkDelayed: true,
        };
      }
    }
    if (input.op === "read")
      return this.agent.media.read(route.id, input.after);
    this.agent.media.stop(route.id);
    return {};
  }
  async probe60(key, connectionId) {
    this.access.require("operator");
    const device = this.resolveDevice(key);
    this.access.check(key);
    if (device.connectionId !== connectionId || device.source === "DeviceFarmer STF" ||
        device.platform?.startsWith("iOS") || !device.capabilities?.includes("screenshot"))
      throw Error("Provider หรือการเชื่อมต่อนี้ตรวจ 60 fps ไม่ได้");
    if (device.hostId === this.agent.hostId)
      return this.agent.media.probe60(device.serial, device.connectionId, device.transportId);
    const host = this.store.data.hosts.find((item) => item.id === device.hostId);
    if (!host || !this.hostMetrics.get(host.id)?.mediaBinding)
      throw Error("Agent นี้ยังไม่รองรับการตรวจเฟรม");
    const result = await this.requestHost(host, "POST", "/v1/media", { op: "probe60",
      serial: device.serial, connectionId: device.connectionId, transportId: device.transportId });
    await this.pollHosts();
    return result;
  }
  async openMirror(key) {
    if (this.accounts) throw Error("ใช้จอในแอปเพื่อให้ตรวจสิทธิ์ก่อนทุกคำสั่ง");
    this.access.check(key);
    const item = this.resolveDevice(key);
    if (item.hostId !== this.agent.hostId)
      throw new Error(
        "Focused live window is available for local devices only; remote hosts currently provide snapshots.",
      );
    return this.agent.openMirror(item.serial);
  }
  stopMirror(key) {
    const item = this.devices().find((device) => device.id === key);
    if (!item || item.hostId !== this.agent.hostId) return { stopped: false };
    return this.agent.stopMirror(item.serial);
  }
  async startRecording(key, file, connectionId) {
    const actor = this.access.check(key);
    const item = this.resolveDevice(key);
    if (!connectionId || item.connectionId !== connectionId)
      throw Error("การเชื่อมต่อเปลี่ยนแล้ว");
    if (item.hostId !== this.agent.hostId || item.platform?.startsWith("iOS") ||
        item.source === "DeviceFarmer STF")
      throw new Error("Recording currently supports local devices only");
    if (this.recordingBindings.has(key)) throw Error("เครื่องนี้กำลังบันทึกวิดีโอแล้ว");
    const generation = this.access.generation(key);
    const binding = { serial: item.serial, connectionId, actorId: actor.id, starting: true };
    this.recordingBindings.set(key, binding);
    try {
      const result = await this.agent.startRecording(item.serial, file);
      const current = this.devices().find((device) => device.id === key);
      let stillAllowed = false;
      try {
        stillAllowed = this.recordingBindings.get(key) === binding &&
          this.access.generation(key) === generation &&
          this.access.check(key).id === actor.id;
      } catch { /* The session or lease changed during startup. */ }
      if (!stillAllowed || current?.connectionId !== connectionId) {
        await Promise.resolve().then(() => this.agent.stopRecording(item.serial)).catch(() => {});
        throw Error("การเชื่อมต่อหรือสิทธิ์เปลี่ยนระหว่างเริ่มบันทึก");
      }
      binding.starting = false;
      return result;
    } catch (error) {
      this.recordingBindings.delete(key);
      throw error;
    }
  }
  async stopRecording(key) {
    const actor = this.access.require("operator");
    const binding = this.recordingBindings.get(key);
    if (!binding) return { recording: false, exists: false, unknown: true };
    if (binding.starting) throw Error("กำลังเริ่มบันทึกวิดีโอ");
    if (binding.actorId !== actor.id) throw Error("session ของผู้เริ่มบันทึกเปลี่ยนแล้ว");
    this.recordingBindings.delete(key);
    const result = await this.agent.stopRecording(binding.serial);
    const current = this.devices().find((device) => device.id === key);
    return { ...result, unknown: result.unknown || current?.connectionId !== binding.connectionId };
  }
  async batch(
    {
      deviceIds,
      action,
      concurrency,
      values = {},
      delayMs = 0,
      timeoutMs = 15000,
    },
    previous,
  ) {
    if (this.adbRestarting) throw Error("กำลังรีสตาร์ต ADB server");
    if (
      !Array.isArray(deviceIds) ||
      !deviceIds.length ||
      deviceIds.length > 200
    )
      throw new Error("Select 1–200 devices");
    if (!action || !validActionTypes.has(action.type))
      throw new Error("Unsupported action");
    if (["app-export", "app-export-bundle"].includes(action.type)) throw Error("ใช้หน้าต่างบันทึก APK เท่านั้น");
    if (["app-clear", "app-uninstall"].includes(action.type)) throw Error("ใช้หน้าต่างยืนยันแอปและเป้าหมายเท่านั้น");
    if (action.files && (action.type !== "push" || typeof action.files !== "object" || Array.isArray(action.files)))
      throw Error("แผนไฟล์รายเครื่องไม่ถูกต้อง");
    const enqueuedAt = performance.now();
    const unique = [...new Set(deviceIds)];
    this.videoQaAssertNoActive(unique);

    const limit = Math.min(
      Math.max(
        Number(concurrency) || this.store.data.settings.maxConcurrent || 8,
        1,
      ),
      32,
    );
    const delay = Math.min(Math.max(Number(delayMs) || 0, 0), 60000);
    const targetMap = new Map(this.devices().map((d) => [d.id, d]));
    if (action.files) {
      this.access.require("admin");
      if (Object.keys(action.files).length !== unique.length ||
          unique.some((key) => typeof action.files[key] !== "string" ||
            !Number.isInteger(targetMap.get(key)?.slot) ||
            action.slotBindings?.[key] !== targetMap.get(key)?.slot ||
            action.connectionBindings?.[key] !== targetMap.get(key)?.connectionId))
        throw Error("ไฟล์ ช่อง หรือการเชื่อมต่อไม่ตรงกับแผนที่ยืนยัน");
    }
    const job = {
      id: id(),
      action,
      values,
      options: { delayMs, timeoutMs, concurrency: limit },
      createdAt: new Date().toISOString(),
      state: "running",
      actor: this.access.require("operator").id,
      targets: unique.map((key) => {
        const d = targetMap.get(key);
        return {
          deviceId: key,
          correlationId: id(),
          generation: this.access.generation(key),
          leaseUntil: d?.boxOwner ? this.access.leases.get(key)?.until : null,
          source: d?.source,
          hostId: d?.hostId,
          providerName: d?.providerName,
          reservation: this.stf.get(d?.hostId)?.grant(d, this.access.actor().id)
            ?.reservation,
          readyAtSubmission:
            d?.state === "device" &&
            !d.identityPending &&
            (d.source !== "DeviceFarmer STF" ||
              d.capabilities.includes(action.type)),
          transportId: d?.transportId,
          connectionId: d?.connectionId,
          state: "queued",
        };
      }),
    };
    if (action.files) {
      for (const target of job.targets)
        target.asset = await transfer.pin(
          { type: "push", file: action.files[target.deviceId] },
          previous?.targets.find((old) => old.deviceId === target.deviceId)?.asset ||
            action.expectedAssets?.[target.deviceId],
        );
    } else if (transfer.isFileAction(action)) {
      this.access.require("admin");
      if (previous && !previous.action.asset)
        throw Error("งานรุ่นเดิมไม่มี SHA-256 ให้เลือกไฟล์แล้วสร้างงานใหม่");
      action = {
        ...action,
        asset: await transfer.pin(action, previous?.action.asset),
      };
    }
    job.action = action;
    if (action.asset)
      for (const target of job.targets) target.asset = action.asset;
    journal.registerJob(this.store, job, previous);
    this.log("JOB_STATE", { jobId: job.id, actorId: job.actor, actionType: action.type, outcome: "queued", count: job.targets.length });
    this.emit("update");
    let index = 0;
    const worker = async () => {
      while (index < job.targets.length) {
        const target = job.targets[index++];
        if (this.jobCancels.has(job.id)) {
          target.state = "cancelled";
          continue;
        }
        target.state = "running";
        this.emit("update");
        try {
          if (!target.readyAtSubmission)
            throw Error("เครื่องไม่พร้อมเมื่อเริ่มงาน ตรวจเป้าหมายแล้วส่งใหม่");
          const command = require("./targets.cjs").resolveStep(
            action.files ? { type: "push", file: action.files[target.deviceId], asset: target.asset, mediaScan: action.mediaScan } : action,
            this.resolveDevice(target.deviceId),
          );
          command.timeoutMs = Math.max(
            1000,
            Math.min(120000, Number(timeoutMs) || 15000),
          );
          if (command.type === "text" && Object.hasOwn(values, target.deviceId))
            command.text = String(values[target.deviceId]);
          const result = await this.action(target.deviceId, command, {
            ...target,
            jobId: job.id,
            target,
            enqueuedAt,
            cancelled: () => this.jobCancels.has(job.id),
          });
          target.state = "succeeded";
          target.result = String(result || "").slice(0, 500);
        } catch (error) {
          target.state = error.cancelled
            ? "cancelled"
            : error.unknown
              ? "unknown"
              : "failed";
          target.error = error.message;
          if (!error.cancelled)
            await require("./evidence.cjs").captureFailure(this, job, target);
        }
        target.finishedAt = new Date().toISOString();
        this.store.save();
        this.emit("update");
        if (delay) await sleep(delay);
      }
    };
    this.runWorkers(job, Math.min(limit, unique.length), worker)
      .then(() => {
        job.state = this.jobCancels.has(job.id)
          ? "cancelled"
          : job.targets.some((item) =>
                ["unknown", "failed"].includes(item.state),
              )
            ? "completed-with-errors"
            : "completed";
        job.finishedAt = new Date().toISOString();
        this.jobCancels.delete(job.id);
        this.store.save();
        this.log("JOB_STATE", { jobId: job.id, outcome: job.state === "cancelled" ? "cancelled" : job.targets.some((target) => target.state === "unknown") ? "unknown" : job.state === "completed-with-errors" ? "failed" : "succeeded", count: job.targets.length,
          durationMs: Math.max(0, Date.now() - Date.parse(job.createdAt)) });
        this.emit("update");
      })
      .catch((error) => {
        this.jobCancels.delete(job.id);
        this.jobCancels.delete(job.id);
        job.state = "failed";
        job.error = error.message;
        for (const target of job.targets)
          if (target.state === "running" || target.state === "queued") {
            target.state = journal.interrupted(target);
          }
        try {
          this.store.save();
        } catch {
          job.error = "พื้นที่จัดเก็บไม่พร้อม ตรวจอุปกรณ์ก่อนส่งซ้ำ";
        }
        this.log("JOB_STATE", { jobId: job.id, outcome: "failed", reasonCode: "unknown" });
        this.emit("update");
      });
    return { id: job.id };
  }
  async runWorkers(job, count, worker) {
    const workers = Array.from({ length: count }, async () => {
      try {
        await worker();
      } catch (error) {
        this.jobCancels.add(job.id);
        this.releasePaused(job.id);
        this.access.wake();
        throw error;
      }
    });
    const failed = (await Promise.allSettled(workers)).find(
      (r) => r.status === "rejected",
    );
    if (failed) throw failed.reason;
  }
  checkJobOwner(job) {
    const actor = this.access.require("operator");
    if (this.accounts && actor.role !== "admin" && job.actor !== actor.id)
      throw Error("จัดการได้เฉพาะงานของตนเอง");
  }
  cancelJob(jobId) {
    const job = this.store.data.jobs.find((item) => item.id === jobId);
    if (!job || job.state !== "running")
      throw new Error("Running job not found");
    this.checkJobOwner(job);
    this.jobCancels.add(jobId);
    this.log("JOB_CANCEL_REQUESTED", { jobId, outcome: "started", actorId: this.access.actor().id });
    this.releasePaused(jobId);
    this.access.wake();
    this.emit("update");
  }
  releasePaused(jobId) {
    const pause = this.jobPauses.get(jobId);
    this.jobPauses.delete(jobId);
    pause?.resolve();
  }
  pauseJob(jobId) {
    const job = this.store.data.jobs.find((item) => item.id === jobId);
    if (!job || job.state !== "running" || !["macro", "slot-files"].includes(job.action.type))
      throw Error("ไม่พบงานรายขั้นที่กำลังทำ");
    this.checkJobOwner(job);
    if (this.jobPauses.has(jobId)) return;
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    this.jobPauses.set(jobId, { promise, resolve });
    job.paused = true;
    this.store.save();
    this.log("JOB_PAUSED", { jobId, outcome: "stopped", actorId: this.access.actor().id });
    this.emit("update");
  }
  resumeJob(jobId) {
    const job = this.store.data.jobs.find((item) => item.id === jobId);
    if (!job || job.state !== "running" || !["macro", "slot-files"].includes(job.action.type))
      throw Error("ไม่พบงานรายขั้นที่กำลังทำ");
    this.checkJobOwner(job);
    delete job.paused;
    this.store.save();
    this.log("JOB_RESUMED", { jobId, outcome: "started", actorId: this.access.actor().id });
    this.releasePaused(jobId);
    this.emit("update");
  }
  async retryFailed(input) {
    const jobId = typeof input === "string" ? input : input.id;
    const previous = this.store.data.jobs.find((item) => item.id === jobId);
    if (!previous || previous.state === "running")
      throw new Error("Finished job not found");
    this.checkJobOwner(previous);
    const deviceIds = previous.targets
      .filter(
        (target) =>
          !target.retryJobId &&
          (target.state === "failed" ||
            (input.confirmUnknown === true &&
              input.ids?.includes(target.deviceId) &&
              target.state === "unknown" &&
              (!target.steps || input.step === target.step))) &&
          (!input.ids || input.ids.includes(target.deviceId)),
      )
      .map((target) => target.deviceId);
    if (!deviceIds.length)
      throw new Error("No failed or unknown targets to retry");
    if (
      previous.action.type === "macro" &&
      this.store.data.macros.find((m) => m.id === previous.action.macroId)
        ?.version !== previous.action.version
    )
      throw Error("Macro เปลี่ยนรุ่นแล้ว กรุณาตรวจขั้นตอนก่อนรันใหม่");
    let result;
    if (previous.action.type === "slot-files")
      result = await this.runMacro({ deviceIds }, previous, false, { mediaScan: previous.action.mediaScan, targets: [] });
    else if (previous.action.type === "macro")
      result = await this.runMacro(
        { macroId: previous.action.macroId, deviceIds },
        previous,
        input.restart === true,
      );
    else {
    const retryAction = previous.action.files
      ? {
          ...previous.action,
          ...Object.fromEntries(["files", "slotBindings", "connectionBindings", "expectedAssets"].map((field) =>
            [field, Object.fromEntries(deviceIds.map((key) => [key, previous.action[field]?.[key]]))],
          )),
        }
      : previous.action;
    result = await this.batch(
      {
        deviceIds,
        action: retryAction,
        values: previous.values,
        ...previous.options,
      },
      previous,
    );
    }
    this.log("JOB_RETRY", { jobId: result.id, outcome: "queued", actorId: this.access.actor().id, count: deviceIds.length });
    return result;
  }
  saveMacro({ id: macroId, name, steps, retryCount = 0, speed = 1, kind }) {
    const editor = this.access.require("operator");
    const stored = this.store.data.macros.find((m) => m.id === macroId);
    if (kind && kind !== "script") throw Error("ชนิด Macro ไม่ถูกต้อง");
    const isScript = stored?.kind === "script" || kind === "script";
    if (isScript) {
      if (speed !== 1 || retryCount !== 0) throw Error("สคริปต์ใช้ความเร็ว 1 และไม่ส่งซ้ำอัตโนมัติ");
      steps = require("./script.cjs").compileScript(steps);
    }
    if (
      this.accounts &&
      editor.role !== "admin" &&
      stored &&
      stored.actor !== editor.id
    )
      throw Error("แก้ไขได้เฉพาะ Macro ของตนเอง");
    const validateSteps = (steps, depth = 0) => {
      if (depth > 6 || !Array.isArray(steps) || steps.length > 100)
        throw Error("ขั้นตอน Macro ไม่ถูกต้อง");
      for (const step of steps) {
        if (step.type === "if") {
          if (
            !["platform", "model", "location", "serial", "state"].includes(
              step.field,
            ) ||
            typeof step.equals !== "string"
          )
            throw Error("เงื่อนไขไม่ถูกต้อง");
          validateSteps(step.then, depth + 1);
          validateSteps(step.else || [], depth + 1);
        } else if (step.type === "loop") {
          if (!Number.isInteger(step.times) || step.times < 1 || step.times > 20)
            throw Error("วนซ้ำได้ 1–20 รอบ");
          validateSteps(step.steps, depth + 1);
        } else if (step.type === "wait") {
          const min = step.minMs ?? step.ms;
          const max = step.maxMs ?? step.ms;
          if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < min || max > 60000)
            throw Error("รอได้ 0–60000 ms");
        } else if (["app-export", "app-export-bundle", "app-clear", "app-uninstall"].includes(step.type))
          throw Error("จัดการแอปนี้จากหน้ารายละเอียดเท่านั้น");
        else if (!validActionTypes.has(step.type))
          throw Error("ไม่รองรับขั้นตอนนี้");
        else if (["install", "push", "helper-remove", "app-clear", "app-uninstall"].includes(step.type))
          this.access.require("admin");
      }
    };
    validateSteps(steps);
    const maxExpanded = (items) => items.reduce((count, step) =>
      count + (step.type === "if"
        ? Math.max(maxExpanded(step.then), maxExpanded(step.else || []))
        : step.type === "loop"
          ? step.times * maxExpanded(step.steps)
          : 1), 0);
    if (maxExpanded(steps) > 100) throw Error("Macro เกิน 100 ขั้นตอนหลังขยาย");
    safeString(name, 100);
    if (!Number.isFinite(speed) || speed < 0.25 || speed > 4)
      throw Error("ความเร็ว Macro ต้องอยู่ระหว่าง 0.25–4");
    if (!Array.isArray(steps) || !steps.length || steps.length > 100)
      throw new Error("Macro needs 1–100 steps");
    const clean = steps.map((step) => {
      if (step.type === "wait")
        return step.minMs !== undefined
          ? { type: "wait", minMs: step.minMs, maxMs: step.maxMs }
          : { type: "wait", ms: step.ms };
      if (["if", "loop"].includes(step.type)) return structuredClone(step);
      if (!validActionTypes.has(step.type))
        throw new Error(`Invalid macro step: ${step.type}`);
      return { ...step };
    });
    const existing = this.store.data.macros.find(
      (macro) => macro.id === macroId,
    );
    if (existing) {
      existing.history = [
        ...(existing.history || []),
        { version: existing.version, steps: existing.steps },
      ];
      existing.name = name.trim();
      existing.retryCount = retryCount;
      existing.speed = speed;
      if (isScript) existing.kind = "script";
      existing.steps = clean;
      existing.version++;
    } else
      this.store.data.macros.push({
        actor: editor.id,
        id: id(),
        name: name.trim(),
        steps: clean,
        retryCount,
        speed,
        ...(isScript ? { kind: "script" } : {}),
        version: 1,
      });
    this.store.save();
    this.emit("update");
    return this.store.data.macros;
  }
  deleteMacro(macroId) {
    this.store.data.macros = this.store.data.macros.filter(
      (macro) => macro.id !== macroId,
    );
    this.store.data.schedules = this.store.data.schedules.filter(
      (schedule) => schedule.macroId !== macroId,
    );
    this.store.save();
    this.emit("update");
  }
  saveScript({ id: scriptId, name, steps }) {
    if (scriptId && this.store.data.macros.find((m) => m.id === scriptId)?.kind !== "script")
      throw Error("แก้ไขได้เฉพาะสคริปต์");
    const before = new Set(this.store.data.macros.map((m) => m.id));
    this.saveMacro({ id: scriptId, name, steps, retryCount: 0, speed: 1, kind: "script" });
    const script = scriptId
      ? this.store.data.macros.find((m) => m.id === scriptId)
      : this.store.data.macros.find((m) => !before.has(m.id));
    return script;
  }
  runScript({ scriptId, deviceIds, variables, planSeed, maxRuntimeMs }) {
    if (this.store.data.macros.find((m) => m.id === scriptId)?.kind !== "script")
      throw Error("ไม่พบสคริปต์ที่บันทึก");
    return this.runMacro({ macroId: scriptId, deviceIds, variables, planSeed, maxRuntimeMs });
  }
  saveCommand({ name, action }) {
    const actor = this.access.require("operator");
    safeString(name, 100);
    if ((this.store.data.commands || []).length >= 100)
      throw Error("คลังคำสั่งเต็ม 100 รายการ");
    const clean = require("./commands.cjs").validateCommand(action);
    const command = { id: id(), actor: actor.id, name: name.trim(), action: clean };
    this.store.data.commands ||= [];
    this.store.data.commands.push(command);
    this.store.save();
    this.emit("update");
    return command;
  }
  deleteCommand(commandId) {
    const actor = this.access.require("operator");
    const command = this.store.data.commands?.find((c) => c.id === commandId);
    if (!command) throw Error("ไม่พบคำสั่ง");
    if (this.accounts && actor.role !== "admin" && command.actor !== actor.id)
      throw Error("ลบได้เฉพาะคำสั่งของตนเอง");
    this.store.data.commands = this.store.data.commands.filter((c) => c.id !== commandId);
    this.store.save();
    this.emit("update");
  }
  async runMacro({ macroId, deviceIds, variables = {}, planSeed, maxRuntimeMs }, previous, restart = false, slotPlan = null) {
    if (this.adbRestarting) throw Error("กำลังรีสตาร์ต ADB server");
    const isSlotFiles = !!slotPlan;
    const macro = isSlotFiles
      ? { steps: [], version: 1, retryCount: 0, speed: 1 }
      : this.store.data.macros.find((item) => item.id === macroId);
    if (!macro) throw new Error("Macro not found");
    if (macro.kind === "script") require("./script.cjs").compileScript(macro.steps);
    if (
      !Array.isArray(deviceIds) ||
      !deviceIds.length ||
      deviceIds.length > 200
    )
      throw new Error("Select devices");
    validateVariables(variables, deviceIds);
    this.videoQaAssertNoActive(deviceIds);
    const steps = structuredClone(macro.steps);
    if (macro.kind === "script")
      for (const step of steps) if (step.type !== "wait") step.timeoutMs = 15000;
    planSeed ||= id();
    const deviceMap = new Map(this.devices().map((d) => [d.id, d]));
    const retryCount = Math.min(3, Math.max(0, Number(macro.retryCount) || 0));
    const scriptRuntimeMs = macro.kind === "script"
      ? Math.min(180000, Math.max(1, Number(maxRuntimeMs ?? previous?.maxRuntimeMs ?? 180000))) : null;
    if (macro.kind === "script" && !Number.isInteger(scriptRuntimeMs))
      throw Error("เวลาสคริปต์ไม่ถูกต้อง");
    const scriptDeadline = scriptRuntimeMs ? Date.now() + scriptRuntimeMs : null;
    const job = {
      actor: this.access.require("operator").id,
      id: id(),
      action: isSlotFiles
        ? { type: "slot-files", mediaScan: slotPlan.mediaScan === true }
        : { type: "macro", macroId, version: macro.version },
      createdAt: new Date().toISOString(),
      ...(scriptRuntimeMs ? { maxRuntimeMs: scriptRuntimeMs } : {}),
      state: "running",
      targets: [...new Set(deviceIds)].map((key) => ({
        deviceId: key,
        generation: this.access.generation(key),
        leaseUntil: deviceMap.get(key)?.boxOwner
          ? this.access.leases.get(key)?.until
          : null,
        steps: journal.planSteps(
          previous?.targets.find((t) => t.deviceId === key)?.steps?.map((s) => s.command) ||
            (isSlotFiles
              ? (slotPlan.targets.find((t) => t.deviceId === key)?.files || []).map((file) => ({
                  type: "push", file: file.file,
                  asset: { name: file.name, bytes: file.bytes, sha256: file.sha256 },
                  destination: file.destination,
                  mediaScan: slotPlan.mediaScan === true,
                  timeoutMs: 120000,
                }))
              : require("./targets.cjs").expand(
              steps,
              deviceMap.get(key) || {},
              variables[key] || {},
              { speed: macro.speed || 1, planSeed },
            )),
          previous?.targets.find((t) => t.deviceId === key),
          restart,
        ),
        readyAtSubmission:
          deviceMap.get(key)?.state === "device" &&
          !deviceMap.get(key)?.identityPending &&
          (!isSlotFiles || (!deviceMap.get(key)?.capabilities ||
            deviceMap.get(key).capabilities.includes("push"))) &&
          (deviceMap.get(key)?.source !== "DeviceFarmer STF" ||
            !!this.stf
              .get(deviceMap.get(key).hostId)
              ?.grant(deviceMap.get(key), this.access.actor().id)),
        source: deviceMap.get(key)?.source,
        hostId: deviceMap.get(key)?.hostId,
        reservation: this.stf
          .get(deviceMap.get(key)?.hostId)
          ?.grant(deviceMap.get(key), this.access.actor().id)?.reservation,
        connectionId: deviceMap.get(key)?.connectionId,
        transportId: deviceMap.get(key)?.transportId,
        ...(isSlotFiles ? { slot: slotPlan.targets.find((t) => t.deviceId === key)?.slot ??
          previous?.targets.find((t) => t.deviceId === key)?.slot } : {}),
        correlationId: id(),
        state: "queued",
      })),
    };
    if (macro.kind === "script")
      for (const target of job.targets)
        require("./script.cjs").compileScript(target.steps.map((step) => step.command));
    if (previous && !restart)
      for (const target of job.targets) {
        const old = previous.targets.find(
          (t) => t.deviceId === target.deviceId,
        );
        if (
          old.hostId !== target.hostId ||
          old.connectionId !== target.connectionId ||
          old.source !== target.source ||
          (isSlotFiles && (old.slot !== target.slot || old.transportId !== target.transportId))
        )
          throw Error("เส้นทางเปลี่ยน ตรวจเครื่องและเริ่ม Macro ใหม่จากหน้าตัวอย่าง");
      }
    const pins = new Map();
    for (const target of job.targets)
      for (const step of target.steps) {
        const cmd = step.command;
        if (!transfer.isFileAction(cmd) || step.state === "succeeded") continue;
        this.access.require("admin");
        if (!pins.has(cmd.file))
          pins.set(
            cmd.file,
            await transfer.pin(cmd, cmd.asset),
          );
        const pinned = pins.get(cmd.file);
        if (previous && cmd.asset && cmd.asset.sha256 !== pinned.sha256)
          throw Error("ไฟล์เปลี่ยนหลังสร้างงานเดิม");
        cmd.asset = pinned;
      }
    journal.registerJob(this.store, job, previous);
    this.log("JOB_STATE", { jobId: job.id, actorId: job.actor, actionType: job.action.type, outcome: "queued", count: job.targets.length });
    this.emit("update");
    let index = 0;
    const limit = Math.min(
      this.store.data.settings.maxConcurrent || 8,
      macro.kind === "script" ? 4 : 32,
      job.targets.length,
    );
    const worker = async () => {
      while (index < job.targets.length) {
        if (this.jobPauses.has(job.id)) await this.jobPauses.get(job.id).promise;
        const target = job.targets[index++];
        if (this.jobCancels.has(job.id)) {
          target.state = "cancelled";
          continue;
        }
        target.state = "running";
        this.emit("update");
        try {
          if (!target.readyAtSubmission)
            throw Error("เครื่องไม่พร้อมเมื่อเริ่มงาน ตรวจเป้าหมายแล้วส่งใหม่");
          for (const [stepIndex, record] of target.steps.entries()) {
            if (record.state === "succeeded") continue;
            if (this.jobPauses.has(job.id)) await this.jobPauses.get(job.id).promise;
            if (scriptDeadline && Date.now() >= scriptDeadline) {
              target.step = stepIndex + 1;
              const expired = journal.beginAttempt(record, job, target);
              expired.finishedAt = new Date().toISOString();
              expired.state = record.state = "failed";
              throw Error("สคริปต์เกินเวลา 180 วินาทีหรือเวลาที่ตั้งไว้");
            }
            const step = record.command;
            target.step = stepIndex + 1;
            if (this.jobCancels.has(job.id)) {
              target.state = "cancelled";
              break;
            }
            if (step.type === "wait") {
              const a = journal.beginAttempt(record, job, target);
              await sleep(step.ms);
              if (scriptDeadline && Date.now() >= scriptDeadline) {
                a.finishedAt = new Date().toISOString();
                a.state = record.state = "failed";
                throw Error("สคริปต์เกินเวลา 180 วินาทีหรือเวลาที่ตั้งไว้");
              }
              a.finishedAt = new Date().toISOString();
              a.state = record.state = this.jobCancels.has(job.id)
                ? "cancelled"
                : "succeeded";
              this.store.save();
              if (a.state === "cancelled") {
                target.state = "cancelled";
                break;
              }
            } else {
              target.step = stepIndex + 1;
              for (let attempt = 0; ; attempt++) {
                const entry = journal.beginAttempt(record, job, target);
                try {
                  const result = await this.action(target.deviceId, step, {
                    record,
                    entry,
                    target,
                    generation: target.generation,
                    leaseUntil: target.leaseUntil,
                    cancelled: () => this.jobCancels.has(job.id),
                    correlationId: target.correlationId,
                    jobId: job.id,
                    connectionId: target.connectionId,
                    transportId: target.transportId,
                    expectedSlot: target.slot,
                    deadline: scriptDeadline,
                    reservation: target.reservation,
                  });
                  record.result = String(result ?? "").slice(0, 500);
                  delete record.error;
                  break;
                } catch (e) {
                  record.error = String(e.message || e).slice(0, 500);
                  entry.finishedAt = new Date().toISOString();
                  entry.state = record.state = e.unknown
                    ? "unknown"
                    : e.cancelled
                      ? "cancelled"
                      : "failed";
                  if (
                    e.unknown ||
                    e.cancelled ||
                    attempt >= retryCount ||
                    !["helper-status", "home", "launch"].includes(step.type)
                  )
                    throw e;
                  await sleep(150 * (attempt + 1));
                }
              }
            }
          }
          if (target.state === "running") target.state = "succeeded";
        } catch (error) {
          target.state = error.cancelled
            ? "cancelled"
            : error.unknown
              ? "unknown"
              : "failed";
          target.error = error.message;
          if (!error.cancelled)
            await require("./evidence.cjs").captureFailure(this, job, target);
        } finally {
          target.finishedAt = new Date().toISOString();
          this.store.save();
          this.emit("update");
        }
      }
    };
    this.runWorkers(job, limit, worker)
      .then(() => {
        this.releasePaused(job.id);
        delete job.paused;
        job.state = this.jobCancels.has(job.id)
          ? "cancelled"
          : job.targets.some((target) =>
                ["unknown", "failed"].includes(target.state),
              )
            ? "completed-with-errors"
            : "completed";
        job.finishedAt = new Date().toISOString();
        this.jobCancels.delete(job.id);
        this.store.save();
        this.log("JOB_STATE", { jobId: job.id, outcome: job.state === "cancelled" ? "cancelled" : job.targets.some((target) => target.state === "unknown") ? "unknown" : job.state === "completed-with-errors" ? "failed" : "succeeded", count: job.targets.length,
          durationMs: Math.max(0, Date.now() - Date.parse(job.createdAt)) });
        this.emit("update");
      })
      .catch((error) => {
        this.releasePaused(job.id);
        delete job.paused;
        job.state = "failed";
        job.error = error.message;
        for (const target of job.targets)
          if (target.state === "running" || target.state === "queued") {
            target.state = journal.interrupted(target);
          }
        try {
          this.store.save();
        } catch {
          job.error = "พื้นที่จัดเก็บไม่พร้อม ตรวจอุปกรณ์ก่อนส่งซ้ำ";
        }
        this.log("JOB_STATE", { jobId: job.id, outcome: "failed", reasonCode: "unknown" });
        this.emit("update");
      });
    return { id: job.id };
  }
  setSchedule({
    id: scheduleId,
    macroId,
    deviceIds,
    intervalMinutes,
    enabled,
  }) {
    if (!this.store.data.macros.some((macro) => macro.id === macroId))
      throw new Error("Macro not found");
    if (!Array.isArray(deviceIds) || !deviceIds.length)
      throw new Error("Select devices");
    const minutes = Number(intervalMinutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10080)
      throw new Error("Interval must be 1–10080 minutes");
    const existing = this.store.data.schedules.find(
      (item) => item.id === scheduleId,
    );
    const value = {
      version: this.store.data.macros.find((m) => m.id === macroId).version,
      actor: this.access.actor().id,
      id: existing?.id || id(),
      macroId,
      deviceIds: [...new Set(deviceIds)],
      intervalMinutes: minutes,
      enabled: enabled !== false,
      nextRunAt: new Date(Date.now() + minutes * 60000).toISOString(),
    };
    if (existing) Object.assign(existing, value);
    else this.store.data.schedules.push(value);
    this.store.save();
    this.log("FEATURE_RESULT", { feature: "schedule_set", source: "coordinator", outcome: value.enabled ? "succeeded" : "stopped",
      scheduleId: value.id, actorId: this.access.actor().id });
    if (!value.enabled) this.log("SCHEDULE_DISABLED", { scheduleId: value.id,
      actorId: this.access.actor().id, outcome: "stopped" });
    this.emit("update");
    return value;
  }
  deleteSchedule(scheduleId) {
    this.store.data.schedules = this.store.data.schedules.filter(
      (item) => item.id !== scheduleId,
    );
    this.store.save();
    this.log("FEATURE_RESULT", { feature: "schedule_delete", source: "coordinator", outcome: "succeeded", scheduleId,
      actorId: this.access.actor().id });
    this.emit("update");
  }
  observeScheduledJob(trace, jobId) {
    const observe = () => {
      const job = this.store.data.jobs.find((item) => item.id === jobId);
      if (!job || job.state === "running") return;
      this.off("update", observe);
      const outcome = job.state === "completed" ? "succeeded" :
        job.state === "cancelled" ? "cancelled" :
          job.targets.some((target) => target.state === "unknown") ? "unknown" : "failed";
      this.log(outcome === "failed" || outcome === "unknown" ? "SCHEDULE_RUN_FAILED" : "SCHEDULE_FINISHED",
        { ...trace, jobId, outcome, ...(outcome === "failed" || outcome === "unknown" ? { reasonCode: "unknown" } : {}) });
    };
    this.on("update", observe);
    observe();
  }
  async tickSchedules() {
    this.videoQaTickQueue();
    const due = this.store.data.schedules.filter(
      (schedule) =>
        schedule.enabled &&
        Date.parse(schedule.nextRunAt) <= Date.now() &&
        !this.runningSchedules.has(schedule.id),
    );
    for (const schedule of due) {
      if (
        this.runningSchedules.has(schedule.id) ||
        Date.parse(schedule.nextRunAt) > Date.now()
      )
        continue;
      this.runningSchedules.add(schedule.id);
      const runId = id();
      const trace = { scheduleId: schedule.id, runId, actorId: schedule.actor };
      let launchedJobId;
      this.log("SCHEDULE_DUE", { ...trace, outcome: "started" });
      schedule.nextRunAt = new Date(
        Date.now() + schedule.intervalMinutes * 60000,
      ).toISOString();
      try {
        this.store.save();
        if (
          !this.store.data.jobs.some(
            (j) => j.id === schedule.lastJobId && j.state === "running",
          )
        ) {
          if (
            schedule.version !== undefined &&
            this.store.data.macros.find((m) => m.id === schedule.macroId)
              ?.version !== schedule.version
          ) {
            schedule.enabled = false;
            this.store.save();
            this.log("SCHEDULE_DISABLED", { ...trace, outcome: "stopped", reasonCode: "macro_changed" });
            continue;
          }
          const owner = this.accounts?.find((a) => a.id === schedule.actor);
          if (
            this.accounts &&
            (!owner || owner.expires <= Date.now() || owner.role === "viewer")
          ) {
            schedule.enabled = false;
            this.store.save();
            this.log("SCHEDULE_DISABLED", { ...trace, outcome: "stopped", reasonCode: "owner_unavailable" });
            continue;
          }
          const result = await this.access.context.run(owner, () =>
            this.runMacro({
              macroId: schedule.macroId,
              deviceIds: schedule.deviceIds,
            }),
          );
          schedule.lastJobId = result.id;
          launchedJobId = result.id;
          this.log("SCHEDULE_STARTED", { ...trace, jobId: result.id, outcome: "started" });
          this.store.save();
          this.observeScheduledJob(trace, result.id);
        } else {
          this.log("SCHEDULE_SKIPPED", { ...trace, jobId: schedule.lastJobId, outcome: "skipped", reasonCode: "overlap" });
        }
      } catch (error) {
        this.log("SCHEDULE_RUN_FAILED", { ...trace, jobId: launchedJobId, outcome: "failed",
          reasonCode: launchedJobId ? "storage" : error?.unknown ? "connection" : "unknown" });
        throw error;
      } finally {
        this.runningSchedules.delete(schedule.id);
      }
    }
  }
  setSettings(input) {
    input = require("./backup.cjs").settingsSchema.parse(input);
    if (
      input.layout &&
      (!Array.isArray(input.layout) ||
        input.layout.length > 5000 ||
        input.layout.some((v) => typeof v !== "string"))
    )
      throw Error("ผังอุปกรณ์ผิดรูปแบบ");
    const allowed = [
      "language",
      "theme",
      "thumbnailInterval",
      "maxConcurrent",
      "downloadDir",
      "fps",
      "mbps",
      "width",
      "statusOnly",
      "layout",
      "sort",
      "snippets",
      "keys",
      "hostConcurrent",
      "captureFailures",
      "profiles",
      "delayMs",
      "timeoutMs",
    ];
    for (const key of allowed)
      if (Object.hasOwn(input, key)) this.store.data.settings[key] = input[key];
    this.store.data.settings.thumbnailInterval = Math.min(
      Math.max(
        Number(this.store.data.settings.thumbnailInterval) || 5000,
        1000,
      ),
      60000,
    );
    this.store.data.settings.hostConcurrent = Math.max(
      1,
      Math.min(
        32,
        Math.floor(Number(this.store.data.settings.hostConcurrent) || 4),
      ),
    );
    this.store.data.settings.maxConcurrent = Math.min(
      Math.max(Number(this.store.data.settings.maxConcurrent) || 8, 1),
      32,
    );
    this.store.save();
    this.log("SETTINGS_CHANGED", { outcome: "succeeded", actorId: this.access.context.getStore()?.id || "desktop", settingKeys: Object.keys(input) });
    this.emit("update");
    return this.store.data.settings;
  }
}

Object.assign(Coordinator.prototype, require("./video-qa-service.cjs"));
module.exports = { DeviceAgent, Coordinator, deviceId, validActionTypes };
