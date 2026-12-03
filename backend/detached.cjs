const allowed = new Set(["tap", "swipe", "text", "home", "back", "recent",
  "clipboard-copy", "clipboard-paste", "notifications-open", "notifications-close"]);

function checkBinding(entry, device, actorId) {
  if (!entry || actorId !== entry.actorId || !device || device.id !== entry.deviceId ||
      device.state !== "device" || device.identityPending || device.reservedByOther ||
      device.connectionId !== entry.connectionId || device.transportId !== entry.transportId ||
      device.boxSession !== entry.boxSession || device.hostId !== entry.hostId)
    throw Error("เครื่องหรือ session เปลี่ยน ปิดหน้าต่างแล้วเปิดใหม่");
}

function checkAction(action, capabilities) {
  if (!action || typeof action !== "object" || Array.isArray(action) ||
      !allowed.has(action.type) || !capabilities?.includes(action.type) ||
      action.type === "text" && (typeof action.text !== "string" || !action.text || action.text.length > 2000))
    throw Error("หน้าต่างนี้ไม่รองรับคำสั่ง");
}

module.exports = { checkBinding, checkAction };
