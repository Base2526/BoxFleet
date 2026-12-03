const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { parsePaths, saveBundle } = require("../backend/apk-export.cjs");
const { mediaIndexConfirmed, SimProvider } = require("../backend/providers.cjs");
const { Coordinator, DeviceAgent } = require("../backend/core.cjs");
const { JsonStore } = require("../backend/store.cjs");

function part(name, content) {
  const bytes = Buffer.from(content);
  return { name, bytes: bytes.toString("base64"), sha256: createHash("sha256").update(bytes).digest("hex") };
}

test("split APK paths and received bytes are bounded, hashed and saved together", async () => {
  assert.deepEqual(parsePaths("package:/data/app/a/base.apk\npackage:/data/app/a/split_config.arm64.apk\n"),
    ["/data/app/a/base.apk", "/data/app/a/split_config.arm64.apk"]);
  assert.throws(() => parsePaths("package:/data/app/a/base.apk\npackage:/data/app/b/base.apk"), /ซ้ำ/);
  assert.throws(() => parsePaths("package:/data/app/../base.apk"), /ไม่ถูกต้อง/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "box-apk-test-"));
  try {
    const files = [part("base.apk", "base"), part("split_config.arm64.apk", "split")];
    const saved = await saveBundle(root, "com.example.app", files);
    assert.equal(saved.files.length, 2);
    assert.equal(fs.readFileSync(path.join(saved.folder, "split_config.arm64.apk"), "utf8"), "split");
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(saved.folder, "manifest.json"), "utf8")).files, saved.files);
    await assert.rejects(saveBundle(root, "com.example.app", [{ ...files[0], sha256: "bad" }]), /SHA-256/);
    assert.equal(fs.readdirSync(root).length, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("MediaStore confirmation needs an indexed row with matching path and size", () => {
  const row = "Row: 0 _id=42, _data=/storage/emulated/0/DCIM/a.jpg, _size=123";
  assert.equal(mediaIndexConfirmed(row, "a.jpg", 123), true);
  assert.equal(mediaIndexConfirmed(row, "b.jpg", 123), false);
  assert.equal(mediaIndexConfirmed(row, "a.jpg", 124), false);
  assert.equal(mediaIndexConfirmed("No result found.", "a.jpg", 123), false);
});

test("generic IPC action cannot bypass the export route and simulator cannot claim exported APK", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "box-apk-gate-"));
  const c = new Coordinator({ store: new JsonStore(path.join(root, "data.json")), agent: new DeviceAgent({ provider: new SimProvider(1) }) });
  try {
    await c.refresh();
    const device = c.devices()[0];
    assert.equal(device.capabilities.includes("app-export-bundle"), false);
    assert.equal(c.preview({ deviceIds: [device.id], action: { type: "app-clear", package: "com.example.app" } })[0].steps[0].supported, false);
    await assert.rejects(c.action(device.id, { type: "app-export-bundle", package: "com.example.app" }), /หน้าต่างบันทึก/);
    await assert.rejects(c.exportAppBundle(device.id, "com.example.app", root, device.connectionId), /ไม่รองรับการส่งออก APK/);
  } finally { c.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("Agent bundle export binds the remote connection and verifies the returned hash", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "box-apk-agent-"));
  const c = new Coordinator({ store: new JsonStore(path.join(root, "data.json")), agent: new DeviceAgent({ provider: new SimProvider(0) }) });
  try {
    c.store.data.hosts.push({ id: "remote", kind: "agent", name: "lab", url: "https://example.invalid" });
    c.remoteDevices.set("remote", [{ hostId: "remote", serial: "REMOTE-1", connectionId: "conn-1", transportId: "7",
      state: "device", platform: "Android", capabilities: ["app-export-bundle"] }]);
    const id = c.devices()[0].id;
    const requests = [];
    c.requestHost = async (_host, _method, _pathname, body) => {
      requests.push(body);
      return { result: [part("base.apk", "base"), part("split_config.arm64.apk", "split")] };
    };
    await assert.rejects(c.exportAppBundle(id, "com.example.app", root, "old"), /ปลายทางเปลี่ยน/);
    assert.equal(requests.length, 0);
    const result = await c.exportAppBundle(id, "com.example.app", root, "conn-1");
    assert.equal(requests[0].connectionId, "conn-1");
    assert.equal(requests[0].transportId, "7");
    assert.equal(requests[0].action.type, "app-export-bundle");
    assert.equal(result.files.length, 2);
    c.requestHost = async () => ({ result: [{ ...part("base.apk", "tamper"), sha256: "wrong" }] });
    await assert.rejects(c.exportAppBundle(id, "com.example.app", root, "conn-1"), /SHA-256/);
    let release;
    c.requestHost = () => new Promise((resolve) => { release = resolve; });
    const pending = c.exportAppBundle(id, "com.example.app", root, "conn-1");
    for (let i = 0; i < 100 && !release; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    await assert.rejects(c.exportAppBundle(id, "com.example.app", root, "conn-1"), /อีกงาน/);
    release({ result: [part("base.apk", "base-again")] });
    await pending;
  } finally { c.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
