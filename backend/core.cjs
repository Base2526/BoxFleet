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
  constructor({ store, agent, fetchImpl = fetch } = {}) {
    super();
    if (!store || !agent)
      throw new Error("Coordinator needs a store and local agent");
    transfer.reapTransfers();
    this.store = store;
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
    this.jobCancels = new Set();
    this.runningSchedules = new Set();
    require("./store.cjs").recoverRegistryAndJobs(this.store.data);
    this.store.save();
    this.agent.on("update", () => {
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
    this.resetStf();
  }
  async endActor(actor) {
    const releases = [];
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
      d.source ||=
        d.hostId !== this.agent.hostId
          ? "Box Phone Agent"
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
            (c) => !["install", "push", "helper-remove"].includes(c),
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
            : !["install", "push", "helper-remove"].includes(c),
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
      schedules: this.store.data.schedules,
      jobs: this.store.data.jobs.slice(-50).reverse(),
      audit: (this.store.data.audit || []).slice(-100).reverse(),
      events: this.store.data.deviceEvents.slice(-100).reverse(),
      hosts: [
        {
          id: this.agent.hostId,
          name: os.hostname(),
          state: this.agent.lastError ? "error" : "online",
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
      metrics: {
        ...require("./metrics.cjs").metrics(),
        ...require("./resources.cjs").resources(),
      },
    };
  }
  persistDevices() {
    for (const item of this.devices()) {
      const oldState = this.lastDeviceStates.get(item.id);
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
    if (!host || host.kind === "stf") throw Error("คำขอนี้ต้องใช้ Box Phone Agent");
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
    const data = await response.json();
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
          this.persistDevices();
        } catch (error) {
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
        this.persistDevices();
      } catch (e) {
        if (this.stf.get(host.id) !== client) return;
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
    return host;
  }
  removeHost(hostId) {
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
    this.store.save();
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
  setDevice({ id: key, name, groupId, tags, location, note }) {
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
  preview({ deviceIds, macroId, action, values = {} }) {
    if (
      !Array.isArray(deviceIds) ||
      !deviceIds.length ||
      deviceIds.length > 200
    )
      throw Error("เลือก 1–200 เครื่อง");
    const steps = macroId
      ? this.store.data.macros.find((m) => m.id === macroId)?.steps
      : [action];
    if (
      !steps ||
      !steps.every(
        (s) =>
          s &&
          (validActionTypes.has(s.type) ||
            s.type === "wait" ||
            s.type === "if"),
      )
    )
      throw Error("ตรวจขั้นตอน Macro");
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
          .expand(steps, d || {})
          .map((s) => {
            const reason =
              d?.state !== "device"
                ? "เครื่องออฟไลน์"
                : d.identityPending
                  ? "รอยืนยันเส้นทาง"
                  : d.reservedByOther
                    ? "ผู้อื่นจองเครื่อง"
                    : role === "viewer"
                      ? "สิทธิ์ดูอย่างเดียว"
                      : role !== "admin" &&
                          ["install", "push", "helper-remove"].includes(s.type)
                        ? "ต้องเป็นผู้ดูแล"
                        : s.type !== "wait" &&
                            d.capabilities &&
                            !d.capabilities.includes(s.type)
                          ? "เครื่องหรือ session ไม่รองรับ"
                          : "";
            return {
              ...s,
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
  async action(key, action, context = {}) {
    context = {
      ...context,
      deadline:
        Date.now() +
        Math.max(1000, Math.min(120000, Number(action.timeoutMs) || 120000)),
    };
    const item = this.resolveDevice(key);
    const stf = this.stf.get(item.hostId);
    const grant = stf?.grant(item, this.access.actor().id);
    const generation = context.generation ?? this.access.generation(key);
    const lease = this.access.leases.get(key);
    const leaseUntil =
      context.leaseUntil ?? (lease?.until > Date.now() ? lease.until : null);
    const checkQueue = () => {
      if (
        this.access.generation(key) !== generation ||
        (leaseUntil && leaseUntil <= Date.now()) ||
        context.cancelled?.()
      )
        throw Object.assign(Error("ยกเลิกคำสั่งที่รอส่งหลังคืนเครื่องหรือยกเลิกงาน"), {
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
    return this.access.run(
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
        const correlationId = context.correlationId || id();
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
            if (["install", "push", "helper-remove"].includes(action.type))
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
        if (failure) throw failure;
        return result;
      },
      context,
    );
  }
  async dispatch(item, action, correlationId, beforeSend = () => {}) {
    if (!action || !validActionTypes.has(action.type))
      throw new Error("Unsupported action");
    if (["install", "push", "helper-remove"].includes(action.type))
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
      payload.action = { type: action.type };
    }
    beforeSend();
    try {
      return await this.requestHost(host, "POST", "/v1/action", payload);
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
      })
    ).image;
  }
  async media(input) {
    if (input.op === "open") {
      const actor = this.access.actor().id;
      for (const [key, old] of this.mediaRoutes)
        if (Date.now() - old.lastRead > 30000) this.mediaRoutes.delete(key);
      if (this.pendingMediaOpens + this.mediaRoutes.size >= 8)
        throw Error("ครบจำนวนจอสดรวม 8 จอแล้ว");
      this.pendingMediaOpens++;
      try {
        const d = this.resolveDevice(input.deviceId);
        const host = this.store.data.hosts.find((h) => h.id === d.hostId);
        const stf = this.stf.get(d.hostId);
        const grant = stf?.grant(d, this.access.actor().id);
        if (host && !stf && !this.hostMetrics.get(host.id)?.mediaBinding)
          throw Error("อัปเดต Box Phone Agent เป็น 0.3.1 เพื่อยืนยันเครื่องก่อนเปิดจอ");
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
  async startRecording(key, file) {
    this.access.check(key);
    const item = this.resolveDevice(key);
    if (item.hostId !== this.agent.hostId)
      throw new Error("Recording currently supports local devices only");
    return this.agent.startRecording(item.serial, file);
  }
  async stopRecording(key) {
    const item = this.devices().find((device) => device.id === key);
    if (!item || item.hostId !== this.agent.hostId)
      throw new Error("Local device not found");
    return this.agent.stopRecording(item.serial);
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
    if (
      !Array.isArray(deviceIds) ||
      !deviceIds.length ||
      deviceIds.length > 200
    )
      throw new Error("Select 1–200 devices");
    if (!action || !validActionTypes.has(action.type))
      throw new Error("Unsupported action");
    const enqueuedAt = performance.now();
    const unique = [...new Set(deviceIds)];

    const limit = Math.min(
      Math.max(
        Number(concurrency) || this.store.data.settings.maxConcurrent || 8,
        1,
      ),
      32,
    );
    const delay = Math.min(Math.max(Number(delayMs) || 0, 0), 60000);
    const targetMap = new Map(this.devices().map((d) => [d.id, d]));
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
    if (transfer.isFileAction(action)) {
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
            action,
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
    this.access.wake();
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
    if (previous.action.type === "macro")
      return this.runMacro(
        { macroId: previous.action.macroId, deviceIds },
        previous,
        input.restart === true,
      );
    return this.batch(
      {
        deviceIds,
        action: previous.action,
        values: previous.values,
        ...previous.options,
      },
      previous,
    );
  }
  saveMacro({ id: macroId, name, steps, retryCount = 0 }) {
    const editor = this.access.require("operator");
    const stored = this.store.data.macros.find((m) => m.id === macroId);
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
        } else if (step.type === "wait") {
          if (!Number.isFinite(step.ms) || step.ms < 0 || step.ms > 60000)
            throw Error("รอได้ 0–60000 ms");
        } else if (!validActionTypes.has(step.type))
          throw Error("ไม่รองรับขั้นตอนนี้");
        else if (["install", "push", "helper-remove"].includes(step.type))
          this.access.require("admin");
      }
    };
    validateSteps(steps);
    safeString(name, 100);
    if (!Array.isArray(steps) || !steps.length || steps.length > 100)
      throw new Error("Macro needs 1–100 steps");
    const clean = steps.map((step) => {
      if (step.type === "wait")
        return {
          type: "wait",
          ms: Math.min(Math.max(Number(step.ms) || 0, 0), 60000),
        };
      if (step.type === "if") return structuredClone(step);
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
      existing.steps = clean;
      existing.version++;
    } else
      this.store.data.macros.push({
        actor: editor.id,
        id: id(),
        name: name.trim(),
        steps: clean,
        retryCount,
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
  async runMacro({ macroId, deviceIds }, previous, restart = false) {
    const macro = this.store.data.macros.find((item) => item.id === macroId);
    if (!macro) throw new Error("Macro not found");
    if (
      !Array.isArray(deviceIds) ||
      !deviceIds.length ||
      deviceIds.length > 200
    )
      throw new Error("Select devices");
    const steps = structuredClone(macro.steps);
    const deviceMap = new Map(this.devices().map((d) => [d.id, d]));
    const retryCount = Math.min(3, Math.max(0, Number(macro.retryCount) || 0));
    const job = {
      actor: this.access.require("operator").id,
      id: id(),
      action: { type: "macro", macroId, version: macro.version },
      createdAt: new Date().toISOString(),
      state: "running",
      targets: [...new Set(deviceIds)].map((key) => ({
        deviceId: key,
        generation: this.access.generation(key),
        leaseUntil: deviceMap.get(key)?.boxOwner
          ? this.access.leases.get(key)?.until
          : null,
        steps: journal.planSteps(
          require("./targets.cjs").expand(steps, deviceMap.get(key) || {}),
          previous?.targets.find((t) => t.deviceId === key),
          restart,
        ),
        readyAtSubmission:
          deviceMap.get(key)?.state === "device" &&
          !deviceMap.get(key)?.identityPending &&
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
        correlationId: id(),
        state: "queued",
      })),
    };
    if (previous && !restart)
      for (const target of job.targets) {
        const old = previous.targets.find(
          (t) => t.deviceId === target.deviceId,
        );
        if (
          old.hostId !== target.hostId ||
          old.connectionId !== target.connectionId ||
          old.source !== target.source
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
            await transfer.pin(cmd, previous ? cmd.asset : undefined),
          );
        const pinned = pins.get(cmd.file);
        if (previous && cmd.asset && cmd.asset.sha256 !== pinned.sha256)
          throw Error("ไฟล์เปลี่ยนหลังสร้างงานเดิม");
        cmd.asset = pinned;
      }
    journal.registerJob(this.store, job, previous);
    this.emit("update");
    let index = 0;
    const limit = Math.min(
      this.store.data.settings.maxConcurrent || 8,
      32,
      job.targets.length,
    );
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
          for (const [stepIndex, record] of target.steps.entries()) {
            if (record.state === "succeeded") continue;
            const step = record.command;
            target.step = stepIndex + 1;
            if (this.jobCancels.has(job.id)) {
              target.state = "cancelled";
              break;
            }
            if (step.type === "wait") {
              const a = journal.beginAttempt(record, job, target);
              await sleep(step.ms);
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
                  await this.action(target.deviceId, step, {
                    record,
                    entry,
                    target,
                    generation: target.generation,
                    leaseUntil: target.leaseUntil,
                    cancelled: () => this.jobCancels.has(job.id),
                    correlationId: target.correlationId,
                    connectionId: target.connectionId,
                    reservation: target.reservation,
                  });
                  break;
                } catch (e) {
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
        this.emit("update");
      })
      .catch((error) => {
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
    this.emit("update");
    return value;
  }
  deleteSchedule(scheduleId) {
    this.store.data.schedules = this.store.data.schedules.filter(
      (item) => item.id !== scheduleId,
    );
    this.store.save();
    this.emit("update");
  }
  async tickSchedules() {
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
            continue;
          }
          const owner = this.accounts?.find((a) => a.id === schedule.actor);
          if (
            this.accounts &&
            (!owner || owner.expires <= Date.now() || owner.role === "viewer")
          ) {
            schedule.enabled = false;
            this.store.save();
            continue;
          }
          const result = await this.access.context.run(owner, () =>
            this.runMacro({
              macroId: schedule.macroId,
              deviceIds: schedule.deviceIds,
            }),
          );
          schedule.lastJobId = result.id;
          this.store.save();
        }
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
    this.emit("update");
    return this.store.data.settings;
  }
}

module.exports = { DeviceAgent, Coordinator, deviceId, validActionTypes };
