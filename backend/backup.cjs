const { z } = require("zod");
const str = z.string().min(1).max(1024),
  key = str.refine(
    (s) => !["__proto__", "prototype", "constructor"].includes(s),
  );
const device = z.object({
  serial: str,
  source: str.optional(),
  providerName: str.optional(),
  routeApproved: z.boolean().optional(),
  routeGroup: str.optional(),
  hostId: str,
  model: z.string().optional(),
  name: z.string().optional(),
  deviceName: z.string().optional(),
  systemVersion: z.string().optional(),
  platform: z.string().optional(),
  usbPath: z.string().nullish(),
  location: z.string().optional(),
  slot: z.number().int().min(1).max(200).nullish(),
  note: z.string().optional(),
  groupId: str.nullish(),
  tags: z.array(str).optional(),
  lastSeen: z.string().nullish(),
});
const row = z.object({ id: key });
const action = z.object({ type: str }).passthrough();
const job = row
  .extend({
    action,
    state: str,
    targets: z.array(
      z
        .object({
          deviceId: key,
          state: str,
          steps: z
            .array(
              z
                .object({
                  command: action,
                  state: str,
                  attempts: z.array(z.object({ state: str }).passthrough()),
                })
                .passthrough(),
            )
            .optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();
const commandProfile = z.object({
  maxConcurrent: z.number().int().min(1).max(32),
  hostConcurrent: z.number().int().min(1).max(32),
  delayMs: z.number().int().min(0).max(60000),
  timeoutMs: z.number().int().min(1000).max(120000),
  fps: z.union([z.literal(5), z.literal(10), z.literal(20)]),
  mbps: z.union([1, 2, 4, 8].map((n) => z.literal(n))),
  width: z.union([360, 540, 720].map((n) => z.literal(n))),
});
const backup = z.object({
  version: z.literal(1),
  audit: z
    .array(
      z.object({
        correlationId: str,
        at: str,
        actor: str,
        deviceId: key,
        hostId: str,
        type: str,
        state: str,
        finishedAt: str.optional(),
        sentAt: str.optional(),
        result: str.optional(),
      }),
    )
    .default([]),
  devices: z.record(key, device),
  groups: z.array(row.extend({ name: str })),
  identities: z
    .array(
      row.extend({
        hostId: str,
        serial: str,
        usbPath: str.nullish(),
        providerName: str.optional(),
        history: z.array(str).optional(),
        confirmed: z.boolean().optional(),
      }),
    )
    .default([]),
  deviceEvents: z
    .array(
      row.extend({
        deviceId: key,
        serial: str,
        to: str,
        at: str,
        from: str.nullish(),
        hostId: str.optional(),
      }),
    )
    .default([]),
  hosts: z
    .array(
      row.extend({
        name: str,
        kind: z.enum(["stf", "agent"]).optional(),
        url: z.url().refine((v) => {
          const u = new URL(v);
          return (
            !u.username &&
            !u.password &&
            (u.protocol === "https:" ||
              (u.protocol === "http:" && u.hostname === "127.0.0.1"))
          );
        }),
      }),
    )
    .default([]),
  jobs: z.array(job).default([]),
  macros: z
    .array(
      row.extend({
        name: str,
        actor: str.optional(),
        steps: z.array(action),
        version: z.number().int().positive(),
        retryCount: z.number().int().min(0).max(3).optional(),
        kind: z.enum(["script"]).optional(),
        speed: z.number().min(0.25).max(4).optional(),
        history: z
          .array(z.object({ version: z.number(), steps: z.array(action) }))
          .optional(),
      }),
    )
    .default([]),
  commands: z.array(row.extend({ name: str, actor: str.optional(), action })).default([]),
  schedules: z
    .array(
      row.extend({
        macroId: key,
        deviceIds: z.array(key),
        intervalMinutes: z.number().int().min(1).max(10080),
        enabled: z.boolean(),
        nextRunAt: str,
        actor: str.optional(),
        version: z.number().int().positive().optional(),
        lastJobId: str.optional(),
      }),
    )
    .default([]),
  videoQaSources: z.array(row.extend({ platform: z.enum(["facebook", "instagram", "tiktok", "shopee"]),
    kind: z.enum(["page", "account", "shop"]), label: z.string().min(1).max(100), url: str,
    active: z.boolean(), createdAt: str })).max(2000).default([]),
  videoQaVideos: z.array(row.extend({ sourceId: key, kind: z.enum(["video", "reel", "live"]),
    label: z.string().min(1).max(100), url: str, order: z.number().int().min(1).max(100000),
    expectedSeconds: z.number().int().min(1).max(86400).nullable(), active: z.boolean(), createdAt: str })).max(5000).default([]),
  videoQaViewers: z.array(row.extend({ deviceId: key, platform: z.enum(["facebook", "instagram", "tiktok", "shopee"]),
    label: z.string().min(1).max(100), active: z.boolean(), createdAt: str })).max(800).default([]),
  videoQaPlans: z.array(row.extend({ name: z.string().min(1).max(100), mode: z.enum(["distribute", "compare"]),
    videoIds: z.array(key).min(1).max(2000), deviceIds: z.array(key).min(1).max(200),
    maxRounds: z.number().int().min(1).max(20), startsAt: str, roundIntervalMinutes: z.number().int().min(0).max(10080),
    endsAt: str, autoQueue: z.boolean().optional(), autoActorId: str.optional(), autoQueuedAt: str.optional(),
    autoRunId: key.optional(), autoQueueStoppedReason: z.enum(["timeout", "owner_unavailable"]).optional(),
    createdAt: str })).max(100).default([]),
  videoQaRuns: z.array(row.extend({ planId: key, actorId: str, state: str, startedAt: str,
    startsAt: str, roundIntervalMinutes: z.number().int().min(0).max(10080), endsAt: str,
    finishedAt: str.optional(), paused: z.boolean().optional(), items: z.array(z.object({
      id: key, videoId: key, deviceId: key, round: z.number().int().min(1).max(20), state: str,
      startedAt: str.optional(), updatedAt: str.optional(), finishedAt: str.optional(), evidence: str.optional(),
      reasonCode: str.optional(), correlationId: str.optional(), binding: z.object({ connectionId: str.optional(), transportId: z.union([str, z.number()]).optional(),
        boxSession: str.optional(), hostId: str, actorId: str, generation: z.number().int().min(0).optional(),
        leaseUntil: z.number().nullable().optional(), stfReservation: str.optional(), stfSession: str.optional() }).optional(),
      lastFrameAt: str.optional(), frameSamples: z.number().int().min(0).optional(), frameChanges: z.number().int().min(0).optional(),
      sourceId: key.optional(), platform: z.enum(["facebook", "instagram", "tiktok", "shopee"]).optional(),
      sourceLabel: str.optional(), videoLabel: str.optional(), viewerLabel: str.nullable().optional(),
      deviceModel: str.nullable().optional(),
      contentFingerprint: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    })).max(2000) })).max(10).default([]),
  videoQaRunsPruned: z.number().int().min(0).default(0),
  settings: z
    .object({
      profiles: z.record(key, commandProfile),
      delayMs: z.number().int().min(0).max(60000),
      timeoutMs: z.number().int().min(1000).max(120000),
      maxConcurrent: z.number().int().min(1).max(32),
      thumbnailInterval: z.number().min(1000).max(60000),
      theme: z.enum(["dark", "light"]),
      downloadDir: z.string(),
      language: z.string(),
      fps: z.number(),
      width: z.number(),
      mbps: z.number(),
      sort: z.string(),
      layout: z.array(key).max(5000),
      statusOnly: z.boolean(),
      captureFailures: z.boolean(),
      snippets: z.string(),
      keys: z.record(z.enum(["home", "back", "recent"]), z.string().max(1)),
      hostConcurrent: z.number().int().min(1).max(32),
    })
    .partial()
    .optional(),
});
function validateBackup(input) {
  const r = backup.safeParse(input);
  if (!r.success)
    throw Error("ไฟล์สำรองผิดรูปแบบที่ " + r.error.issues[0].path.join("."));
  for (const table of [
    "identities",
    "hosts",
    "macros",
    "commands",
    "groups",
    "schedules",
    "videoQaSources", "videoQaVideos", "videoQaViewers", "videoQaPlans", "videoQaRuns",
  ]) {
    const ids = r.data[table].map((row) => row.id);
    if (new Set(ids).size !== ids.length) throw Error("รหัสซ้ำใน " + table);
  }
  const slots = Object.values(r.data.devices).map((d) => d.slot).filter((n) => n != null);
  if (new Set(slots).size !== slots.length) throw Error("หมายเลขช่องซ้ำในทะเบียน");
  for (const command of r.data.commands)
    require("./commands.cjs").validateCommand(command.action);
  for (const macro of r.data.macros)
    if (macro.kind === "script") {
      if ((macro.speed ?? 1) !== 1 || (macro.retryCount ?? 0) !== 0)
        throw Error("สคริปต์ในไฟล์สำรองเกินขอบเขต");
      require("./script.cjs").compileScript(macro.steps);
    }
  const qa = require("./video-qa.cjs");
  const sourceKeys = new Set(), videoKeys = new Set(), viewerKeys = new Set();
  for (const source of r.data.videoQaSources) {
    const checked = qa.sourceInput(source);
    if (checked.url !== source.url) throw Error("ลิงก์แหล่งคอนเทนต์ไม่ถูกต้อง");
    const identity = `${source.platform}\n${source.url}`;
    if (sourceKeys.has(identity)) throw Error("แหล่งคอนเทนต์ซ้ำในไฟล์สำรอง");
    sourceKeys.add(identity);
  }
  for (const video of r.data.videoQaVideos) {
    const checked = qa.videoInput(video, r.data.videoQaSources);
    if (checked.url !== video.url) throw Error("ลิงก์วิดีโอไม่ถูกต้อง");
    const identity = `${video.sourceId}\n${video.url}`;
    if (videoKeys.has(identity)) throw Error("วิดีโอซ้ำในไฟล์สำรอง");
    videoKeys.add(identity);
  }
  for (const viewer of r.data.videoQaViewers) {
    const identity = `${viewer.deviceId}\n${viewer.platform}`;
    if (viewerKeys.has(identity)) throw Error("ตัวตนผู้ดูซ้ำในไฟล์สำรอง");
    viewerKeys.add(identity);
  }
  for (const plan of r.data.videoQaPlans)
    if (!Number.isFinite(Date.parse(plan.startsAt)) || !Number.isFinite(Date.parse(plan.endsAt)) ||
        Date.parse(plan.startsAt) >= Date.parse(plan.endsAt) ||
        Date.parse(plan.startsAt) + (plan.maxRounds - 1) * plan.roundIntervalMinutes * 60000 > Date.parse(plan.endsAt) ||
        plan.videoIds.some((id) => !r.data.videoQaVideos.some((video) => video.id === id)) ||
        new Set(plan.videoIds).size !== plan.videoIds.length || new Set(plan.deviceIds).size !== plan.deviceIds.length ||
        plan.videoIds.length * plan.maxRounds * (plan.mode === "compare" ? plan.deviceIds.length : 1) > 2000)
      throw Error("แผนตรวจอ้างวิดีโอที่ไม่มีในทะเบียน");
  for (const run of r.data.videoQaRuns) {
    if (!r.data.videoQaPlans.some((plan) => plan.id === run.planId) ||
        !Number.isFinite(Date.parse(run.startsAt)) || !Number.isFinite(Date.parse(run.endsAt)) ||
        Date.parse(run.startsAt) >= Date.parse(run.endsAt) ||
        new Set(run.items.map((item) => item.id)).size !== run.items.length)
      throw Error("รอบตรวจในไฟล์สำรองไม่ถูกต้อง");
    for (const item of run.items)
      if (!r.data.videoQaVideos.some((video) => video.id === item.videoId) ||
          !["queued", "opening", "target_verified", "playing", "completed", "monitored", "failed", "unknown", "skipped", "cancelled"].includes(item.state) ||
          (["completed", "monitored"].includes(item.state) && item.evidence !== "operator_confirmed"))
        throw Error("ผลตรวจวิดีโอในไฟล์สำรองไม่ถูกต้อง");
  }
  return r.data;
}
module.exports = { validateBackup, settingsSchema: backup.shape.settings };
