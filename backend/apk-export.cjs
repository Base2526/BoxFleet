const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");

const maxPart = 32 * 1024 * 1024;
const maxTotal = 128 * 1024 * 1024;
const packageName = /^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/;
const sourcePath = /^\/[a-zA-Z0-9_./~+=-]+\.apk$/;

function parsePaths(output) {
  const lines = String(output).trim().split(/\r?\n/);
  if (!lines.length || lines.length > 20 || lines.some((line) => !line.startsWith("package:")))
    throw Error("Android ไม่ส่งเส้นทาง APK ที่ตรวจสอบได้");
  const paths = lines.map((line) => line.slice(8).trim());
  if (paths.some((value) => !sourcePath.test(value) || value.split("/").includes("..")))
    throw Error("Android ส่งเส้นทาง APK ไม่ถูกต้อง");
  const names = paths.map((value) => path.posix.basename(value));
  if (!names.includes("base.apk") || new Set(names).size !== names.length)
    throw Error("ชุด APK ไม่มี base.apk หรือชื่อไฟล์ซ้ำ");
  return paths;
}

function validateBundle(parts) {
  if (!Array.isArray(parts) || !parts.length || parts.length > 20)
    throw Error("ชุด APK ไม่ถูกต้อง");
  let total = 0;
  const seen = new Set();
  return parts.map((part) => {
    if (typeof part?.name !== "string" || !/^[a-zA-Z0-9_.-]+\.apk$/.test(part.name) || seen.has(part.name))
      throw Error("ชื่อ APK ไม่ถูกต้องหรือซ้ำ");
    seen.add(part.name);
    if (typeof part.bytes !== "string" || part.bytes.length > Math.ceil(maxPart / 3) * 4 + 4)
      throw Error("APK เกิน 32 MiB");
    const bytes = Buffer.from(part.bytes, "base64");
    total += bytes.length;
    if (!bytes.length || bytes.length > maxPart || total > maxTotal ||
        createHash("sha256").update(bytes).digest("hex") !== part.sha256)
      throw Error("APK ไม่ครบหรือ SHA-256 ไม่ตรง");
    return { name: part.name, bytes, sha256: part.sha256 };
  });
}

async function saveBundle(directory, pkg, parts) {
  if (typeof directory !== "string" || !path.isAbsolute(directory) || !packageName.test(pkg) ||
      !(await fs.stat(directory)).isDirectory())
    throw Error("เลือกโฟลเดอร์ปลายทาง APK");
  const checked = validateBundle(parts);
  if (!checked.some((part) => part.name === "base.apk")) throw Error("ชุด APK ไม่มี base.apk");
  const folder = await fs.mkdtemp(path.join(directory, pkg + "-"));
  try {
    for (const part of checked)
      await fs.writeFile(path.join(folder, part.name), part.bytes, { flag: "wx", mode: 0o600 });
    const files = checked.map(({ name, bytes, sha256 }) => ({ name, bytes: bytes.length, sha256 }));
    await fs.writeFile(path.join(folder, "manifest.json"), JSON.stringify({ package: pkg, files }, null, 2), { flag: "wx", mode: 0o600 });
    return { folder, files };
  } catch (error) {
    await fs.rm(folder, { recursive: true, force: true });
    throw error;
  }
}

module.exports = { parsePaths, validateBundle, saveBundle, maxPart, maxTotal, packageName };
