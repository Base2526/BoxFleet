const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
function registerRecordings(bind, dialog, getWindow, coordinator) {
  const files = new Map();
  bind("video-file", async ({ op, id, bytes, deviceId }, _correlationId, advance) => {
    if (op === "open") {
      const d = coordinator.resolveDevice(deviceId);
      advance("selection");
      const result = await dialog.showSaveDialog(getWindow(), {
        defaultPath: path.join(
          coordinator.store.data.settings.downloadDir || "",
          d.serial.replace(/[^\w-]/g, "_") + "-" + Date.now() + ".webm",
        ),
        filters: [{ name: "WebM", extensions: ["webm"] }],
      });
      if (result.canceled) return null;
      advance("storage");
      const id = crypto.randomUUID(),
        temp = result.filePath + "." + id + ".partial";
      files.set(id, {
        file: await fs.open(temp, "wx", 0o600),
        temp,
        dest: result.filePath,
      });
      return id;
    }
    const item = files.get(id);
    if (!item) throw Error("ไม่พบการบันทึก");
    if (op === "append") {
      if (!(bytes instanceof Uint8Array) || bytes.length > 16 * 1024 * 1024)
        throw Error("ขนาดข้อมูลบันทึกไม่ถูกต้อง");
      try {
        await item.file.writeFile(bytes);
      } catch (e) {
        item.failed = true;
        throw e;
      }
    } else if (op === "finish") {
      advance("storage");
      files.delete(id);
      await item.file.close();
      if (item.failed)
        throw Error("บันทึกไม่ครบ ตรวจพื้นที่ว่าง ไฟล์ชั่วคราวอยู่ที่ " + item.temp);
      await fs.rename(item.temp, item.dest);
    } else throw Error("คำสั่งไม่รองรับ");
  });
  return async () => {
    for (const f of files.values()) await f.file.close().catch(() => {});
    files.clear();
  };
}
module.exports = { registerRecordings };
