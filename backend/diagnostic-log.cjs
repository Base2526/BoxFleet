const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const SCHEMA_VERSION = 1;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_FILES = 5;
const RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_QUEUE = 1000;
const codes = Object.freeze({
  APP_STARTED: ["info", "main"], APP_STOPPED: ["info", "main"],
  PROFILE_MIGRATED: ["info", "main"], PROFILE_MIGRATION_FAILED: ["error", "main"],
  STORE_OPEN_FAILED: ["error", "store"], STORE_WRITE_FAILED: ["error", "store"],
  DATA_IMPORTED: ["info", "main"], DATA_RESTORED: ["info", "main"],
  PROCESS_ERROR: ["error", "main"], RENDERER_ERROR: ["error", "renderer"],
  DETACHED_ERROR: ["error", "detached"], AUTH_LOGIN: ["info", "main"],
  AUTH_LOGOUT: ["info", "main"], ACCESS_DENIED: ["warn", "main"],
  HOST_ADDED: ["info", "coordinator"], HOST_REMOVED: ["info", "coordinator"],
  HOST_REAUTH: ["info", "coordinator"],
  HOST_CONNECTION: ["warn", "coordinator"], DEVICE_STATE: ["info", "coordinator"],
  COMMAND_RECEIVED: ["info", "coordinator"], COMMAND_QUEUED: ["info", "coordinator"],
  COMMAND_SENDING: ["info", "coordinator"], COMMAND_FINISHED: ["info", "coordinator"],
  JOB_STATE: ["info", "coordinator"], SETTINGS_CHANGED: ["info", "coordinator"],
  JOB_RETRY: ["info", "coordinator"],
  JOB_CANCEL_REQUESTED: ["info", "coordinator"], JOB_PAUSED: ["info", "coordinator"], JOB_RESUMED: ["info", "coordinator"],
  DIAGNOSTICS_EXPORTED: ["info", "main"], DIAGNOSTICS_EXPORT_FAILED: ["error", "main"],
  LOG_EXPORTED: ["info", "main"], LOG_EXPORT_FAILED: ["error", "main"],
  REQUEST_REJECTED: ["warn", "main"],
  OPERATOR_REQUEST_REJECTED: ["warn", "operator"],
  OPERATOR_ACCESS_DENIED: ["warn", "operator"],
  LOG_DROPPED: ["warn", "main"],
  FEATURE_RESULT: ["info", "main"], SCHEDULE_DUE: ["info", "coordinator"],
  SCHEDULE_STARTED: ["info", "coordinator"], SCHEDULE_SKIPPED: ["warn", "coordinator"],
  SCHEDULE_DISABLED: ["warn", "coordinator"], SCHEDULE_RUN_FAILED: ["error", "coordinator"],
  SCHEDULE_FINISHED: ["info", "coordinator"],
  VIDEO_QA_EVENT: ["info", "coordinator"],
  AGENT_ACTION: ["info", "agent"], AGENT_STARTED: ["info", "agent"], AGENT_STOPPED: ["info", "agent"],
  AGENT_FEATURE: ["info", "agent"],
  OPERATOR_FEATURE: ["info", "operator"], PREVIOUS_RUN_INCOMPLETE: ["warn", "main"],
  AGENT_PREVIOUS_RUN_INCOMPLETE: ["warn", "agent"],
});
const outcomes = new Set(["started", "stopped", "succeeded", "failed", "denied", "queued", "sending", "cancelled", "unknown", "online", "offline", "changed", "interrupted", "skipped"]);
const reasons = new Set(["validation", "permission", "session", "connection", "timeout", "provider", "storage", "process", "renderer", "unknown", "overlap", "macro_changed", "owner_unavailable", "user_cancelled", "login_required", "mfa_required", "captcha_required", "wrong_target", "frame_stale", "buffering", "ad_interruption", "popup_interruption", "access_restricted", "evidence_insufficient", "video_missing", "ui_changed"]);
const features = new Set(["reservation", "release", "wireless_pair", "wireless_connect", "stf_login", "live_open", "live_stop", "recording_start", "recording_stop", "video_open", "video_finish", "video_cancel", "backup_export", "backup_import", "backup_restore", "adb_key", "detached_open", "detached_float", "desktop_clipboard_paste", "schedule_set", "schedule_delete", "operator_preview", "operator_batch", "operator_macro", "operator_reserve", "agent_action", "video_qa_import", "video_qa_plan_started", "video_qa_run_pruned", "video_qa_item_opening", "video_qa_target_verified", "video_qa_playback_started", "video_qa_playback_completed", "video_qa_live_monitored", "video_qa_item_failed", "video_qa_playback_unknown", "video_qa_plan_paused", "video_qa_plan_resumed", "video_qa_plan_cancelled", "video_qa_frame_sampled", "video_qa_frame_changed", "video_qa_queue_created", "video_qa_queue_skipped", "video_qa_queue_failed"]);
const stages = new Set(["authorization", "selection", "validation", "session", "dispatch", "storage", "refresh", "completed"]);
const settings = new Set(["language", "theme", "thumbnailInterval", "maxConcurrent", "hostConcurrent", "delayMs", "timeoutMs", "fps", "width", "mbps", "sort", "statusOnly", "captureFailures", "keys", "snippets", "layout", "downloadDir", "profiles"]);
const actionTypes = new Set(["home", "back", "recent", "power", "volume-up", "volume-down", "tap", "long-press", "swipe", "text", "launch", "app-list", "app-foreground", "app-stop", "app-clear", "app-uninstall", "app-export", "app-export-bundle", "clipboard-copy", "clipboard-paste", "notifications-open", "notifications-close", "install", "push", "helper-status", "helper-remove", "element", "macro", "slot-files"]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const identifiers = ["correlationId", "jobId", "scheduleId", "planId", "runId", "deviceId", "hostId", "actorId", "connectionId", "sessionId"];

function safeRecord(code, data = {}, at = new Date().toISOString()) {
  if (!Object.hasOwn(codes, code) || !data || typeof data !== "object" || !outcomes.has(data.outcome)) return null;
  const [severity, defaultSource] = codes[code];
  const source = code === "FEATURE_RESULT" && ["main", "coordinator"].includes(data.source)
    ? data.source : defaultSource;
  const level = data.outcome === "unknown" ? "warn" :
    data.outcome === "failed" && severity === "info" ? "error" : severity;
  const record = { schemaVersion: SCHEMA_VERSION, at, severity: level, code, source };
  record.outcome = data.outcome;
  for (const key of identifiers) {
    const value = data[key];
    if (typeof value === "string" && (uuid.test(value) || (key === "hostId" && value === "local") || (["hostId", "actorId"].includes(key) && /^anon-[0-9a-f]{16}$/.test(value)) || (key === "actorId" && value === "desktop"))) record[key] = value;
  }
  if (reasons.has(data.reasonCode)) record.reasonCode = data.reasonCode;
  if (actionTypes.has(data.actionType)) record.actionType = data.actionType;
  if (features.has(data.feature)) record.feature = data.feature;
  if (stages.has(data.stage)) record.stage = data.stage;
  if (typeof data.hostKind === "string" && ["agent", "stf"].includes(data.hostKind)) record.hostKind = data.hostKind;
  if (typeof data.appVersion === "string" && /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(data.appVersion)) record.appVersion = data.appVersion;
  for (const key of ["durationMs", "count"]) if (Number.isSafeInteger(data[key]) && data[key] >= 0 && data[key] <= 1_000_000_000) record[key] = data[key];
  if (Array.isArray(data.settingKeys)) record.settingKeys = [...new Set(data.settingKeys.filter((key) => settings.has(key)))].slice(0, 30);
  return record;
}

class DiagnosticLog {
  constructor(userData, options = {}) {
    this.dir = path.join(userData, "diagnostic-logs");
    this.fs = options.fs || fs;
    this.maxFileBytes = options.maxFileBytes || MAX_FILE_BYTES;
    this.maxFiles = options.maxFiles || MAX_FILES;
    this.fileRows = Array(this.maxFiles).fill(0);
    this.rotatedKnown = 0;
    this.expiredKnown = 0;
    this.retentionMs = options.retentionMs || RETENTION_MS;
    this.queue = [];
    this.writing = false;
    this.waiters = [];
    this.failures = 0;
    this.dropped = 0;
    this.droppedTotal = 0;
    this.closed = false;
    this.identifierSalt = null;
    this.previousRunIncompleteObserved = false;
    this.runId = null;
  }
  file(index) { return path.join(this.dir, `diagnostic-${index}.jsonl`); }
  identifierKey() {
    if (this.identifierSalt) return this.identifierSalt;
    try {
      this.fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      const file = path.join(this.dir, "identifier-key");
      const entry = this.fs.lstatSync(file, { throwIfNoEntry: false });
      if (entry && (!entry.isFile() || entry.isSymbolicLink())) throw Error("Invalid identifier key");
      if (entry) {
        const value = this.fs.readFileSync(file);
        if (value.length !== 32) throw Error("Invalid identifier key size");
        this.identifierSalt = value;
      } else {
        this.identifierSalt = crypto.randomBytes(32);
        this.fs.writeFileSync(file, this.identifierSalt, { flag: "wx", mode: 0o600 });
      }
    } catch { this.failures++; this.identifierSalt = crypto.randomBytes(32); }
    return this.identifierSalt;
  }
  storedIdentifier(key, value) {
    if (typeof value !== "string" || value.length > 256 || value === "desktop" || value === "local" || uuid.test(value)) return value;
    return "anon-" + crypto.createHmac("sha256", this.identifierKey()).update(`${key}:${value}`).digest("hex").slice(0, 16);
  }
  beginRun() {
    try {
      this.fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      const marker = path.join(this.dir, "run-state.json");
      const entry = this.fs.lstatSync(marker, { throwIfNoEntry: false });
      if (entry && (!entry.isFile() || entry.isSymbolicLink())) throw Error("Invalid run marker");
      if (entry) {
        const previous = JSON.parse(this.fs.readFileSync(marker, "utf8"));
        this.previousRunIncompleteObserved = previous?.state === "active";
      }
      this.runId = crypto.randomUUID();
      this.fs.writeFileSync(marker, JSON.stringify({ state: "active", runId: this.runId }), { mode: 0o600 });
      return this.previousRunIncompleteObserved;
    } catch { this.failures++; return false; }
  }
  finishRun() {
    if (!this.runId) return;
    try {
      this.fs.writeFileSync(path.join(this.dir, "run-state.json"),
        JSON.stringify({ state: "closed", runId: this.runId }), { mode: 0o600 });
    } catch { this.failures++; }
  }
  record(code, data = {}) {
    if (this.closed) return false;
    for (const key of ["actorId", "hostId"]) {
      const value = data?.[key];
      if (typeof value === "string") data = { ...data, [key]: this.storedIdentifier(key, value) };
    }
    const row = safeRecord(code, data);
    if (!row) return false;
    if (this.queue.length >= MAX_QUEUE) { this.dropped++; this.droppedTotal++; return false; }
    this.queue.push(JSON.stringify(row) + "\n");
    if (!this.writing) {
      this.writing = true;
      setImmediate(() => this.drain());
    }
    return true;
  }
  drain(limit = 10) {
    try {
      this.fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      const directory = this.fs.lstatSync(this.dir);
      if (!directory.isDirectory() || directory.isSymbolicLink()) throw Error("Invalid diagnostic directory");
      if (process.platform !== "win32") this.fs.chmodSync(this.dir, 0o700);
      this.reap();
      if (this.dropped) {
        this.queue.push(JSON.stringify(safeRecord("LOG_DROPPED", { outcome: "failed", count: this.dropped })) + "\n");
        this.dropped = 0;
      }
      let processed = 0;
      while (this.queue.length && processed++ < limit) {
        const line = this.queue.shift();
        try {
          const active = this.file(0);
          const entry = this.fs.lstatSync(active, { throwIfNoEntry: false });
          if (entry && (!entry.isFile() || entry.isSymbolicLink())) throw Error("Invalid diagnostic file");
          const size = entry?.size || 0;
          if (size + Buffer.byteLength(line) > this.maxFileBytes) this.rotate();
          this.fs.appendFileSync(active, line, { encoding: "utf8", mode: 0o600 });
          this.fileRows[0]++;
          if (process.platform !== "win32") this.fs.chmodSync(active, 0o600);
        } catch { this.failures++; }
      }
      if (this.queue.length) { setImmediate(() => this.drain(limit)); return; }
      this.reap();
    } catch { this.failures += this.queue.length + 1; this.queue.length = 0; }
    this.writing = false;
    for (const resolve of this.waiters.splice(0)) resolve();
  }
  rotate() {
    this.rotatedKnown += this.fileRows[this.maxFiles - 1];
    this.fs.rmSync(this.file(this.maxFiles - 1), { force: true });
    for (let i = this.maxFiles - 2; i >= 0; i--)
      if (this.fs.existsSync(this.file(i))) this.fs.renameSync(this.file(i), this.file(i + 1));
    this.fileRows = [0, ...this.fileRows.slice(0, -1)];
  }
  reap() {
    const cutoff = Date.now() - this.retentionMs;
    for (let i = 0; i < this.maxFiles; i++) {
      const file = this.file(i);
      const entry = this.fs.lstatSync(file, { throwIfNoEntry: false });
      if (!entry) continue;
      if (entry.isFile() && !entry.isSymbolicLink() && entry.mtimeMs < cutoff)
        { this.fs.rmSync(file, { force: true }); this.expiredKnown += this.fileRows[i]; this.fileRows[i] = 0; }
    }
  }
  flush() { return this.writing ? new Promise((resolve) => this.waiters.push(resolve)) : Promise.resolve(); }
  async close() { this.closed = true; await this.flush(); }
  status() { return { writable: this.failures === 0, writeFailures: this.failures,
    queueDropped: this.droppedTotal, pending: this.queue.length,
    previousRunIncompleteObserved: this.previousRunIncompleteObserved }; }
  async export(hours = 24, maxEvents = 10000, sharedAliasSalt) {
    if (![24, 168, 336].includes(hours)) throw Error("Invalid diagnostic range");
    if (![500, 10000].includes(maxEvents)) throw Error("Invalid diagnostic limit");
    await this.flush();
    const directory = this.fs.lstatSync(this.dir, { throwIfNoEntry: false });
    if (directory) {
      if (!directory.isDirectory() || directory.isSymbolicLink()) throw Error("Invalid diagnostic directory");
      this.reap();
    }
    const to = new Date(), from = new Date(to.getTime() - hours * 3600000);
    const rows = [];
    let invalidRecords = 0;
    const aliasSalt = sharedAliasSalt || crypto.randomBytes(32);
    for (let i = this.maxFiles - 1; i >= 0; i--) {
      const file = this.file(i);
      const entry = this.fs.lstatSync(file, { throwIfNoEntry: false });
      if (!entry) continue;
      if (!entry.isFile() || entry.isSymbolicLink()) throw Error("Invalid diagnostic file");
      if (this.fs.statSync(file).size > this.maxFileBytes + 4096) throw Error("Diagnostic log exceeds limit");
      let parsed = 0;
      for (const line of (await this.fs.promises.readFile(file, "utf8")).split("\n")) {
        if (!line) continue;
        if (++parsed % 500 === 0) await new Promise((resolve) => setImmediate(resolve));
        try {
          const input = JSON.parse(line);
          if (input.schemaVersion !== SCHEMA_VERSION || typeof input.at !== "string" || Number.isNaN(Date.parse(input.at)) || input.at < from.toISOString() || input.at > to.toISOString()) continue;
          const row = safeRecord(input.code, input, new Date(input.at).toISOString());
          if (!row) continue;
          for (const key of ["deviceId", "hostId", "actorId", "connectionId", "sessionId"])
            if (row[key]) row[key] = crypto.createHmac("sha256", aliasSalt).update(`${key}:${row[key]}`).digest("hex").slice(0, 16);
          rows.push(row);
        } catch { invalidRecords++; /* A partial final line is excluded. */ }
      }
    }
    return { schemaVersion: SCHEMA_VERSION, generatedAt: to.toISOString(), from: from.toISOString(), to: to.toISOString(),
      truncated: rows.length > maxEvents || this.rotatedKnown > 0 || this.expiredKnown > 0,
      truncatedCount: Math.max(0, rows.length - maxEvents),
      lostEventsKnown: this.droppedTotal + this.failures + invalidRecords + this.rotatedKnown + this.expiredKnown,
      loss: { queueDropped: this.droppedTotal, writeFailed: this.failures, invalidRecords,
        rotatedDuringRun: this.rotatedKnown, expiredDuringRun: this.expiredKnown, olderEventsUnavailable: true },
      events: rows.slice(-maxEvents) };
  }
}
module.exports = { DiagnosticLog, safeRecord, SCHEMA_VERSION, MAX_FILE_BYTES, MAX_FILES, RETENTION_MS };
