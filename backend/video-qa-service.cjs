const { label, sourceInput, videoInput, stageImport, planInput, assignments } = require("./video-qa.cjs");
const crypto = require("node:crypto");
const id = () => crypto.randomUUID();
const active = new Set(["opening", "target_verified", "playing"]);
const terminal = new Set(["completed", "monitored", "failed", "unknown", "skipped", "cancelled"]);
const publicItem = ({ binding, ...item }) => item;
const publicRun = (run) => ({ ...run, items: run.items.map(publicItem) });

function saveAtomic(coordinator, fields) {
  const next = { ...coordinator.store.data, ...fields };
  coordinator.store.save(next);
  coordinator.store.data = next;
  coordinator.emit("update");
}
function actor(coordinator) { return coordinator.access.actor().id; }
function event(coordinator, run, item, feature, outcome, reasonCode) {
  coordinator.log("VIDEO_QA_EVENT", { feature, outcome, reasonCode, planId: run?.planId, runId: run?.id, jobId: run?.id,
    correlationId: item?.correlationId, deviceId: item?.deviceId,
    actorId: item?.binding?.actorId || run?.actorId || coordinator.access.context.getStore()?.id || "desktop" });
}
function checkDevice(coordinator, deviceId) {
  const device = coordinator.devices().find((row) => row.id === deviceId);
  if (!device || device.state !== "device") return { ready: false, reason: "เครื่องออฟไลน์" };
  if (device.platform?.startsWith("iOS")) return { ready: false, reason: "แผนนี้ใช้ Android เท่านั้น" };
  if (device.identityPending) return { ready: false, reason: "รอยืนยันตัวตนเครื่อง" };
  if (device.reservedByOther) return { ready: false, reason: "ผู้อื่นจองเครื่อง" };
  if (device.capabilities && !device.capabilities.includes("tap")) return { ready: false, reason: "เครื่องหรือ session ไม่รองรับการควบคุม" };
  try { coordinator.access.check(deviceId); }
  catch { return { ready: false, reason: "สิทธิ์หรือการจองไม่พร้อม" }; }
  if (device.source === "DeviceFarmer STF" && !coordinator.stf.get(device.hostId)?.grant(device, actor(coordinator)))
    return { ready: false, reason: "ต้องจองเครื่องและเปิด session STF" };
  if (coordinator.store.data.jobs.some((job) => job.state === "running" && job.targets?.some((target) => target.deviceId === deviceId &&
    ["queued", "running", "sending"].includes(target.state)))) return { ready: false, reason: "เครื่องมีงานอื่นกำลังทำ" };
  return { ready: true, device };
}
function bindingChanged(coordinator, item) {
  const current = checkDevice(coordinator, item.deviceId);
  const binding = item.binding;
  return !current.ready || !binding || current.device.connectionId !== binding.connectionId ||
    current.device.transportId !== binding.transportId || current.device.boxSession !== binding.boxSession ||
    current.device.hostId !== binding.hostId || actor(coordinator) !== binding.actorId ||
    coordinator.access.generation(item.deviceId) !== binding.generation ||
    (binding.leaseUntil && binding.leaseUntil <= Date.now()) ||
    (current.device.source === "DeviceFarmer STF" && (() => {
      const grant = coordinator.stf.get(current.device.hostId)?.grant(current.device, binding.actorId);
      return !grant || grant.reservation !== binding.stfReservation || grant.session !== binding.stfSession;
    })());
}
function finishRun(run) {
  if (run.items.every((item) => terminal.has(item.state))) {
    run.state = run.items.some((item) => ["failed", "unknown", "skipped"].includes(item.state)) ? "completed-with-errors" : "completed";
    run.finishedAt = new Date().toISOString();
  }
}
function groupResults(items, key) {
  const groups = new Map();
  for (const item of items) {
    const name = item[key] || "unknown";
    if (!groups.has(name)) groups.set(name, { key: name, total: 0, completed: 0, monitored: 0, failed: 0, unknown: 0 });
    const group = groups.get(name);
    group.total++;
    if (Object.hasOwn(group, item.state)) group[item.state]++;
  }
  return [...groups.values()];
}

module.exports = {
  videoQaAssertNoActive(deviceIds) {
    const ids = new Set(deviceIds);
    if (this.store.data.videoQaRuns.some((run) => run.items.some((item) => ids.has(item.deviceId) && active.has(item.state))))
      throw Error("เครื่องมีแผนตรวจวิดีโอที่ยังไม่จบ");
  },
  videoQaReap() {
    if (!this.store.data.videoQaRuns.some((run) => run.state === "running" &&
      (Date.parse(run.endsAt) <= Date.now() || run.items.some((item) => active.has(item.state))))) return;
    const nextRuns = structuredClone(this.store.data.videoQaRuns);
    const registry = new Map(this.devices().map((device) => [device.id, device]));
    let changed = false; const observations = [];
    for (const run of nextRuns) if (run.state === "running") {
      for (const item of run.items) {
        if (item.state === "queued" && Date.parse(run.endsAt) <= Date.now()) {
          item.state = "skipped"; item.reasonCode = "timeout"; item.finishedAt = new Date().toISOString(); changed = true;
        } else if (active.has(item.state)) {
          const device = registry.get(item.deviceId), binding = item.binding;
          const expiredActor = this.accounts && !this.accounts.some((account) => account.id === binding?.actorId && account.expires > Date.now());
          const grant = device?.source === "DeviceFarmer STF" ? this.stf.get(device.hostId)?.grant(device, binding?.actorId) : null;
          const reason = Date.parse(run.endsAt) <= Date.now() ? "timeout" : expiredActor ||
            (binding?.leaseUntil && binding.leaseUntil <= Date.now()) ? "session" :
            !device || device.state !== "device" || device.connectionId !== binding?.connectionId ||
            device.transportId !== binding?.transportId || device.boxSession !== binding?.boxSession ||
            device.hostId !== binding?.hostId || this.access.generation(item.deviceId) !== binding?.generation ? "connection" :
              device.source === "DeviceFarmer STF" && (!grant || grant.reservation !== binding?.stfReservation ||
                grant.session !== binding?.stfSession) ? "session" : null;
          if (reason) {
            item.state = "unknown"; item.reasonCode = reason; item.finishedAt = new Date().toISOString();
            this.videoQaFrameHashes.delete(item.id); delete item.binding; changed = true;
            observations.push([run, item, reason]);
          }
        }
      }
      finishRun(run);
    }
    if (changed) {
      saveAtomic(this, { videoQaRuns: nextRuns });
      for (const [run, item, reason] of observations) event(this, run, item, "video_qa_playback_unknown", "unknown", reason);
    }
  },
  videoQaSaveSource(input) {
    this.access.require("operator");
    const value = sourceInput(input), rows = [...this.store.data.videoQaSources];
    const existing = rows.find((row) => row.id === input.id);
    if (existing && this.store.data.videoQaRuns.some((run) => run.state === "running" && run.items.some((item) =>
      this.store.data.videoQaVideos.some((video) => video.id === item.videoId && video.sourceId === existing.id))))
      throw Error("แหล่งนี้อยู่ในรอบตรวจที่กำลังทำ แก้ไขไม่ได้");
    if (rows.some((row) => row.id !== input.id && row.platform === value.platform && row.url === value.url)) throw Error("แหล่งคอนเทนต์ซ้ำ");
    if (existing && existing.platform !== value.platform && this.store.data.videoQaVideos.some((video) => video.sourceId === existing.id))
      throw Error("แหล่งนี้มีวิดีโออยู่แล้ว เปลี่ยนแพลตฟอร์มไม่ได้");
    if (!existing && rows.length >= 2000) throw Error("ทะเบียนแหล่งคอนเทนต์เต็ม 2,000 รายการ");
    const row = { id: existing?.id || id(), ...value, createdAt: existing?.createdAt || new Date().toISOString() };
    if (existing) rows.splice(rows.indexOf(existing), 1, row); else rows.push(row);
    saveAtomic(this, { videoQaSources: rows });
    return row;
  },
  videoQaSaveVideo(input) {
    this.access.require("operator");
    const value = videoInput(input, this.store.data.videoQaSources), rows = [...this.store.data.videoQaVideos];
    const existing = rows.find((row) => row.id === input.id);
    if (existing && this.store.data.videoQaRuns.some((run) => run.state === "running" && run.items.some((item) => item.videoId === existing.id)))
      throw Error("วิดีโอนี้อยู่ในรอบตรวจที่กำลังทำ แก้ไขไม่ได้");
    if (rows.some((row) => row.id !== input.id && row.sourceId === value.sourceId && row.url === value.url)) throw Error("วิดีโอซ้ำ");
    if (!existing && rows.length >= 5000) throw Error("ทะเบียนวิดีโอเต็ม 5,000 รายการ");
    const row = { id: existing?.id || id(), ...value, createdAt: existing?.createdAt || new Date().toISOString() };
    if (existing) rows.splice(rows.indexOf(existing), 1, row); else rows.push(row);
    saveAtomic(this, { videoQaVideos: rows });
    return row;
  },
  videoQaSaveViewer(input) {
    this.access.require("operator");
    if (!input || !["facebook", "instagram", "tiktok", "shopee"].includes(input.platform) ||
        !this.devices().some((device) => device.id === input.deviceId)) throw Error("เลือกแพลตฟอร์มและเครื่องให้ถูกต้อง");
    if (input.active !== undefined && typeof input.active !== "boolean") throw Error("สถานะตัวตนผู้ดูไม่ถูกต้อง");
    const value = { deviceId: input.deviceId, platform: input.platform, label: label(input.label), active: input.active !== false };
    const rows = [...this.store.data.videoQaViewers];
    const existing = rows.find((row) => row.deviceId === value.deviceId && row.platform === value.platform);
    if (existing && this.store.data.videoQaRuns.some((run) => run.state === "running" && run.items.some((item) =>
      item.deviceId === value.deviceId && this.store.data.videoQaVideos.some((video) => video.id === item.videoId &&
        this.store.data.videoQaSources.some((source) => source.id === video.sourceId && source.platform === value.platform)))))
      throw Error("ตัวตนนี้อยู่ในรอบตรวจที่กำลังทำ แก้ไขไม่ได้");
    if (!existing && rows.length >= 800) throw Error("ทะเบียนตัวตนผู้ดูเต็ม 800 รายการ");
    const row = { id: existing?.id || id(), ...value, createdAt: existing?.createdAt || new Date().toISOString() };
    if (existing) rows.splice(rows.indexOf(existing), 1, row); else rows.push(row);
    saveAtomic(this, { videoQaViewers: rows });
    return row;
  },
  videoQaImportPreview(text) {
    this.access.require("operator");
    const { rows, valid, addedSources, addedVideos } = stageImport(this.store.data, text);
    return { rows, valid, addedSources, addedVideos };
  },
  videoQaImport(text) {
    this.access.require("operator");
    const staged = stageImport(this.store.data, text);
    if (!staged.valid) throw Error("นำเข้าไม่ได้: ตรวจแถวที่ผิดพลาดใน preview");
    if (staged.sources.length > 2000 || staged.videos.length > 5000) throw Error("นำเข้าเกินขีดจำกัดทะเบียน");
    saveAtomic(this, { videoQaSources: staged.sources, videoQaVideos: staged.videos });
    this.log("VIDEO_QA_EVENT", { feature: "video_qa_import", outcome: "succeeded", actorId: actor(this), count: staged.addedVideos });
    return { addedSources: staged.addedSources, addedVideos: staged.addedVideos };
  },
  videoQaSavePlan(input) {
    this.access.require("admin");
    const value = planInput(input, this.store.data), rows = [...this.store.data.videoQaPlans];
    const existing = rows.find((row) => row.id === input.id);
    if (existing && this.store.data.videoQaRuns.some((run) => run.planId === existing.id && run.state === "running"))
      throw Error("รอให้รอบตรวจเดิมจบก่อนแก้แผน");
    if (!existing && rows.length >= 100) throw Error("ทะเบียนแผนตรวจเต็ม 100 รายการ");
    const row = { id: existing?.id || id(), ...value, autoActorId: value.autoQueue ? actor(this) : undefined,
      autoQueuedAt: existing?.autoQueuedAt, autoRunId: existing?.autoRunId,
      autoQueueStoppedReason: value.autoQueue ? undefined : existing?.autoQueueStoppedReason,
      createdAt: existing?.createdAt || new Date().toISOString() };
    if (existing) rows.splice(rows.indexOf(existing), 1, row); else rows.push(row);
    saveAtomic(this, { videoQaPlans: rows });
    return row;
  },
  videoQaPreview(planId) {
    this.access.require("viewer");
    const plan = this.store.data.videoQaPlans.find((row) => row.id === planId);
    if (!plan) throw Error("ไม่พบแผนตรวจ");
    return assignments(plan).map((item) => {
      const video = this.store.data.videoQaVideos.find((v) => v.id === item.videoId);
      const source = this.store.data.videoQaSources.find((s) => s.id === video?.sourceId);
      const status = checkDevice(this, item.deviceId);
      const viewer = this.store.data.videoQaViewers.find((row) => row.deviceId === item.deviceId && row.platform === source?.platform && row.active);
      const dueAt = new Date(Date.parse(plan.startsAt) + (item.round - 1) * plan.roundIntervalMinutes * 60000).toISOString();
      return { ...item, sourceLabel: source?.label, videoLabel: video?.label, platform: source?.platform,
        viewerLabel: viewer?.label, dueAt,
        ready: status.ready && !!viewer && !!video?.active && !!source?.active && Date.parse(plan.endsAt) > Date.now() && Date.parse(dueAt) <= Date.now(),
        reason: !status.ready ? status.reason : !viewer ? "ยังไม่ระบุตัวตนที่ใช้เปิดดูบนเครื่อง" : !video?.active || !source?.active ? "รายการปิดใช้งาน" :
          Date.parse(plan.endsAt) <= Date.now() ? "แผนหมดเวลา" : Date.parse(dueAt) > Date.now() ? "ยังไม่ถึงรอบเวลา" :
            "ต้องให้ผู้ใช้ยืนยันเป้าหมายและจุดจบเอง" };
    });
  },
  videoQaStart(planId, options = {}) {
    this.access.require("operator");
    const plan = this.store.data.videoQaPlans.find((row) => row.id === planId);
    if (!plan) throw Error("ไม่พบแผนตรวจ");
    if (Date.parse(plan.endsAt) <= Date.now()) throw Error("แผนหมดเวลา");
    if (Date.parse(plan.startsAt) > Date.now()) throw Error("ยังไม่ถึงเวลาเริ่มแผน");
    if (this.store.data.videoQaRuns.some((run) => run.planId === planId && run.state === "running")) throw Error("แผนนี้กำลังทำอยู่");
    if (!options.queueOnly && !this.videoQaPreview(planId).some((row) => row.ready)) throw Error("ไม่มีเครื่องที่พร้อมตรวจ");
    const items = assignments(plan).map((item) => {
      const video = this.store.data.videoQaVideos.find((row) => row.id === item.videoId);
      const source = this.store.data.videoQaSources.find((row) => row.id === video.sourceId);
      const viewer = this.store.data.videoQaViewers.find((row) => row.deviceId === item.deviceId && row.platform === source.platform);
      const device = this.devices().find((row) => row.id === item.deviceId);
      return { ...item, sourceId: source.id, platform: source.platform, sourceLabel: source.label, videoLabel: video.label,
        viewerLabel: viewer?.label || null, deviceModel: device?.model || null,
        contentFingerprint: crypto.createHash("sha256").update(`${source.platform}\n${source.url}\n${video.url}`).digest("hex") };
    });
    const run = { id: id(), planId, actorId: actor(this), state: "running", startedAt: new Date().toISOString(),
      startsAt: plan.startsAt, roundIntervalMinutes: plan.roundIntervalMinutes, endsAt: plan.endsAt, items };
    const runs = [...this.store.data.videoQaRuns]; let pruned = 0;
    if (runs.length >= 10) {
      const discard = runs.findIndex((row) => row.state !== "running");
      if (discard < 0) throw Error("มีรอบตรวจที่กำลังทำเต็ม 10 รอบ");
      runs.splice(discard, 1);
      pruned = 1;
    }
    const plans = plan.autoQueue && !plan.autoQueuedAt ? this.store.data.videoQaPlans.map((row) =>
      row.id === planId ? { ...row, autoQueuedAt: run.startedAt, autoRunId: run.id } : row) : this.store.data.videoQaPlans;
    saveAtomic(this, { videoQaRuns: [...runs, run], videoQaRunsPruned: this.store.data.videoQaRunsPruned + pruned,
      videoQaPlans: plans });
    if (pruned) this.log("VIDEO_QA_EVENT", { feature: "video_qa_run_pruned", outcome: "stopped", actorId: actor(this), count: this.store.data.videoQaRunsPruned });
    event(this, run, null, "video_qa_plan_started", "started");
    return { id: run.id };
  },
  videoQaTickQueue() {
    if (this.videoQaQueueRetryAfter > Date.now()) return;
    const plan = this.store.data.videoQaPlans.find((row) => row.autoQueue && !row.autoQueuedAt &&
      Date.parse(row.startsAt) <= Date.now());
    if (!plan) return;
    if (Date.parse(plan.endsAt) <= Date.now()) {
      saveAtomic(this, { videoQaPlans: this.store.data.videoQaPlans.map((row) => row.id === plan.id ?
        { ...row, autoQueue: false, autoQueueStoppedReason: "timeout" } : row) });
      this.log("VIDEO_QA_EVENT", { feature: "video_qa_queue_skipped", outcome: "skipped", reasonCode: "timeout", planId: plan.id,
        actorId: plan.autoActorId || "desktop" });
      return;
    }
    const owner = this.accounts?.find((entry) => entry.id === plan.autoActorId);
    if (this.accounts && (!owner || owner.expires <= Date.now() || owner.role === "viewer")) {
      saveAtomic(this, { videoQaPlans: this.store.data.videoQaPlans.map((row) => row.id === plan.id ?
        { ...row, autoQueue: false, autoQueueStoppedReason: "owner_unavailable" } : row) });
      this.log("VIDEO_QA_EVENT", { feature: "video_qa_queue_skipped", outcome: "skipped", reasonCode: "owner_unavailable", planId: plan.id,
        actorId: plan.autoActorId });
      return;
    }
    try {
      const result = this.access.context.run(owner, () => this.videoQaStart(plan.id, { queueOnly: true }));
      this.log("VIDEO_QA_EVENT", { feature: "video_qa_queue_created", outcome: "queued", planId: plan.id, runId: result.id,
        jobId: result.id, actorId: plan.autoActorId || "desktop" });
    } catch (error) {
      this.videoQaQueueRetryAfter = Date.now() + 5000;
      this.log("VIDEO_QA_EVENT", { feature: "video_qa_queue_failed", outcome: "failed", planId: plan.id,
        reasonCode: error?.unknown ? "connection" : "unknown", actorId: plan.autoActorId || "desktop" });
    }
  },
  videoQaBegin({ runId, itemId }) {
    this.access.require("operator");
    const nextRuns = structuredClone(this.store.data.videoQaRuns);
    const run = nextRuns.find((row) => row.id === runId), item = run?.items.find((row) => row.id === itemId);
    if (!run) throw Error("ไม่พบรอบตรวจ");
    if (run.state !== "running" || run.paused || Date.parse(run.endsAt) <= Date.now() || item?.state !== "queued")
      throw Error("รายการนี้ยังเริ่มไม่ได้หรือแผนหมดเวลา");
    if (Date.parse(run.startsAt) + (item.round - 1) * run.roundIntervalMinutes * 60000 > Date.now())
      throw Error("ยังไม่ถึงรอบเวลา");
    const status = checkDevice(this, item.deviceId);
    if (!status.ready) throw Error(status.reason);
    const video = this.store.data.videoQaVideos.find((row) => row.id === item.videoId);
    const source = this.store.data.videoQaSources.find((row) => row.id === video?.sourceId);
    if (!video?.active || !source?.active || !this.store.data.videoQaViewers.some((row) => row.deviceId === item.deviceId && row.platform === source.platform && row.active))
      throw Error("วิดีโอ แหล่ง หรือผู้ดูบนเครื่องไม่พร้อม");
    if (this.store.data.videoQaRuns.some((other) => other.items.some((row) => row.deviceId === item.deviceId && active.has(row.state))))
      throw Error("เครื่องนี้มีรายการตรวจที่ยังไม่จบ");
    const device = status.device;
    const stfGrant = device.source === "DeviceFarmer STF" ? this.stf.get(device.hostId)?.grant(device, actor(this)) : null;
    const lease = this.access.leases.get(item.deviceId);
    item.binding = { connectionId: device.connectionId, transportId: device.transportId, boxSession: device.boxSession,
      hostId: device.hostId, actorId: actor(this), generation: this.access.generation(item.deviceId),
      leaseUntil: lease?.until > Date.now() ? lease.until : null,
      stfReservation: stfGrant?.reservation, stfSession: stfGrant?.session };
    item.state = "opening"; item.startedAt = new Date().toISOString(); item.evidence = "operator_observation_pending";
    item.correlationId = id();
    saveAtomic(this, { videoQaRuns: nextRuns }); event(this, run, item, "video_qa_item_opening", "started");
    return publicItem(item);
  },
  videoQaRecord({ runId, itemId, state, reasonCode }) {
    this.access.require("operator");
    const nextRuns = structuredClone(this.store.data.videoQaRuns);
    const run = nextRuns.find((row) => row.id === runId), item = run?.items.find((row) => row.id === itemId);
    if (!run) throw Error("ไม่พบรอบตรวจ");
    if (!item || !active.has(item.state) || run.state !== "running") throw Error("รายการไม่ได้อยู่ระหว่างตรวจ");
    if (item.binding?.actorId !== actor(this) && this.access.actor().role !== "admin")
      throw Error("รายการนี้เป็นของผู้ใช้อื่น");
    if (bindingChanged(this, item)) { state = "unknown"; reasonCode = "connection"; }
    else if (run.paused && state !== "unknown") throw Error("แผนพักอยู่");
    else if (Date.parse(run.endsAt) <= Date.now()) { state = "unknown"; reasonCode = "timeout"; }
    const video = this.store.data.videoQaVideos.find((row) => row.id === item.videoId);
    const allowed = { opening: ["target_verified", "failed", "unknown"], target_verified: ["playing", "failed", "unknown"],
      playing: [video?.kind === "live" ? "monitored" : "completed", "failed", "unknown"] };
    if (!allowed[item.state].includes(state)) throw Error("ลำดับสถานะไม่ถูกต้อง");
    if (state === "monitored" && (!video.expectedSeconds || Date.now() - Date.parse(item.startedAt) < video.expectedSeconds * 1000))
      throw Error("ยังไม่ครบระยะเวลาเฝ้าดู Live");
    if (["failed", "unknown"].includes(state) && !["connection", "timeout", "session", "provider", "unknown", "user_cancelled", "login_required", "mfa_required", "captcha_required", "wrong_target", "frame_stale", "buffering", "ad_interruption", "popup_interruption", "access_restricted", "evidence_insufficient", "video_missing", "ui_changed"].includes(reasonCode))
      throw Error("ระบุรหัสเหตุผลที่อนุญาต");
    item.state = state; item.updatedAt = new Date().toISOString();
    item.evidence = ["completed", "monitored", "target_verified", "playing"].includes(state) ? "operator_confirmed" : undefined;
    if (reasonCode) item.reasonCode = reasonCode;
    if (terminal.has(state)) { item.finishedAt = item.updatedAt; delete item.binding; this.videoQaFrameHashes.delete(item.id); }
    finishRun(run); saveAtomic(this, { videoQaRuns: nextRuns });
    const feature = { target_verified: "video_qa_target_verified", playing: "video_qa_playback_started",
      completed: "video_qa_playback_completed", monitored: "video_qa_live_monitored",
      failed: "video_qa_item_failed", unknown: "video_qa_playback_unknown" }[state];
    event(this, run, item, feature, state === "completed" || state === "monitored" ? "succeeded" :
      state === "failed" ? "failed" : state === "unknown" ? "unknown" : "changed", reasonCode);
    return publicItem(item);
  },
  async videoQaObserve({ runId, itemId }) {
    this.access.require("operator");
    const original = this.store.data.videoQaRuns.find((row) => row.id === runId);
    const item = original?.items.find((row) => row.id === itemId);
    if (!original || original.state !== "running" || original.paused || !item || !["target_verified", "playing"].includes(item.state))
      throw Error("เริ่มตรวจวิดีโอและยืนยันเป้าหมายก่อนเก็บตัวอย่างภาพ");
    if (item.binding?.actorId !== actor(this) && this.access.actor().role !== "admin") throw Error("รายการนี้เป็นของผู้ใช้อื่น");
    if (bindingChanged(this, item)) throw Error("เครื่องหรือ session เปลี่ยนแล้ว ให้บันทึกไม่ทราบผล");
    if (item.lastFrameAt && Date.now() - Date.parse(item.lastFrameAt) < 2000) throw Error("รออย่างน้อย 2 วินาทีก่อนตรวจภาพอีกครั้ง");
    const device = this.devices().find((row) => row.id === item.deviceId);
    if (device.source === "DeviceFarmer STF") throw Error("ยังไม่รองรับการตรวจภาพ STF ในแผนนี้");
    const frame = await this.screenshot(item.deviceId, { connectionId: item.binding.connectionId, hostId: item.binding.hostId,
      videoQa: true, correlationId: item.correlationId });
    const currentRun = this.store.data.videoQaRuns.find((row) => row.id === runId);
    const currentItem = currentRun?.items.find((row) => row.id === itemId);
    if (currentRun?.state !== "running" || currentRun.paused || !["target_verified", "playing"].includes(currentItem?.state) ||
        currentItem.correlationId !== item.correlationId)
      throw Error("รายการตรวจเปลี่ยนหรือถูกยกเลิกระหว่างรับภาพ");
    if (bindingChanged(this, item)) throw Error("ภาพมาจากเครื่องหรือ session ที่เปลี่ยนแล้ว");
    if (typeof frame !== "string" || !frame.startsWith("data:image/") || frame.length > 8 * 1024 * 1024)
      throw Error("ภาพจากเครื่องไม่ถูกต้องหรือใหญ่เกินไป");
    const hash = crypto.createHash("sha256").update(frame).digest("hex");
    const previous = this.videoQaFrameHashes.get(item.id);
    const nextRuns = structuredClone(this.store.data.videoQaRuns);
    const nextItem = nextRuns.find((row) => row.id === runId).items.find((row) => row.id === itemId);
    nextItem.lastFrameAt = new Date().toISOString(); nextItem.frameSamples = (nextItem.frameSamples || 0) + 1;
    if (previous && previous !== hash) nextItem.frameChanges = (nextItem.frameChanges || 0) + 1;
    saveAtomic(this, { videoQaRuns: nextRuns });
    this.videoQaFrameHashes.set(item.id, hash);
    event(this, original, item, previous && previous !== hash ? "video_qa_frame_changed" : "video_qa_frame_sampled",
      previous ? previous !== hash ? "changed" : "unknown" : "started");
    return { sampledAt: nextItem.lastFrameAt, changed: previous ? previous !== hash : null,
      samples: nextItem.frameSamples, changes: nextItem.frameChanges || 0 };
  },
  videoQaControl({ runId, action }) {
    this.access.require("operator");
    const nextRuns = structuredClone(this.store.data.videoQaRuns);
    const run = nextRuns.find((row) => row.id === runId);
    if (!run) throw Error("ไม่พบรอบตรวจ");
    if (run.actorId !== actor(this) && this.access.actor().role !== "admin") throw Error("รอบตรวจนี้เป็นของผู้ใช้อื่น");
    if (run.state !== "running" || !["pause", "resume", "cancel"].includes(action)) throw Error("ควบคุมรอบตรวจไม่ได้");
    if (action === "pause") run.paused = true;
    if (action === "resume") {
      if (Date.parse(run.endsAt) <= Date.now()) throw Error("แผนหมดเวลา");
      run.paused = false;
    }
    if (action === "cancel") {
      run.state = "cancelled"; run.finishedAt = new Date().toISOString();
      for (const item of run.items) if (!terminal.has(item.state)) {
        item.state = active.has(item.state) ? "unknown" : "cancelled";
        item.reasonCode = "user_cancelled"; item.finishedAt = run.finishedAt; delete item.binding;
        this.videoQaFrameHashes.delete(item.id);
      }
    }
    saveAtomic(this, { videoQaRuns: nextRuns }); event(this, run, null, { cancel: "video_qa_plan_cancelled",
      pause: "video_qa_plan_paused", resume: "video_qa_plan_resumed" }[action], action === "cancel" ? "cancelled" : action === "pause" ? "stopped" : "started");
    return publicRun(run);
  },
  videoQaReport(runId) {
    this.access.require("admin");
    const run = this.store.data.videoQaRuns.find((row) => row.id === runId);
    if (!run) throw Error("ไม่พบรอบตรวจ");
    const counts = Object.fromEntries(["queued", "opening", "target_verified", "playing", "completed", "monitored", "failed", "unknown", "skipped", "cancelled"].map((state) =>
      [state, run.items.filter((item) => item.state === state).length]));
    const durations = run.items.filter((item) => item.startedAt && item.finishedAt).map((item) =>
      Date.parse(item.finishedAt) - Date.parse(item.startedAt)).filter((ms) => Number.isFinite(ms) && ms >= 0);
    return { schemaVersion: 1, generatedAt: new Date().toISOString(), kind: "operator-assisted-video-qa",
      platformViewsCertified: false, automaticPlaybackCompletion: false,
      runId: run.id, planId: run.planId, startedAt: run.startedAt, finishedAt: run.finishedAt || null,
      state: run.state, counts, averageDurationMs: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
      byRound: groupResults(run.items, "round"), byPlatform: groupResults(run.items, "platform"), bySource: groupResults(run.items, "sourceId"),
      byVideo: groupResults(run.items, "videoId"), byDevice: groupResults(run.items, "deviceId"),
      needsReview: run.items.filter((item) => ["failed", "unknown"].includes(item.state)).map((item) => item.id),
      items: run.items.map((item) => ({ itemId: item.id, sourceId: item.sourceId, videoId: item.videoId,
        round: item.round, platform: item.platform, sourceLabel: item.sourceLabel,
        videoLabel: item.videoLabel, viewerLabel: item.viewerLabel, deviceModel: item.deviceModel, contentFingerprint: item.contentFingerprint,
        deviceId: item.deviceId, state: item.state, reasonCode: item.reasonCode || null,
        evidence: item.evidence || null, frameSamples: item.frameSamples || 0, frameChanges: item.frameChanges || 0,
        startedAt: item.startedAt || null, finishedAt: item.finishedAt || null, correlationId: item.correlationId || null })) };
  },
  videoQaEndActor(actorId) {
    const nextRuns = structuredClone(this.store.data.videoQaRuns);
    let changed = false; const observations = [];
    for (const run of nextRuns) for (const item of run.items)
      if (active.has(item.state) && item.binding?.actorId === actorId) {
        item.state = "unknown"; item.reasonCode = "session"; item.finishedAt = new Date().toISOString(); delete item.binding;
        this.videoQaFrameHashes.delete(item.id); observations.push([run, item]);
        finishRun(run); changed = true;
      }
    if (changed) {
      saveAtomic(this, { videoQaRuns: nextRuns });
      for (const [run, item] of observations) event(this, run, item, "video_qa_playback_unknown", "unknown", "session");
    }
  },
};
