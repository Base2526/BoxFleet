/* global window, document */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { _electron } = require("playwright-core");

async function main() {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "box-connected-"));
  const results = [];
  try {
    for (const count of [16, 1, 0, 3]) {
      const app = await _electron.launch({
        executablePath: process.argv[2],
        args: ["--user-data-dir=" + profile],
        env: {
          ...process.env,
          BOX_PHONE_SIMULATOR: String(count),
          BOX_PHONE_ALL_READY: "0",
          BOX_PHONE_SIM_FAULTS: "0",
        },
      });
      try {
        const w = await app.firstWindow();
        await w.evaluate(() => window.boxPhone.refresh());
        const filter = w.getByLabel("กรองสถานะ");
        assert.equal(await filter.inputValue(), "present");
        await w.waitForFunction(
          (n) =>
            document.querySelectorAll(".phone-card").length ===
              Math.min(n, 12) &&
            Number(document.querySelector(".counts span:nth-child(2) b")?.textContent) === n,
          count,
        );
        const ready = Number(
          await w.locator(".counts b").nth(2).textContent(),
        );
        assert.equal(ready, count === 16 ? 15 : count);
        if (count === 16)
          assert.equal(
            await w
              .locator(".phone-card .state")
              .filter({ hasText: "รออนุญาต ADB" })
              .count(),
            1,
          );
        if (!count) await w.getByText("ยังไม่พบอุปกรณ์", { exact: true }).waitFor();
        await filter.selectOption("all");
        await w.waitForFunction(
          () => document.querySelectorAll(".phone-card").length === 12,
        );
        await filter.selectOption("present");
        await w.locator("nav button").filter({ hasText: "อุปกรณ์" }).click();
        await w.waitForFunction(
          () => document.querySelectorAll("tbody tr").length === 16,
        );
        results.push({ registered: 16, present: count, commandReady: ready });
      } finally {
        await app.close();
      }
    }
    console.log(
      JSON.stringify({ provider: "Box simulator", results }, null, 2),
    );
  } finally {
    await fs.rm(profile, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
