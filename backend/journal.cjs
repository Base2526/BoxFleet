const { randomUUID } = require("node:crypto");
function planSteps(commands, previous, restart) {
  if (previous && !previous.steps && !restart)
    throw Error("งานรุ่นเดิมไม่มีผลรายขั้น ตรวจรายการแล้วเลือกเริ่มใหม่ทั้ง Macro");
  if (previous?.steps)
    return previous.steps.map((old) => ({
      command: structuredClone(old.command),
      state: !restart && old.state === "succeeded" ? "succeeded" : "queued",
      attempts: structuredClone(old.attempts || []),
    }));
  return commands.map((command) => ({
    command,
    state: "queued",
    attempts: [],
  }));
}
function registerJob(store, job, previous) {
  const oldJobs = store.data.jobs;
  const selected =
    previous?.targets.filter((t) =>
      job.targets.some((x) => x.deviceId === t.deviceId),
    ) || [];
  if (selected.some((t) => t.retryJobId))
    throw Error("สร้างงานส่งซ้ำแล้ว ตรวจผลจากงานล่าสุด");
  for (const t of selected) t.retryJobId = job.id;
  if (previous) job.retryOf = previous.id;
  job.journalVersion = 1;
  const history = [...oldJobs, job];
  store.data.jobs = history.filter(
    (j, i) => j.state === "running" || i >= history.length - 200,
  );
  try {
    store.save();
  } catch (e) {
    for (const t of selected) delete t.retryJobId;
    store.data.jobs = oldJobs;
    throw e;
  }
}
function beginAttempt(step, job, target) {
  const attempt = {
    id: randomUUID(),
    state: "queued",
    startedAt: new Date().toISOString(),
    jobId: job.id,
    actor: job.actor,
    correlationId: target.correlationId,
  };
  step.attempts.push(attempt);
  step.state = "running";
  return attempt;
}
function interrupted(target) {
  if (target.steps) {
    for (const s of target.steps) {
      if (["queued", "running"].includes(s.state)) {
        const a = s.attempts.at(-1);
        s.state = a?.state === "sending" ? "unknown" : "cancelled";
        if (a && ["queued", "sending"].includes(a.state)) a.state = s.state;
      }
    }
    if (target.steps.some((s) => s.state === "unknown")) return "unknown";
    if (target.steps.some((s) => s.state === "failed")) return "failed";
    if (
      target.steps.length &&
      target.steps.every((s) => s.state === "succeeded")
    )
      return "succeeded";
    return "cancelled";
  }
  return target.dispatchState === "sending"
    ? "unknown"
    : target.dispatchState || "cancelled";
}
module.exports = { planSteps, registerJob, beginAttempt, interrupted };
