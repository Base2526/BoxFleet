const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createHash } = require("node:crypto");
const limit = 32 * 1024 * 1024;
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function pack(file) {
  if ((await fs.stat(file)).size > limit) throw Error("ไฟล์มีขนาดเกิน 32 MiB");
  const bytes = await fs.readFile(file);
  if (bytes.length > limit) throw Error("ไฟล์มีขนาดเกิน 32 MiB");
  return {
    name: path.basename(file),
    bytes: bytes.toString("base64"),
    sha256: digest(bytes),
  };
}
function isFileAction(command) {
  return ["install", "push"].includes(command.type);
}
async function pin(command, expected) {
  const data = await pack(command.file);
  if (
    expected &&
    (expected.sha256 !== data.sha256 || expected.name !== data.name)
  )
    throw Error("ไฟล์ที่เลือกเปลี่ยนไป กรุณาสร้างงานใหม่");
  return {
    name: data.name,
    bytes: Buffer.byteLength(data.bytes, "base64"),
    sha256: data.sha256,
  };
}
async function verified(command, operation) {
  const data = await pack(command.file);
  if (data.sha256 !== command.asset.sha256 || data.name !== command.asset.name)
    throw Error("ไฟล์ไม่ตรงกับ SHA-256 ที่ยืนยันตอนเริ่มงาน");
  return unpack(data, (file) => operation({ ...command, file }));
}
// PID-specific directories allow a restarted host to reclaim incomplete transfers without removing another live process's files.
function reapTransfers() {
  const io = require("node:fs");
  for (const name of io.readdirSync(os.tmpdir())) {
    // Reclaim temporary transfers from both the current and previous brand.
    const m = /^(?:boxfleet|box-phone)-asset-(\d+)-[A-Za-z0-9]+$/.exec(name);
    if (!m) continue;
    try {
      process.kill(Number(m[1]), 0);
    } catch (e) {
      if (e.code !== "ESRCH") continue;
      const p = path.join(os.tmpdir(), name);
      try {
        const s = io.lstatSync(p);
        if (s.isDirectory() && (!process.getuid || s.uid === process.getuid()))
          io.rmSync(p, { recursive: true, force: true });
      } catch {
        /* A sibling process may have reclaimed it. */
      }
    }
  }
}
async function unpack(asset, operation) {
  if (
    !asset ||
    typeof asset.name !== "string" ||
    !asset.name ||
    /[/\\:\x00-\x1f]/.test(asset.name) ||
    [".", ".."].includes(asset.name)
  )
    throw Error("ชื่อไฟล์ไม่ถูกต้อง");
  const bytes = Buffer.from(asset.bytes, "base64");
  if (bytes.length > limit || digest(bytes) !== asset.sha256)
    throw Error("ไฟล์ที่รับมาไม่ครบ");
  const folder = await fs.mkdtemp(
    path.join(os.tmpdir(), "boxfleet-asset-" + process.pid + "-"),
  );
  try {
    const file = path.join(folder, asset.name);
    await fs.writeFile(file, bytes, { mode: 0o600 });
    return await operation(file);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}
module.exports = { pack, unpack, pin, verified, isFileAction, reapTransfers };
