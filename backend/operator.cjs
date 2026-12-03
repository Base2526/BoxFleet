const fs = require("node:fs");
const https = require("node:https");
const { authenticate } = require("./access.cjs");
function startOperator(c, file) {
  if (!file) return null;
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  const accounts = config.accounts.map((a) => {
    if (
      !a.id ||
      !["viewer", "operator", "admin"].includes(a.role) ||
      typeof a.token !== "string" ||
      a.token.length < 32 ||
      !Number.isFinite(Date.parse(a.expires))
    )
      throw Error("ตรวจการตั้งค่าบัญชี operator");
    return { ...a, expires: Date.parse(a.expires) };
  });
  c.accounts = accounts;
  const server = https.createServer(
    { cert: fs.readFileSync(config.cert), key: fs.readFileSync(config.key) },
    async (req, res) => {
      const feature = { "/v1/preview": "operator_preview", "/v1/batch": "operator_batch",
        "/v1/macro": "operator_macro", "/v1/reserve": "operator_reserve" }[req.url];
      let stage = "authorization";
      const reply = (n, v) => {
        if (feature && n < 300) c.log("OPERATOR_FEATURE", { feature, stage: "completed", outcome: "succeeded", actorId: actor?.id });
        res.writeHead(n, {
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        res.end(JSON.stringify(v));
      };
      let actor;
      try {
        actor = authenticate(req.headers.authorization, accounts);
        stage = "validation";
      } catch {
        c.log("OPERATOR_ACCESS_DENIED", { outcome: "denied", reasonCode: "session" });
        if (feature) c.log("OPERATOR_FEATURE", { feature, stage, outcome: "denied", reasonCode: "session" });
        return reply(401, { error: "กรุณายืนยันตัวตน" });
      }
      try {
        await c.access.context.run(actor, async () => {
          if (req.method === "GET" && req.url === "/v1/devices")
            return reply(200, c.devices());
          if (req.method === "GET" && req.url === "/v1/jobs")
            return reply(
              200,
              c.store.data.jobs
                .filter((j) => j.actor === actor.id || actor.role === "admin")
                .map((j) => ({
                  id: j.id,
                  state: j.state,
                  targets: j.targets.map((t) => ({
                    id: t.deviceId,
                    state: t.state,
                  })),
                })),
            );
          if (req.method !== "POST") return reply(404, {});
          if (req.url !== "/v1/preview") c.access.require("operator");
          let data = "";
          for await (const chunk of req) {
            data += chunk;
            if (data.length > 65536) throw Error("ข้อมูลเกินขนาด");
          }
          const input = JSON.parse(data);
          if (req.url === "/v1/reserve") {
            stage = "dispatch";
            await c.reserve(input.deviceId, input.minutes);
            return reply(200, { ok: true });
          }
          if (req.url === "/v1/preview") {
            stage = "dispatch";
            const rows = c.preview(input);
            if (actor.role === "viewer")
              for (const row of rows)
                row.steps = row.steps.map(({ type, supported, reason }) => ({
                  type,
                  supported,
                  reason,
                }));
            return reply(200, rows);
          }
          if (!["/v1/batch", "/v1/macro"].includes(req.url))
            return reply(404, {});
          // Remote users may only use public input commands, never host filesystem paths.
          const steps = c.preview(input);
          if (
            steps.some((d) =>
              d.steps.some((s) =>
                ["install", "push", "helper-remove"].includes(s.type),
              ),
            )
          )
            throw Error("คำสั่งนี้ต้องใช้หน้าจอผู้ดูแล");
          if (input.deviceIds.length > 1 && input.confirm !== true)
            throw Error("กรุณาตรวจรายชื่อและยืนยัน");
          stage = "dispatch";
          return reply(
            202,
            input.macroId ? await c.runMacro(input) : await c.batch(input),
          );
        });
      } catch (e) {
        c.log("OPERATOR_REQUEST_REJECTED", { outcome: "failed", reasonCode: "unknown", actorId: actor.id });
        if (feature) c.log("OPERATOR_FEATURE", { feature, stage, outcome: "failed", reasonCode: "unknown", actorId: actor.id });
        reply(403, { error: e.message });
      }
    },
  );
  server.listen(config.port ?? 4780, config.bind || "127.0.0.1");
  return server;
}
module.exports = { startOperator };
