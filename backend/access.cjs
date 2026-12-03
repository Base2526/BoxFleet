const { AsyncLocalStorage } = require("node:async_hooks");
const crypto = require("node:crypto");
const { performance } = require("node:perf_hooks");
const local = { id: "desktop", role: "admin", expires: Infinity };
class Access {
  constructor() {
    this.context = new AsyncLocalStorage();
    this.leases = new Map();
    this.active = new Map();
    this.generations = new Map();
    this.waiters = new Set();
  }
  actor() {
    const a = this.context.getStore() || local;
    if (a.revoked || a.expires <= Date.now()) throw Error("session หมดอายุ");
    return a;
  }
  require(role) {
    const a = this.actor();
    const levels = new Map([
      ["viewer", 0],
      ["operator", 1],
      ["admin", 2],
    ]);
    if (
      !levels.has(a.role) ||
      !levels.has(role) ||
      levels.get(a.role) < levels.get(role)
    )
      throw Error("ไม่มีสิทธิ์");
    return a;
  }
  check(id) {
    const actor = this.require("operator"),
      lease = this.leases.get(id);
    if (lease && lease.until > Date.now() && lease.actor !== actor.id)
      throw Error("เครื่องนี้ถูกจองโดยผู้ใช้อื่น");
    return actor;
  }
  generation(id) {
    return this.generations.get(id) || 0;
  }
  invalidate(id) {
    this.generations.set(id, this.generation(id) + 1);
    for (const wake of this.waiters) wake();
    this.waiters.clear();
  }
  reserve(id, minutes) {
    const a = this.check(id);
    if (this.active.has(id) && this.active.get(id).actor !== a.id)
      throw Error("มีคำสั่งกำลังใช้งานเครื่อง");
    if (minutes === 0) {
      this.invalidate(id);
      this.leases.delete(id);
      return;
    }
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240)
      throw Error("เลือก 1–240 นาที");
    this.leases.set(id, {
      actor: a.id,
      until: Math.min(a.expires, Date.now() + minutes * 60000),
    });
  }
  wake() {
    for (const f of this.waiters) f();
    this.waiters.clear();
  }
  async run(id, host, settings, fn, context = {}) {
    const start = performance.now();
    for (;;) {
      const a = this.check(id);
      if (context.deadline && Date.now() >= context.deadline)
        throw Error("หมดเวลารอคิว ยังไม่ได้ส่งคำสั่ง");
      if (context.cancelled?.())
        throw Object.assign(Error("ยกเลิกก่อนส่ง"), { cancelled: true });
      if (
        !this.active.has(id) &&
        this.active.size < settings.maxConcurrent &&
        [...this.active.values()].filter((v) => v.host === host).length <
          (settings.hostConcurrent || 4)
      ) {
        this.active.set(id, { host, actor: a.id });
        try {
          return await fn(performance.now() - start);
        } finally {
          this.active.delete(id);
          for (const wake of this.waiters) wake();
          this.waiters.clear();
        }
      }
      await new Promise((resolve) => {
        let timer;
        const wake = () => {
          clearTimeout(timer);
          this.waiters.delete(wake);
          resolve();
        };
        this.waiters.add(wake);
        if (context.deadline)
          timer = setTimeout(wake, Math.max(1, context.deadline - Date.now()));
      });
    }
  }
}
function authenticate(header, accounts) {
  const input = Buffer.from(String(header || ""));
  for (const a of accounts) {
    const expected = Buffer.from("Bearer " + a.token);
    if (
      expected.length === input.length &&
      crypto.timingSafeEqual(input, expected) &&
      a.expires > Date.now()
    )
      return { id: a.id, role: a.role, expires: a.expires };
  }
  throw Error("session ไม่ถูกต้องหรือหมดอายุ");
}
module.exports = { Access, authenticate };
