const fs = require("node:fs/promises"),
  path = require("node:path"),
  { createHash } = require("node:crypto");
function frameData(image) {
  const m = /^data:image\/(jpeg|png|svg\+xml);base64,([A-Za-z0-9+/=]+)$/.exec(
    image,
  );
  if (!m || m[2].length > 17 * 1024 * 1024) throw Error("ชนิดหรือขนาดภาพไม่รองรับ");
  const bytes = Buffer.from(m[2], "base64"),
    ext = m[1] === "svg+xml" ? "svg" : m[1];
  if (ext === "jpeg")
    require("jpeg-js").decode(bytes, {
      maxMemoryUsageInMB: 128,
      maxResolutionInMP: 20,
      tolerantDecoding: false,
    });
  else if (ext === "png") {
    if (
      bytes.length < 24 ||
      bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 20000000
    )
      throw Error("ขนาด PNG ไม่ถูกต้อง");
    require("pngjs").PNG.sync.read(bytes);
  } else if (
    !/^\s*<svg\b/.test(bytes.toString()) ||
    require("fast-xml-parser").XMLValidator.validate(bytes.toString()) !== true
  )
    throw Error("SVG ไม่สมบูรณ์");
  return { bytes, ext };
}
async function captureFailure(c, job, target) {
  const { downloadDir, captureFailures } = c.store.data.settings;
  if (!captureFailures) return;
  try {
    if (!downloadDir) throw Error("ยังไม่ได้เลือกโฟลเดอร์");
    if (!target.connectionId) throw Error("ไม่มีหลักฐานการเชื่อมต่อเดิม");
    const checkLease = () => {
      c.access.check(target.deviceId);
      if (
        (target.generation != null &&
          target.generation !== c.access.generation(target.deviceId)) ||
        (target.leaseUntil && target.leaseUntil <= Date.now())
      )
        throw Error("สิทธิ์การจองเดิมสิ้นสุดแล้ว");
    };
    checkLease();
    const { bytes, ext } = frameData(
      await c.screenshot(target.deviceId, target),
    );
    checkLease();
    const d = c.resolveDevice(target.deviceId);
    if (
      d.connectionId !== target.connectionId ||
      d.hostId !== target.hostId ||
      (d.source === "DeviceFarmer STF" &&
        c.stf.get(d.hostId)?.grant(d, c.access.actor().id)?.reservation !==
          target.reservation)
    )
      throw Error("สิทธิ์หรือเครื่องเปลี่ยน");
    const file = path.join(
      downloadDir,
      "box-" + job.id + "-" + target.correlationId + "." + ext,
    );
    const output = await fs.open(file, "wx", 0o600);
    try {
      try {
        await output.writeFile(bytes);
      } finally {
        await output.close();
      }
    } catch (error) {
      await fs.rm(file, { force: true });
      throw error;
    }
    target.evidence = file;
    target.evidenceInfo = {
      deviceId: d.id,
      at: new Date().toISOString(),
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  } catch (e) {
    target.evidenceError =
      "เก็บภาพไม่ได้ · " + (e.code === "ENOSPC" ? "พื้นที่เต็ม" : e.message);
  }
}
module.exports = { captureFailure, frameData };
