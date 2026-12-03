export function usbThroughputStatus(metrics: Record<string, unknown> | null | undefined): string {
  const value = metrics?.usbThroughput;
  const source = typeof metrics?.usbSource === "string" ? metrics.usbSource : "ไม่พบตัวนับจากระบบปฏิบัติการ";
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    return `อัตรารับส่ง USB: ไม่มีข้อมูลที่ยืนยันได้ · แหล่งข้อมูล: ${source}`;
  const unit = typeof metrics?.usbThroughputUnit === "string" ? metrics.usbThroughputUnit : "bytes/s";
  return `อัตรารับส่ง USB: ${value} ${unit} · แหล่งข้อมูล: ${source}`;
}
