const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const { JsonStore } = require("../backend/store.cjs");
const { DeviceAgent, Coordinator } = require("../backend/core.cjs");
const { SimProvider } = require("../backend/providers.cjs");

async function waitForJob(coordinator, jobId) {
  for (let i = 0; i < 3000; i++) {
    const job = coordinator.store.data.jobs.find((item) => item.id === jobId);
    if (job?.state !== "running") return job;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Benchmark job timed out");
}

async function main() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "box-phone-bench-"));
  const store = new JsonStore(path.join(directory, "data.json"));
  const coordinator = new Coordinator({
    store,
    agent: new DeviceAgent({ provider: new SimProvider(200) }),
  });
  try {
    const discoverStart = performance.now();
    await coordinator.refresh();
    const discoveryMs = performance.now() - discoverStart;
    const devices = coordinator.devices();
    const batchStart = performance.now();
    const { id } = await coordinator.batch({
      deviceIds: devices.map((item) => item.id),
      action: { type: "home" },
      concurrency: 8,
    });
    const job = await waitForJob(coordinator, id);
    const batchMs = performance.now() - batchStart;
    const result = {
      mode: "simulator",
      measuredAt: new Date().toISOString(),
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      cpuModel: os.cpus()[0]?.model || "unknown",
      deviceCount: devices.length,
      successfulTargets: job.targets.filter(
        (item) => item.state === "succeeded",
      ).length,
      failedTargets: job.targets.filter((item) => item.state === "failed")
        .length,
      discoveryMs: Number(discoveryMs.toFixed(1)),
      batchMs: Number(batchMs.toFixed(1)),
      rssMb: Number((process.memoryUsage().rss / 1024 / 1024).toFixed(1)),
      note: "No physical USB, ADB, screenshot stream, or network load was measured.",
    };
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } finally {
    coordinator.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
}
main().catch((error) => {
  process.stderr.write(`${error.stack || error.message}\n`);
  process.exitCode = 1;
});
