const test = require("node:test");
const assert = require("node:assert/strict");
const { agentEvidence } = require("../electron/diagnostic-agent-evidence.cjs");
const { readBoundedJson, MAX_DIAGNOSTIC_RESPONSE_BYTES } = require("../backend/bounded-json.cjs");
const { Coordinator } = require("../backend/core.cjs");

test("Agent evidence keeps the latest records and reports both known and uncounted truncation", () => {
  const correlationId = "00000000-0000-4000-8000-000000000123";
  const records = Array.from({ length: 503 }, (_, count) => ({ schemaVersion: 1,
    at: new Date(Date.UTC(2026, 0, 1, 0, 0, count)).toISOString(),
    code: "AGENT_ACTION", outcome: "succeeded", count, correlationId,
    actorId: "anon-0123456789abcdef", token: "FIXTURE_SECRET" }));
  const result = agentEvidence({ schemaVersion: 1, events: records.reverse(), truncated: true,
    truncatedCount: 4, lostEventsKnown: 2 }, 0, "source-alias", Buffer.alloc(32, 7));
  assert.equal(result.events.length, 500);
  assert.equal(result.events[0].count, 3);
  assert.equal(result.events.at(-1).count, 502);
  assert.equal(result.truncated, true);
  assert.equal(result.truncatedCount, 7);
  assert.equal(result.lostEventsKnown, 2);
  assert.equal(result.events[0].correlationId, correlationId);
  assert.notEqual(result.events[0].actorId, "anon-0123456789abcdef");
  assert(!JSON.stringify(result).includes("FIXTURE_SECRET"));
  const uncounted = agentEvidence({ schemaVersion: 1, events: [], truncated: true,
    truncatedCount: -10, lostEventsKnown: -20 }, 1, "other-source", Buffer.alloc(32, 8));
  assert.equal(uncounted.truncated, true);
  assert.equal(uncounted.truncatedCount, 0);
  assert.equal(uncounted.lostEventsKnown, 0);
  const within = agentEvidence({ schemaVersion: 1, events: records }, 1, "other-source", Buffer.alloc(32, 8),
    { from: "2026-01-01T00:00:00.000Z", to: "2026-01-01T00:00:00.000Z" });
  assert.deepEqual(within.events.map((row) => row.count), [0]);
  assert.throws(() => agentEvidence({ schemaVersion: 0, events: [] }, 0, "old", Buffer.alloc(32)), /Invalid/);
});

test("Agent diagnostic response is bounded by declared and streamed bytes", async () => {
  const small = new Response(JSON.stringify({ schemaVersion: 1, events: [] }));
  assert.equal((await readBoundedJson(small)).schemaVersion, 1);
  const declared = new Response("{}", { headers: { "content-length": String(MAX_DIAGNOSTIC_RESPONSE_BYTES + 1) } });
  await assert.rejects(readBoundedJson(declared), /exceeds diagnostic limit/);
  const oversized = new Response("x".repeat(MAX_DIAGNOSTIC_RESPONSE_BYTES + 1));
  await assert.rejects(readBoundedJson(oversized), /exceeds diagnostic limit/);
  const host = { id: "fixture-host", kind: "agent", url: "http://127.0.0.1:1234" };
  const context = { remoteTokens: new Map([[host.id, "fixture-token"]]),
    fetchImpl: async () => new Response("x".repeat(MAX_DIAGNOSTIC_RESPONSE_BYTES + 1)) };
  await assert.rejects(Coordinator.prototype.requestHost.call(context, host, "GET", "/v1/diagnostic?hours=24"),
    /exceeds diagnostic limit/);
});
