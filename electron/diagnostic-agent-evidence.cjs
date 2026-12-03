const crypto = require("node:crypto");
const { safeRecord, SCHEMA_VERSION } = require("../backend/diagnostic-log.cjs");

const MAX_AGENT_EVENTS = 500;
function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function agentEvidence(remote, sourceIndex, sourceAlias, aliasSalt, range) {
  if (remote?.schemaVersion !== SCHEMA_VERSION || !Array.isArray(remote.events))
    throw Error("Invalid agent evidence");
  const events = remote.events
    .filter((row) => row && typeof row.at === "string" &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(row.at) && !Number.isNaN(Date.parse(row.at)) &&
      (!range || (Date.parse(row.at) >= Date.parse(range.from) && Date.parse(row.at) <= Date.parse(range.to))))
    .map((row) => safeRecord(row.code, row, row.at))
    .filter(Boolean)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const omitted = Math.max(0, events.length - MAX_AGENT_EVENTS);
  const latest = events.slice(-MAX_AGENT_EVENTS);
  for (const row of latest)
    for (const key of ["deviceId", "hostId", "actorId", "connectionId", "sessionId"])
      if (row[key]) row[key] = crypto.createHmac("sha256", aliasSalt)
        .update(`${sourceIndex}:${key}:${row[key]}`).digest("hex").slice(0, 16);
  const truncatedCount = safeCount(remote.truncatedCount) + omitted;
  return { sourceIndex, sourceAlias, status: "available", schemaVersion: SCHEMA_VERSION,
    truncated: remote.truncated === true || truncatedCount > 0,
    truncatedCount, lostEventsKnown: safeCount(remote.lostEventsKnown), events: latest };
}

module.exports = { agentEvidence, MAX_AGENT_EVENTS };
