const http = require("node:http");
const https = require("node:https");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { DeviceAgent } = require("./core.cjs");
const { SimProvider } = require("./providers.cjs");

const token = process.env.BOX_PHONE_AGENT_TOKEN;
const certFile = process.env.BOX_PHONE_TLS_CERT;
const keyFile = process.env.BOX_PHONE_TLS_KEY;
const bind = process.env.BOX_PHONE_AGENT_BIND || "127.0.0.1";
const port = Number(process.env.BOX_PHONE_AGENT_PORT || 4777);
if (!token || token.length < 16)
  throw new Error(
    "Set BOX_PHONE_AGENT_TOKEN to a random value of at least 16 characters",
  );
if (bind !== "127.0.0.1" && (!certFile || !keyFile))
  throw new Error(
    "LAN binding requires BOX_PHONE_TLS_CERT and BOX_PHONE_TLS_KEY",
  );
if (!Number.isInteger(port) || port < 0 || port > 65535)
  throw new Error("Invalid agent port");

const provider = require("./fleet.cjs").createProvider();
const agent = new DeviceAgent({
  hostId: process.env.BOX_PHONE_HOST_ID || "agent",
  provider,
});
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
  let correlationId;
  const log = (event) => {
    if (correlationId)
      process.stdout.write(
        JSON.stringify({ at: new Date(), correlationId, event }) + "\n",
      );
  };
  if (!authorized(request.headers.authorization))
    return json(response, 401, { error: "Unauthorized" });
  try {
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
        metrics: {
          ...require("./metrics.cjs").metrics(),
          ...require("./resources.cjs").resources(),
        },
        at: agent.lastRefresh,
        devices: agent.devices.map((device) => agent.media.supports60(device)
          ? { ...device, capabilities: [...(device.capabilities || []), "fps-60"] } : device),
        lastError: agent.lastError,
      });
    if (request.url === "/v1/wireless" && provider instanceof SimProvider)
      throw Error("Agent อยู่ในโหมดจำลอง");
    if (request.method === "POST" && request.url === "/v1/wireless")
      return json(
        response,
        200,
        await require("./wireless.cjs").wireless(await body(request)),
      );
    if (request.method === "POST" && request.url === "/v1/media") {
      const m = await body(request);
      if (m.op === "probe60")
        return json(response, 200, await agent.media.probe60(m.serial, m.connectionId, m.transportId));
      if (m.op === "read")
        return json(response, 200, agent.media.read(m.id, m.after));
      if (m.op === "open") {
        if (!m.connectionId || !m.transportId)
          throw Error("อัปเดต Coordinator เพื่อยืนยันการเชื่อมต่อของจอ");
        return json(
          response,
          200,
          agent.media.open(m.serial, m.profile, m.connectionId, m.transportId),
        );
      }
      if (m.op === "stop") {
        agent.media.stop(m.id);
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
      return json(response, 200, {
        image: await agent.screenshot(input.serial, input.connectionId),
      });
    }
    return json(response, 404, { error: "Not found" });
  } catch (error) {
    log(error.unknown ? "action-unknown" : "action-failed");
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
    `Box Phone agent listening on ${certFile ? "https" : "http"}://${bind}:${server.address().port}\n`,
  ),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    agent.close();
    server.close();
  });
