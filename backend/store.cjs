const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function defaults() {
  return {
    version: 1,
    audit: [],
    devices: {},
    identities: [],
    deviceEvents: [],
    groups: [],
    macros: [],
    commands: [],
    schedules: [],
    videoQaSources: [],
    videoQaVideos: [],
    videoQaViewers: [],
    videoQaPlans: [],
    videoQaRuns: [],
    videoQaRunsPruned: 0,
    hosts: [],
    jobs: [],
    settings: {
      language: "th",
      theme: "dark",
      thumbnailInterval: 5000,
      maxConcurrent: 8,
      downloadDir: "",
    },
  };
}

function recoverRegistryAndJobs(data) {
  for (const key of ["videoQaSources", "videoQaVideos", "videoQaViewers", "videoQaPlans", "videoQaRuns"]) data[key] ||= [];
  data.videoQaRunsPruned ||= 0;
  for (const run of data.videoQaRuns)
    if (run.state === "running") {
      for (const item of run.items)
        if (["opening", "target_verified", "playing"].includes(item.state)) {
          item.state = "unknown";
          item.reasonCode = "process";
          item.finishedAt = new Date().toISOString();
          delete item.binding;
        }
      if (run.items.every((item) => ["completed", "monitored", "failed", "unknown", "skipped", "cancelled"].includes(item.state))) {
        run.state = "completed-with-errors";
        run.finishedAt = new Date().toISOString();
      }
    }
  data.audit ||= [];
  data.identities ||= [];
  data.deviceEvents ||= [];
  const registered = new Set(data.identities.map((i) => i.id));
  for (const [id, device] of Object.entries(data.devices))
    if (!registered.has(id)) {
      data.identities.push({
        id,
        hostId: device.hostId,
        serial: device.serial,
        providerName: device.providerName,
        usbPath: device.usbPath || null,
      });
    }
  for (const job of data.jobs)
    if (job.state === "running") {
      job.state = "interrupted";
      job.finishedAt = new Date().toISOString();
      for (const target of job.targets)
        if (["running", "queued"].includes(target.state)) {
          target.state =
            job.journalVersion === 1
              ? require("./journal.cjs").interrupted(target)
              : "unknown";
          if (target.state === "cancelled")
            target.error = "แอปหยุดก่อนส่งขั้นตอนที่ค้าง";
          if (target.state === "unknown")
            target.error = "แอปหยุดก่อนมีหลักฐานยืนยันผล ตรวจเครื่องก่อนส่งซ้ำ";
        }
    }
  for (const e of data.audit) if (e.state === "running") e.state = "unknown";
}
class JsonStore {
  constructor(file) {
    this.file = file;
    this.data = defaults();
    if (fs.existsSync(file)) {
      try {
        this.data = {
          ...defaults(),
          ...JSON.parse(fs.readFileSync(file, "utf8")),
        };
        this.data.settings = { ...defaults().settings, ...this.data.settings };
      } catch (error) {
        throw new Error(`Cannot read data store: ${error.message}`, {
          cause: error,
        });
      }
    }
  }
  save(next = this.data) {
    const temp = `${this.file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(temp, JSON.stringify(next), { mode: 0o600 });
      fs.renameSync(temp, this.file);
    } catch (error) {
      try { this.diagnosticLog?.record("STORE_WRITE_FAILED", { outcome: "failed", reasonCode: "storage" }); } catch { /* Logging is best effort. */ }
      throw error;
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
  export() {
    const copy = structuredClone(this.data);
    delete copy.stfCleanup;
    copy.hosts = copy.hosts.map(({ token, ...host }) => host);
    for (const run of copy.videoQaRuns || [])
      for (const item of run.items || []) delete item.binding;
    return copy;
  }
  import(data) {
    const copy = require("./backup.cjs").validateBackup(data);
    if (this.data.jobs.some((job) => job.state === "running") || (this.data.videoQaRuns || []).some((run) => run.state === "running"))
      throw Error("รอให้งานที่กำลังทำเสร็จก่อนนำเข้า");
    const next = {
      ...defaults(),
      ...copy,
      settings: { ...defaults().settings, ...copy.settings },
    };
    recoverRegistryAndJobs(next);
    for (const schedule of next.schedules) schedule.enabled = false;
    for (const run of next.videoQaRuns) if (run.state === "running") {
      run.state = "interrupted";
      run.finishedAt = new Date().toISOString();
      for (const item of run.items) if (!["completed", "monitored", "failed", "unknown", "skipped", "cancelled"].includes(item.state)) {
        item.state = "unknown";
        item.reasonCode = "process";
        item.finishedAt = run.finishedAt;
        delete item.binding;
      }
    }
    if (fs.existsSync(this.file))
      fs.copyFileSync(this.file, this.file + ".previous");
    this.save(next);
    this.data = next;
  }
}

module.exports = { JsonStore, defaults, recoverRegistryAndJobs };
