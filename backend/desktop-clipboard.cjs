async function pasteDesktopClipboard({ coordinator, clipboard, deviceId, connectionId, boxSession }) {
  if (typeof deviceId !== "string" || typeof connectionId !== "string" || !connectionId)
    throw Error("เลือกเครื่องที่เชื่อมต่อแล้ว");
  coordinator.access.check(deviceId);
  const device = coordinator.resolveDevice(deviceId);
  if (device.connectionId !== connectionId || device.boxSession !== boxSession)
    throw Error("การเชื่อมต่อหรือ session เปลี่ยนแล้ว");
  if (!device.capabilities?.includes("text"))
    throw Error("Provider หรือ session ไม่รองรับการส่งข้อความ");
  const value = clipboard.readText();
  if (typeof value !== "string" || !value || value.length > 2000)
    throw Error("Clipboard ต้องมีข้อความ 1–2000 ตัวอักษร");
  return coordinator.action(deviceId, { type: "text", text: value, paste: true },
    { connectionId, boxSession });
}

module.exports = { pasteDesktopClipboard };
