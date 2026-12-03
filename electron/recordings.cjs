const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
function registerRecordings(bind, dialog, getWindow, coordinator) {
  const files = new Map();
  async function discard(id, item) {
    files.delete(id);
    await item.file.close().catch(() => {});
    await fs.rm(item.temp, { force: true }).catch(() => {});
  }
  bind("video-file", async ({ op, id, bytes, deviceId, connectionId, boxSession }, _correlationId, advance) => {
    if (op === "open") {
      const d = coordinator.resolveDevice(deviceId);
      const actor = coordinator.access.check(deviceId);
      if (!connectionId || d.connectionId !== connectionId || d.boxSession !== boxSession ||
          !d.capabilities?.includes(d.source === "DeviceFarmer STF" ? "live" : "screenshot"))
        throw Error("การเชื่อมต่อหรือ session เปลี่ยนแล้ว");
      advance("selection");
      const result = await dialog.showSaveDialog(getWindow(), {
        defaultPath: path.join(
          coordinator.store.data.settings.downloadDir || "",
          d.serial.replace(/[^\w-]/g, "_") + "-" + Date.now() + ".webm",
        ),
        filters: [{ name: "WebM", extensions: ["webm"] }],
      });
      if (result.canceled || !result.filePath) return null;
      if (path.extname(result.filePath).toLowerCase() !== ".webm")
        throw Error("เลือกไฟล์ WebM");
      const current = coordinator.resolveDevice(deviceId);
      coordinator.access.check(deviceId);
      if (current.connectionId !== connectionId || current.boxSession !== boxSession)
        throw Error("การเชื่อมต่อหรือ session เปลี่ยนแล้ว");
      advance("storage");
      const id = crypto.randomUUID(),
        temp = result.filePath + "." + id + ".partial";
      files.set(id, {
        file: await fs.open(temp, "wx", 0o600),
        temp,
        dest: result.filePath,
        actorId: actor.id,
        deviceId,
        connectionId,
        boxSession,
        bytes: 0,
        header: Buffer.alloc(0),
      });
      return id;
    }
    const item = files.get(id);
    if (!item) throw Error("ไม่พบการบันทึก");
    if (coordinator.access.actor().id !== item.actorId) throw Error("session เปลี่ยนแล้ว");
    if (op === "cancel") { await discard(id, item); return false; }
    if (op === "append") {
      if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 16 * 1024 * 1024 ||
          item.bytes + bytes.length > 2 * 1024 * 1024 * 1024) {
        item.failed = true;
        throw Error("ขนาดข้อมูลบันทึกไม่ถูกต้อง");
      }
      try {
        coordinator.access.check(item.deviceId);
        const current = coordinator.resolveDevice(item.deviceId);
        if (current.connectionId !== item.connectionId || current.boxSession !== item.boxSession)
          throw Error("การเชื่อมต่อหรือ session เปลี่ยนแล้ว");
        if (item.header.length < 4)
          item.header = Buffer.concat([item.header, Buffer.from(bytes).subarray(0, 4 - item.header.length)]);
        await item.file.writeFile(bytes);
        item.bytes += bytes.length;
      } catch (e) {
        item.failed = true;
        throw e;
      }
    } else if (op === "finish") {
      advance("storage");
      files.delete(id);
      try {
        coordinator.access.check(item.deviceId);
        const current = coordinator.resolveDevice(item.deviceId);
        if (current.connectionId !== item.connectionId || current.boxSession !== item.boxSession)
          item.failed = true;
      } catch { item.failed = true; }
      await item.file.close();
      if (item.failed || !item.bytes || item.header.toString("hex") !== "1a45dfa3") {
        await fs.rm(item.temp, { force: true }).catch(() => {});
        throw Error("บันทึกวิดีโอไม่ครบหรือไม่มีเฟรม");
      }
      try { await fs.rename(item.temp, item.dest); }
      catch (error) { await fs.rm(item.temp, { force: true }).catch(() => {}); throw error; }
      return { saved: true, bytes: item.bytes };
    } else throw Error("คำสั่งไม่รองรับ");
  });
  return async () => {
    await Promise.allSettled([...files].map(([id, item]) => discard(id, item)));
  };
}
module.exports = { registerRecordings };
