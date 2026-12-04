/* global window */
// Electron simulator UI smoke check. Never connects to a physical Android device.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { _electron } = require("playwright-core");

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "boxfleet-video-qa-ui-"));
  let app;
  try {
    app = await _electron.launch({ executablePath: require("electron"),
      args: [".", "--user-data-dir=" + path.join(root, "profile")],
      env: { ...process.env, BOXFLEET_SIMULATOR: "2", BOXFLEET_ALL_READY: "1" } });
    const page = await app.firstWindow();
    await page.waitForFunction(async () => (await window.boxFleet.snapshot()).devices.length === 2);
    await page.getByRole("button", { name: "ตรวจวิดีโอ" }).click();
    await page.getByPlaceholder("เช่น FB-PAGE-A").fill("FB-PAGE-A");
    await page.getByPlaceholder("HTTPS URL ที่ไม่มี query").fill("https://facebook.com/example-page");
    await page.getByRole("button", { name: "บันทึกแหล่งคอนเทนต์" }).click();
    await page.waitForFunction(async () => (await window.boxFleet.snapshot()).videoQaSources.length === 1);
    await page.getByLabel("สังกัดแหล่ง").selectOption({ label: "FB-PAGE-A" });
    await page.getByPlaceholder("เช่น VID-001").fill("VID-001");
    await page.getByLabel("ลิงก์วิดีโอ").fill("https://facebook.com/example-page/videos/1");
    await page.getByRole("button", { name: "บันทึกวิดีโอ", exact: true }).click();
    await page.waitForFunction(async () => (await window.boxFleet.snapshot()).videoQaVideos.length === 1);
    const deviceId = await page.evaluate(async () => (await window.boxFleet.snapshot()).devices[0].id);
    await page.locator(".video-qa section.panel").filter({ has: page.getByRole("heading", { name: "ตัวตนที่ใช้เปิดดูบนเครื่อง" }) })
      .getByRole("combobox").first().selectOption(deviceId);
    await page.getByPlaceholder("เช่น VIEWER-A").fill("VIEWER-A");
    await page.getByRole("button", { name: "บันทึกตัวตน" }).click();
    await page.waitForFunction(async () => (await window.boxFleet.snapshot()).videoQaViewers.length === 1);
    await page.getByRole("button", { name: "แผนตรวจ", exact: true }).click();
    await page.getByLabel("ชื่อแผน").fill("แผนสาธิต");
    await page.getByLabel("จำนวนรอบสูงสุด").fill("1");
    const localDeadline = await page.evaluate(() => { const date = new Date(Date.now() + 3600000);
      return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); });
    await page.getByLabel("เวลาสิ้นสุด").fill(localDeadline);
    await page.locator(".video-qa-checks").first().getByRole("checkbox").first().check();
    await page.locator(".video-qa-checks").nth(1).getByRole("checkbox").first().check();
    await page.getByLabel(/สร้างคิวตรวจอัตโนมัติ/).check();
    await page.getByRole("button", { name: "บันทึกแผน", exact: true }).click();
    await page.waitForFunction(async () => (await window.boxFleet.snapshot()).videoQaPlans.length === 1);
    assert.equal(await page.evaluate(async () => (await window.boxFleet.snapshot()).videoQaPlans[0].autoQueue), true);
    const planId = await page.evaluate(async () => (await window.boxFleet.snapshot()).videoQaPlans[0].id);
    await page.getByLabel("เลือกแผนตรวจ").selectOption(planId);
    await page.getByRole("button", { name: "ทดลองดูงานรายเครื่อง" }).click();
    await page.getByText("พร้อมตรวจด้วยผู้ใช้").waitFor();
    await page.waitForFunction(async () => (await window.boxFleet.snapshot()).videoQaRuns.length === 1);
    await page.waitForFunction(async () => !!(await window.boxFleet.snapshot()).videoQaPlans[0].autoQueuedAt);
    await page.getByRole("button", { name: "ผลรายรอบ" }).click();
    await page.getByRole("button", { name: "เริ่มตรวจ" }).click();
    await page.getByRole("button", { name: "เห็นวิดีโอเป้าหมาย" }).click();
    await page.getByRole("button", { name: "เห็นวิดีโอกำลังเล่น" }).click();
    await page.getByRole("button", { name: "ฉันเห็นวิดีโอจบ" }).click();
    await page.waitForFunction(async () => (await window.boxFleet.snapshot()).videoQaRuns[0]?.items[0]?.state === "completed");
    const reportPath = path.join(root, "report.json");
    await app.evaluate(({ dialog }, destination) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination }); }, reportPath);
    await page.getByRole("button", { name: "ส่งออกรายงาน JSON" }).click();
    const report = JSON.parse(await fs.readFile(reportPath, "utf8"));
    assert.equal(report.items[0].state, "completed");
    assert.equal(report.items[0].evidence, "operator_confirmed");
    assert.equal(report.platformViewsCertified, false);
    console.log("Video QA Electron simulator UI and JSON export passed");
  } finally {
    if (app) await app.close();
    await fs.rm(root, { recursive: true, force: true });
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
