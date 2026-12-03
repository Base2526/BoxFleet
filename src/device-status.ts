import type { Device } from "./types";

export const stateLabel: Record<string, string> = {
  device: "เชื่อมต่อแล้ว",
  unauthorized: "รออนุญาต ADB",
  offline: "ออฟไลน์",
  disconnected: "ไม่ได้เชื่อมต่อ",
  error: "มีปัญหา",
};
export function isPresent(d: Device) {
  return (
    d.state === "device" ||
    d.state === "unauthorized" ||
    (d.platform === "iOS" && d.state === "offline" && !!d.appleTransport)
  );
}
export function commandReady(d: Device) {
  if (d.state !== "device" || d.identityPending || d.reservedByOther)
    return false;
  if (!d.capabilities)
    return !d.platform?.startsWith("iOS") && d.source !== "DeviceFarmer STF";
  return d.capabilities.some((c) =>
    [
      "tap",
      "home",
      "launch",
      "text",
      "swipe",
      "long-press",
      "back",
      "recent",
      "power",
      "volume-up",
      "volume-down",
      "install",
      "push",
      "element",
    ].includes(c),
  );
}
export function deviceStatus(d: Device) {
  if (d.state !== "device")
    return d.platform === "iOS" && d.state === "offline" && d.error
      ? d.error
      : stateLabel[d.state] || d.state;
  if (d.identityPending) return "รอยืนยันเครื่อง";
  if (d.reservedByOther) return "มีผู้จอง";
  if (commandReady(d)) return "พร้อมใช้งาน";
  if (d.source === "DeviceFarmer STF" && !d.boxSession) return "รอจองเครื่อง";
  if (
    d.platform === "iOS" &&
    d.capabilities?.length === 1 &&
    d.capabilities[0] === "detail"
  )
    return "เชื่อมต่อแล้ว · ดูข้อมูลได้";
  return "เชื่อมต่อแล้ว · ดูอย่างเดียว";
}
