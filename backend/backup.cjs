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
  return r.data;
}
module.exports = { validateBackup, settingsSchema: backup.shape.settings };
