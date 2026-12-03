const test = require("node:test");
const assert = require("node:assert/strict");
const { checkBinding, checkAction } = require("../backend/detached.cjs");
const { validateCommand } = require("../backend/commands.cjs");

test("detached input rejects changed identity, transport, session and actor", () => {
  const entry = { deviceId: "id-a", connectionId: "c1", transportId: "t1", boxSession: "s1", hostId: "h1", actorId: "alice" };
  const device = { id: "id-a", connectionId: "c1", transportId: "t1", boxSession: "s1", hostId: "h1", state: "device" };
  assert.doesNotThrow(() => checkBinding(entry, device, "alice"));
  for (const change of [{ id: "id-b" }, { connectionId: "c2" }, { transportId: "t2" },
    { boxSession: "s2" }, { hostId: "h2" }, { identityPending: true }, { state: "offline" }])
    assert.throws(() => checkBinding(entry, { ...device, ...change }, "alice"), /session เปลี่ยน/);
  assert.throws(() => checkBinding(entry, device, "bob"), /session เปลี่ยน/);
});

test("detached and saved commands admit only bounded capabilities", () => {
  const caps = ["tap", "text", "clipboard-copy", "notifications-open"];
  assert.doesNotThrow(() => checkAction({ type: "clipboard-copy" }, caps));
  assert.doesNotThrow(() => checkAction({ type: "text", text: "hello" }, caps));
  assert.throws(() => checkAction({ type: "notifications-close" }, caps), /ไม่รองรับ/);
  assert.throws(() => checkAction({ type: "text", text: "x".repeat(2001) }, caps), /ไม่รองรับ/);
  assert.throws(() => checkAction({ type: "shell", command: "id" }, caps), /ไม่รองรับ/);
  assert.deepEqual(validateCommand({ type: "notifications-open", command: "ignored" }), { type: "notifications-open" });
  assert.throws(() => validateCommand({ type: "shell", command: "id" }), /รองรับเฉพาะ/);
});
