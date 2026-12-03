/* global window */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { _electron } = require("playwright-core");

async function main() {
  const profile = await fs.mkdtemp(
    path.join(os.tmpdir(), "box-apple-presence-ui-"),
  );
  const env = { ...process.env };
  for (const key of [
    "BOX_PHONE_SIMULATOR",
    "BOX_PHONE_OPERATOR_CONFIG",
    "BOX_PHONE_IOS_SESSIONS",
  ])
    delete env[key];
  let app;
  try {
    app = await _electron.launch({
      executablePath: process.argv[2],
      args: ["--user-data-dir=" + profile],
      env,
    });
    const page = await app.firstWindow(),
      version = await app.evaluate(({ app }) => app.getVersion());
    await page.evaluate(() => window.boxPhone.refresh());
    const snapshot = await page.evaluate(() => window.boxPhone.snapshot());
    const iphone = snapshot.devices.find((d) => d.platform === "iOS");
    assert(
      iphone,
      "This check requires a connected or previously paired iPhone in the Mac inventory",
    );
    const card = page
      .locator(".phone-card")
      .filter({ hasText: iphone.deviceName || iphone.model })
      .first();
    const badge = card.locator(".state");
    await badge.waitFor();
    const label = (await badge.innerText()).replace("●", "").trim();
    assert(!(await badge.evaluate((el) => el.classList.contains("ready"))));
    assert.equal(
      (iphone.capabilities || []).filter((c) =>
        ["tap", "home", "launch"].includes(c),
      ).length,
      0,
    );
    if (iphone.state === "device") assert.equal(label, "เชื่อมต่อแล้ว · ดูข้อมูลได้");
    else if (iphone.state === "disconnected") assert.equal(label, "ไม่ได้เชื่อมต่อ");
    else assert.match(label, /ยืนยัน|พร้อม|ออฟไลน์/);
    const count = Number(
      await page
        .getByText("รับคำสั่งได้", { exact: true })
        .locator("..")
        .locator("strong")
        .first()
        .innerText(),
    );
    await page.getByLabel("กรองสถานะ").selectOption("ready");
    await card.waitFor({ state: "detached" });
    console.log(
      JSON.stringify(
        {
          at: new Date(),
          version,
          readOnlyDiscovery: true,
          expectedNoControlSession: true,
          registry: snapshot.devices.length,
          commandReady: count,
          liveScreens: 0,
          physicalIphone: {
            state: iphone.state,
            transport: iphone.appleTransport || null,
            capabilities: iphone.capabilities,
            label,
            inReadyFilter: false,
          },
          phoneInputSent: 0,
        },
        null,
        2,
      ),
    );
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
