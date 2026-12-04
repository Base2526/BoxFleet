const http = require("node:http");
const https = require("node:https");
const fs = require("node:fs");
const crypto = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const { DiagnosticLog } = require("./diagnostic-log.cjs");
const { DeviceAgent } = require("./core.cjs");
const { SimProvider } = require("./providers.cjs");
const { env } = require("./env.cjs");

const token = env("AGENT_TOKEN");
const certFile = env("TLS_CERT");
const keyFile = env("TLS_KEY");
const bind = env("AGENT_BIND") || "127.0.0.1";
const port = Number(env("AGENT_PORT") || 4777);
if (!token || token.length < 16)
  throw new Error(
    "Set BOXFLEET_AGENT_TOKEN to a random value of at least 16 characters",
  );
if (bind !== "127.0.0.1" && (!certFile || !keyFile))
  throw new Error(
    "LAN binding requires BOXFLEET_TLS_CERT and BOXFLEET_TLS_KEY",
  );
if (!Number.isInteger(port) || port < 0 || port > 65535)
  throw new Error("Invalid agent port");

const provider = require("./fleet.cjs").createProvider();
const agent = new DeviceAgent({
  hostId: env("HOST_ID") || "agent",
  provider,
});
const agentLog = new DiagnosticLog(env("AGENT_LOG_DIR") || path.join(os.homedir(), ".boxfleet-agent"));
if (agentLog.beginRun()) agentLog.record("AGENT_PREVIOUS_RUN_INCOMPLETE", { outcome: "interrupted", reasonCode: "unknown" });
agentLog.record("AGENT_STARTED", { outcome: "started", hostId: agent.hostId });
let exportBusy = false;
agent.start();

function authorized(header) {
  const provided = String(header || "").replace(/^Bearer /, "");
  const left = Buffer.from(token);
  const right = Buffer.from(provided);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
function json(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}
async function body(request) {
  const chunks = [];
  let length = 0;
  for await (const part of request) {
    chunks.push(part);
    length += part.length;
    if (length > 46 * 1024 * 1024) throw new Error("Request too large");
  }
  return length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}
require("./transfer.cjs").reapTransfers();
const handler = async (request, response) => {
  let correlationId, feature, featureStage = "validation";
  const log = (event) => {
    if (correlationId) agentLog.record("AGENT_ACTION", { correlationId, hostId: agent.hostId,
      feature: "agent_action", outcome: event === "action-received" ? "started" :
        event === "action-completed" ? "succeeded" : event === "action-unknown" ? "unknown" : "failed" });
  };
  const logFeature = (outcome) => {
    if (feature) agentLog.record("AGENT_FEATURE", { feature, outcome,
      stage: outcome === "succeeded" ? "completed" : featureStage,
      correlationId, hostId: agent.hostId });
  };
  if (!authorized(request.headers.authorization))
    return json(response, 401, { error: "Unauthorized" });
  try {
    if (request.method === "GET" && request.url?.startsWith("/v1/diagnostic?")) {
      const url = new URL(request.url, "http://127.0.0.1");
      const hours = Number(url.searchParams.get("hours"));
      if (![24, 168, 336].includes(hours)) return json(response, 400, { error: "Invalid diagnostic range" });
      return json(response, 200, await agentLog.export(hours, 500));
    }
    if (request.method === "GET" && request.url === "/v1/health")
      return json(response, 200, {
        ok: true,
        hostId: agent.hostId,
        simulator: provider instanceof SimProvider,
        tools: agent.tools,
      });
    if (request.method === "GET" && request.url === "/v1/devices")
      return json(response, 200, {
        protocol: 2,
        mediaBinding: 1,
        diagnosticStatus: agentLog.status(),
        metrics: {
          ...require("./metrics.cjs").metrics(),
          ...require("./resources.cjs").resources(),
        },
        at: agent.lastRefresh,
        devices: agent.devices.map((device) => agent.media.supports60(device)
          ? { ...device, capabilities: [...(device.capabilities || []), "fps-60"] } : device),
        lastError: agent.lastError,
      });
    if (request.method === "POST" && request.url === "/v1/wireless") {
      const input = await body(request);
      feature = input.mode === "pair" ? "wireless_pair" : input.mode === "connect" ? "wireless_connect" : null;
      correlationId = feature ? input.correlationId : undefined;
      logFeature("started");
      if (provider instanceof SimProvider) throw Error("Agent อยู่ในโหมดจำลอง");
      featureStage = "dispatch";
      const result = await require("./wireless.cjs").wireless(input);
      logFeature("succeeded");
      return json(response, 200, result);
    }
    if (request.method === "POST" && request.url === "/v1/media") {
      const m = await body(request);
      feature = m.op === "open" ? "live_open" : m.op === "stop" ? "live_stop" : null;
      correlationId = feature ? m.correlationId : undefined;
      logFeature("started");
      if (m.op === "probe60")
        return json(response, 200, await agent.media.probe60(m.serial, m.connectionId, m.transportId));
      if (m.op === "read")
        return json(response, 200, agent.media.read(m.id, m.after));
      if (m.op === "open") {
        if (!m.connectionId || !m.transportId)
          throw Error("อัปเดต Coordinator เพื่อยืนยันการเชื่อมต่อของจอ");
        featureStage = "dispatch";
        const session = agent.media.open(m.serial, m.profile, m.connectionId, m.transportId);
        logFeature("succeeded");
        return json(response, 200, session);
      }
      if (m.op === "stop") {
        featureStage = "dispatch";
        agent.media.stop(m.id);
        logFeature("succeeded");
        return json(response, 200, {});
      }
    }
    if (request.method === "POST" && request.url === "/v1/action") {
      const input = await body(request);
      if (input.action?.type === "app-export-bundle" && provider instanceof SimProvider)
        throw Error("ส่งออก APK ใช้กับ Android จริงเท่านั้น");
      if (input.action?.type === "app-export-bundle") {
        if (exportBusy) throw Error("Agent กำลังส่งออก APK อีกงานหนึ่ง");
        exportBusy = true;
      }
      if (/^[a-f0-9-]{36}$/.test(input.correlationId || ""))
        correlationId = input.correlationId;
      log("action-received");
      const dispatch = (action) =>
        agent.action(
          input.serial,
          action,
          input.transportId,
          input.connectionId,
        );
      let result;
      try {
        result = ["push", "install"].includes(input.action?.type)
          ? await require("./transfer.cjs").unpack(input.asset, (file) =>
              dispatch({ type: input.action.type, file, mediaScan: input.action.type === "push" && input.action.mediaScan === true }),
            )
          : await dispatch(input.action);
      } finally {
        if (input.action?.type === "app-export-bundle") exportBusy = false;
      }
      log("action-completed");
      return json(response, 200, {
        result,
        correlationId: input.correlationId,
      });
    }
    if (request.method === "POST" && request.url === "/v1/detail") {
      const input = await body(request);
      return json(response, 200, { device: await agent.enrich(input.serial) });
    }
    if (request.method === "POST" && request.url === "/v1/screenshot") {
      const input = await body(request);
      if (input.videoQa === true && typeof input.correlationId === "string" &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.correlationId)) {
        feature = "video_qa_frame_sampled";
        correlationId = input.correlationId;
      }
      const image = await agent.screenshot(input.serial, input.connectionId);
      logFeature("succeeded");
      return json(response, 200, { image });
    }
    return json(response, 404, { error: "Not found" });
  } catch (error) {
    if (feature) logFeature(error.unknown ? "unknown" : "failed");
    else log(error.unknown ? "action-unknown" : "action-failed");
    return json(response, 400, {
      correlationId,
      error: error.message,
      unknown: error.unknown === true,
    });
  }
};
const server =
  certFile && keyFile
    ? https.createServer(
        { cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) },
        handler,
      )
    : http.createServer(handler);
server.listen(port, bind, () =>
  process.stdout.write(
    `BoxFleet agent listening on ${certFile ? "https" : "http"}://${bind}:${server.address().port}\n`,
  ),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    agentLog.record("AGENT_STOPPED", { outcome: "stopped", hostId: agent.hostId });
    agentLog.close().finally(() => agentLog.finishRun());
    agent.close();
    server.close();
  });
