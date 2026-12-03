import type { Host, Snapshot } from "./types";

export function localAdbIssue(snapshot: Snapshot | null): boolean {
  if (!snapshot || snapshot.simulator) return false;
  const androidError = Object.entries(snapshot.tools.errors || {}).some(
    ([name, message]) => /android|adb/i.test(name) && /adb.*not found|not found.*adb|ไม่พบ.*adb/i.test(message),
  );
  return !snapshot.tools.adb || androidError;
}

export function hostStatus(host: Host, adbIssue: boolean): { label: string; detail: string; ready: boolean } {
  if (host.id === "local" && adbIssue)
    return { label: "ยังไม่พร้อม", detail: "ไม่พบ ADB ในเครื่องนี้", ready: false };
  if (host.state === "online")
    return { label: "พร้อมใช้งาน", detail: host.id === "local" ? "ตรวจอุปกรณ์จากเครื่องนี้ได้" : "เชื่อมต่อโฮสต์แล้ว", ready: true };
  if (host.state === "disconnected")
    return { label: "ยังไม่เชื่อมต่อ", detail: "ตรวจเครือข่ายหรือใส่ token ใหม่", ready: false };
  return { label: "มีปัญหาการเชื่อมต่อ", detail: host.id === "local" ? "ตรวจเครื่องมือและการอนุญาต ADB" : "ตรวจ URL, token และสถานะโฮสต์", ready: false };
}
