const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { adbPath } = require("./providers.cjs");

const exec = promisify(execFile);

async function inspectKey(file, repository = path.resolve(__dirname, ".."), execute = exec) {
  if (typeof file !== "string" || !path.isAbsolute(file)) throw Error("เลือกไฟล์ private key");
  let resolved, root, info, bytes;
  try {
    if ((await fs.lstat(file)).isSymbolicLink()) throw Error("link");
    resolved = await fs.realpath(file);
    root = await fs.realpath(repository);
    info = await fs.stat(resolved);
    if (!info.isFile() || info.size < 100 || info.size > 65536 ||
        (!path.relative(root, resolved).startsWith("..") && !path.isAbsolute(path.relative(root, resolved))))
      throw Error("location");
    await fs.access(resolved, require("node:fs").constants.R_OK);
    if (process.platform !== "win32" && (info.mode & 0o077)) throw Error("permissions");
    if (process.platform === "win32") {
      const acl = (await execute("icacls", [resolved], { windowsHide: true })).stdout;
      if (/(?:Everyone|Authenticated Users|BUILTIN\\Users|S-1-1-0|S-1-5-11):[^\r\n]*(?:\(R\)|\(M\)|\(F\)|\(RX\))/i.test(acl))
        throw Error("permissions");
    }
    bytes = await fs.readFile(resolved);
    if (!/^-----BEGIN (?:RSA )?PRIVATE KEY-----/.test(bytes.toString("utf8"))) throw Error("format");
    const key = crypto.createPrivateKey(bytes);
    if (key.asymmetricKeyType !== "rsa") throw Error("algorithm");
    const fingerprint = crypto.createHash("sha256")
      .update(crypto.createPublicKey(key).export({ type: "spki", format: "der" }))
      .digest("hex");
    return { file: resolved, fingerprint };
  } catch {
    throw Error("ADB key ต้องเป็น RSA private key ที่อ่านได้ จำกัดสิทธิ์ และอยู่นอกรีโป");
  } finally {
    bytes?.fill(0);
  }
}

async function activateKey(file, execute = exec) {
  const adb = adbPath();
  if (!adb) throw Error("ไม่พบ ADB");
  const old = process.env.ADB_VENDOR_KEYS;
  try {
    await execute(adb, ["kill-server"], { windowsHide: true, timeout: 10000 });
    process.env.ADB_VENDOR_KEYS = file;
    await execute(adb, ["start-server"], { windowsHide: true, timeout: 15000 });
  } catch {
    if (old === undefined) delete process.env.ADB_VENDOR_KEYS;
    else process.env.ADB_VENDOR_KEYS = old;
    try { await execute(adb, ["start-server"], { windowsHide: true, timeout: 15000 }); } catch {}
    throw Error("เปลี่ยน ADB key ไม่สำเร็จ โปรดตรวจ ADB server");
  }
}

module.exports = { inspectKey, activateKey };
