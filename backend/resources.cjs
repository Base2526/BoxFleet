const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const run = promisify(execFile);
let cached = { gpu: null, usb: null, network: null, usbThroughput: null,
  usbSource: "ระบบปฏิบัติการนี้ไม่มีตัวนับอัตรารับส่ง USB ที่ตรวจสอบแล้ว" };
let updated = 0,
  pending;
async function refresh() {
  if (process.platform !== "darwin") return;
  const [net, usb, graphics] = await Promise.allSettled([
    run("/usr/sbin/netstat", ["-ibn"], { timeout: 3000 }),
    run(
      "/usr/sbin/ioreg",
      ["-p", "IOUSB", "-c", "IOUSBHostDevice", "-r", "-d", "1"],
      { timeout: 3000 },
    ),
    run(
      "/usr/sbin/ioreg",
      ["-r", "-c", "AGXAccelerator", "-d", "1", "-w", "0"],
      { timeout: 3000 },
    ),
  ]);
  const gpu =
    graphics.status === "fulfilled"
      ? graphics.value.stdout.match(/"Device Utilization %"\s*=\s*(\d+)/)
      : null;
  const counters = {};
  if (net.status === "fulfilled") {
    const [heading, ...rows] = net.value.stdout.trim().split(/\n/);
    const keys = heading.trim().split(/\s+/);
    for (const row of rows) {
      const cells = row.trim().split(/\s+/);
      if (!cells[2]?.startsWith("<Link#") || !/^en\d+$/.test(cells[0]))
        continue;
      const rx = Number(cells[keys.indexOf("Ibytes")]),
        tx = Number(cells[keys.indexOf("Obytes")]);
      if (Number.isFinite(rx) && Number.isFinite(tx))
        counters[cells[0]] = { rx, tx };
    }
  }
  cached = {
    gpu: gpu ? Number(gpu[1]) : null,
    gpuUnit: "%",
    gpuSource: "ioreg AGXAccelerator PerformanceStatistics",
    usbUnit: "devices",
    usbSource: "ioreg IOUSBHostDevice",
    usbThroughput: null,
    networkUnit: "bytes",
    networkSource: "netstat -ibn",
    network: Object.keys(counters).length ? counters : null,
    usb:
      usb.status === "fulfilled"
        ? (usb.value.stdout.match(/<class IOUSBHostDevice,/g) || []).length
        : null,
    resourceAt: new Date().toISOString(),
  };
}
function resources() {
  if (!pending && Date.now() - updated > 15000) {
    updated = Date.now();
    pending = refresh()
      .catch(() => {})
      .finally(() => {
        pending = null;
      });
  }
  return cached;
}
module.exports = { resources };
