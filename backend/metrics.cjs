const os = require("node:os");
let last;
function metrics() {
  const now = Date.now(),
    cores = os.cpus(),
    idle = cores.reduce((n, c) => n + c.times.idle, 0);
  const total = cores.reduce(
    (n, c) => n + Object.values(c.times).reduce((a, b) => a + b, 0),
    0,
  );
  let cpuPercent = last?.percent ?? null;
  if (last && total > last.total && now - last.at >= 500)
    cpuPercent = Math.round(
      100 * (1 - (idle - last.idle) / (total - last.total)),
    );
  if (!last || now - last.at >= 500)
    last = { idle, total, at: now, percent: cpuPercent };
  return {
    host: os.hostname(),
    at: new Date(now).toISOString(),
    cpuPercent,
    cpuSource: "os.cpus times",
    memoryMb: Math.round(process.memoryUsage().rss / 1048576),
    memorySource: "process.memoryUsage.rss (MiB)",
    hostFreeMiB: Math.round(os.freemem() / 1048576),
    gpu: null,
    usb: null,
    network: null,
    uptimeSeconds: Math.round(process.uptime()),
  };
}
module.exports = { metrics };
