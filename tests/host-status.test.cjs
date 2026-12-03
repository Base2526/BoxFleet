const test = require("node:test");
const assert = require("node:assert/strict");

test("local ADB status is actionable and never treats a simulator as a real ADB failure", async () => {
  const { localAdbIssue, hostStatus } = await import("../src/host-status.ts");
  const snapshot = { simulator: false, tools: { adb: null, errors: { android: "ADB not found" } } };
  assert.equal(localAdbIssue(snapshot), true);
  assert.deepEqual(hostStatus({ id: "local", name: "PC", state: "online" }, true), {
    label: "ยังไม่พร้อม", detail: "ไม่พบ ADB ในเครื่องนี้", ready: false,
  });
  assert.equal(localAdbIssue({ ...snapshot, simulator: true }), false);
  assert.equal(localAdbIssue({ simulator: false, tools: { adb: "C:/adb.exe", errors: {} } }), false);
});

test("remote host state is separate from the add-host form", async () => {
  const { hostStatus } = await import("../src/host-status.ts");
  assert.equal(hostStatus({ id: "remote", name: "Rack", state: "online" }, false).ready, true);
  assert.equal(hostStatus({ id: "remote", name: "Rack", state: "disconnected" }, false).label, "ยังไม่เชื่อมต่อ");
  assert.equal(hostStatus({ id: "remote", name: "Rack", state: "error", error: "HTTP 401" }, false).label, "มีปัญหาการเชื่อมต่อ");
});
