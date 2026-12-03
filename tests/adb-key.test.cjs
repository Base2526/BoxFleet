const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { inspectKey, activateKey } = require("../backend/adb-key.cjs");
const { JsonStore } = require("../backend/store.cjs");
const { DeviceAgent, Coordinator } = require("../backend/core.cjs");
const { SimProvider } = require("../backend/providers.cjs");

test("ADB key validation keeps path private and rejects repository files", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "box-key-test-"));
  const repository = path.join(root, "repo");
  fs.mkdirSync(repository);
  const file = path.join(root, "adbkey");
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  fs.writeFileSync(file, privateKey.export({ type: "pkcs1", format: "pem" }), { mode: 0o600 });
  if (process.platform !== "win32") fs.chmodSync(file, 0o600);
  const acl = async () => ({ stdout: "NT AUTHORITY\\SYSTEM:(F)\nBUILTIN\\Administrators:(F)" });
  try {
    const result = await inspectKey(file, repository, acl);
    assert.equal(result.fingerprint.length, 64);
    assert.equal(Object.keys(result).includes("contents"), false);
    fs.copyFileSync(file, path.join(repository, "adbkey"));
    await assert.rejects(inspectKey(path.join(repository, "adbkey"), repository, acl), /นอกรีโป/);
    fs.writeFileSync(file, "not a key");
    await assert.rejects(inspectKey(file, repository, acl), /RSA private key/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("ADB restart rolls back environment on failed start without invoking a real server", async () => {
  const oldPath = process.env.ADB_PATH;
  const oldKey = process.env.ADB_VENDOR_KEYS;
  process.env.ADB_PATH = process.execPath;
  process.env.ADB_VENDOR_KEYS = "old-key";
  const calls = [];
  try {
    await assert.rejects(activateKey("new-key", async (_file, args) => {
      calls.push([args[0], process.env.ADB_VENDOR_KEYS]);
      if (args[0] === "start-server" && process.env.ADB_VENDOR_KEYS === "new-key") throw Error("fail");
      return { stdout: "" };
    }), /ไม่สำเร็จ/);
    assert.deepEqual(calls, [["kill-server", "old-key"], ["start-server", "new-key"], ["start-server", "old-key"]]);
    assert.equal(process.env.ADB_VENDOR_KEYS, "old-key");
  } finally {
    if (oldPath === undefined) delete process.env.ADB_PATH; else process.env.ADB_PATH = oldPath;
    if (oldKey === undefined) delete process.env.ADB_VENDOR_KEYS; else process.env.ADB_VENDOR_KEYS = oldKey;
  }
});

test("ADB restart refuses active device operations and reservations", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "box-key-guard-"));
  const c = new Coordinator({ store: new JsonStore(path.join(root, "data.json")), agent: new DeviceAgent({ provider: new SimProvider(1) }) });
  try {
    await c.refresh();
    const id = c.devices()[0].id;
    c.assertAdbRestartSafe();
    c.beginAdbRestart();
    await assert.rejects(c.action(id, { type: "home" }), /กำลังรีสตาร์ต/);
    c.adbRestarting = false;
    c.access.leases.set(id, { actor: "desktop", until: Date.now() + 10000 });
    assert.throws(() => c.assertAdbRestartSafe(), /คืนเครื่อง/);
    c.access.leases.clear();
    c.access.active.set(id, { host: "local", actor: "desktop" });
    assert.throws(() => c.assertAdbRestartSafe(), /หยุดงาน/);
  } finally { c.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
