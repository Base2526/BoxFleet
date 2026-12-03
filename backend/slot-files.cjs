const fs = require("node:fs/promises");
const path = require("node:path");
const transfer = require("./transfer.cjs");

const maxFilesPerDevice = 10;
const maxFilesPerPlan = 200;
const maxPlanBytes = 256 * 1024 * 1024;
const mediaName = /\.(?:jpe?g|png|gif|webp|mp4|mov|mkv)$/i;

async function filesForSlot(root, slot, mediaScan) {
  if (!Number.isInteger(slot) || slot < 1 || slot > 200)
    throw Error("เครื่องยังไม่มีหมายเลขช่องในทะเบียน");
  const folder = path.join(root, String(slot));
  if (!(await fs.lstat(folder)).isDirectory())
    throw Error("ไม่พบโฟลเดอร์ช่องหรือเป็นลิงก์");
  const entries = (await fs.readdir(folder, { withFileTypes: true }))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!entries.length || entries.length > maxFilesPerDevice ||
      entries.some((entry) => !entry.isFile()))
    throw Error("แต่ละช่องต้องมีไฟล์ปกติ 1–10 ไฟล์ ไม่มีโฟลเดอร์ซ้อนหรือลิงก์");
  const files = [];
  for (const entry of entries) {
    if (mediaScan && !mediaName.test(entry.name))
      throw Error("คลังสื่อรองรับเฉพาะรูปและวิดีโอ");
    const file = path.join(folder, entry.name);
    const asset = await transfer.pin({ type: "push", file });
    files.push({ file, name: asset.name, bytes: asset.bytes, sha256: asset.sha256,
      destination: `${mediaScan ? "/sdcard/DCIM" : "/sdcard/Download"}/${asset.name}` });
  }
  return files;
}

async function inspect(root, devices, mediaScan) {
  if (typeof root !== "string" || !path.isAbsolute(root) ||
      !(await fs.lstat(root)).isDirectory())
    throw Error("เลือกโฟลเดอร์หลักที่มีช่องหมายเลข");
  if (!Array.isArray(devices) || !devices.length || devices.length > 200)
    throw Error("เลือก 1–200 เครื่อง");
  const rows = [];
  let fileCount = 0, bytes = 0;
  for (const device of devices) {
    let files = [], reason = "";
    try {
      if (!device || device.state !== "device" || device.identityPending ||
          device.reservedByOther || !device.connectionId ||
          device.capabilities && !device.capabilities.includes("push") ||
          mediaScan && device.source === "DeviceFarmer STF")
        throw Error("เครื่องหรือ provider ไม่พร้อมส่งไฟล์");
      files = await filesForSlot(root, device.slot, mediaScan);
      fileCount += files.length;
      bytes += files.reduce((total, item) => total + item.bytes, 0);
      if (fileCount > maxFilesPerPlan || bytes > maxPlanBytes)
        throw Error("แผนเกิน 200 ไฟล์หรือ 256 MiB");
    } catch (error) { reason = error.message; }
    rows.push({ deviceId: device?.id, name: device?.name || device?.serial,
      slot: device?.slot ?? null, connectionId: device?.connectionId,
      transportId: device?.transportId, boxSession: device?.boxSession,
      source: device?.source, hostId: device?.hostId, files, ready: !reason, reason });
  }
  return rows;
}

module.exports = { inspect, maxFilesPerDevice, maxFilesPerPlan, maxPlanBytes };
