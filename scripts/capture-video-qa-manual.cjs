/* global window */
// Capture the current Electron UI with fictional data and an isolated simulator profile.
// This script never contacts a physical device, Agent, STF, or social platform.
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { _electron } = require("playwright-core");
const version = require("../package.json").version;

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "boxfleet-video-qa-manual-"));
  const output = path.join(__dirname, "..", "docs", "images", "user-manual", version);
  await fs.mkdir(output, { recursive: true });
  let app;
  const capture = async (name, locator) => {
    if (process.env.BOXFLEET_CAPTURE_AUTO_QUEUE_ONLY === "1" && name !== "auto-queue") return;
    const file = path.join(output, `video-qa-${name}.png`);
    await (locator || page).screenshot({ path: file, animations: "disabled" });
    console.log(path.relative(path.join(__dirname, ".."), file));
  };
  let page;
  try {
    app = await _electron.launch({ executablePath: require("electron"),
      args: [".", `--user-data-dir=${path.join(root, "profile")}`],
      env: { ...process.env, BOXFLEET_SIMULATOR: "3", BOXFLEET_ALL_READY: "1" } });
    page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000));
    await page.waitForFunction(async () => (await window.boxFleet.snapshot()).devices.length === 3);
    await page.getByRole("button", { name: "ตรวจวิดีโอ" }).click();
    const panel = (heading) => page.locator(".video-qa section.panel").filter({ has: page.getByRole("heading", { name: heading, exact: true }) });
    await page.getByRole("button", { name: "ขยายเมนู" }).click();
    await capture("overview");
    await page.getByRole("button", { name: "ย่อเมนู" }).click();

    await page.getByPlaceholder("เช่น FB-PAGE-A").fill("FB-PAGE-A");
    await page.getByPlaceholder("HTTPS URL ที่ไม่มี query").fill("https://facebook.com/example-video-qa-a");
    await capture("source-form", panel("แหล่งคอนเทนต์"));
    await page.getByRole("button", { name: "บันทึกแหล่งคอนเทนต์" }).click();
    await page.waitForFunction(async () => (await window.boxFleet.snapshot()).videoQaSources.length === 1);

    await page.getByLabel("สังกัดแหล่ง").selectOption({ label: "FB-PAGE-A" });
    await page.getByPlaceholder("เช่น VID-001").fill("VID-001");
    await page.getByLabel("ลิงก์วิดีโอ").fill("https://facebook.com/example-video-qa-a/videos/1");
    await page.getByLabel("ระยะเวลาโดยประมาณ (วินาที; Live ต้องระบุ)").fill("30");
    await capture("video-form", panel("วิดีโอ"));
    await page.getByRole("button", { name: "บันทึกวิดีโอ", exact: true }).click();
    await page.waitForFunction(async () => (await window.boxFleet.snapshot()).videoQaVideos.length === 1);
    await capture("registry-list", panel("ค้นทะเบียน"));

    const deviceIds = await page.evaluate(async () => (await window.boxFleet.snapshot()).devices.map((device) => device.id));
    const viewer = panel("ตัวตนที่ใช้เปิดดูบนเครื่อง");
    await viewer.getByRole("combobox").first().selectOption(deviceIds[0]);
    await page.getByPlaceholder("เช่น VIEWER-A").fill("VIEWER-A");
    await capture("viewer-form", viewer);
    await page.getByRole("button", { name: "บันทึกตัวตน" }).click();
    await page.waitForFunction(async () => (await window.boxFleet.snapshot()).videoQaViewers.length === 1);
    await viewer.getByRole("combobox").first().selectOption(deviceIds[1]);
    await page.getByPlaceholder("เช่น VIEWER-A").fill("VIEWER-B");
    await page.getByRole("button", { name: "บันทึกตัวตน" }).click();
    await page.waitForFunction(async () => (await window.boxFleet.snapshot()).videoQaViewers.length === 2);

    const csv = ["platform,sourceLabel,sourceKind,sourceUrl,videoLabel,videoKind,videoUrl,order,expectedSeconds",
      "facebook,FB-PAGE-B,page,https://facebook.com/example-video-qa-b,VID-002,video,https://facebook.com/example-video-qa-b/videos/2,1,45"].join("\n");
    await panel("นำเข้า CSV/TSV").locator('input[type="file"]').setInputFiles({ name: "fictional-videos.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await page.getByRole("button", { name: "ทดลองดูรายการ" }).click();
    await panel("นำเข้า CSV/TSV").getByText("พร้อมนำเข้า", { exact: false }).waitFor();
    await capture("import-preview", panel("นำเข้า CSV/TSV"));

    await page.getByRole("button", { name: "แผนตรวจ", exact: true }).click();
    await page.getByLabel("ชื่อแผน").fill("แผนสาธิต 2 เครื่อง");
    await page.getByLabel("จำนวนรอบสูงสุด").fill("2");
    await page.getByLabel("ระยะห่างแต่ละรอบ (นาที)").fill("15");
    const localDeadline = await page.evaluate(() => { const date = new Date(Date.now() + 3600000);
      return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); });
    await page.getByLabel("เวลาสิ้นสุด").fill(localDeadline);
    await page.locator(".video-qa-checks").first().getByRole("checkbox").first().check();
    const deviceChecks = page.locator(".video-qa-checks").nth(1).getByRole("checkbox");
    await deviceChecks.nth(0).check();
    await deviceChecks.nth(1).check();
    await capture("plan-form", panel("สร้างแผนตรวจ"));
    await page.getByLabel(/สร้างคิวตรวจอัตโนมัติ/).check();
    await capture("auto-queue", panel("สร้างแผนตรวจ"));
    await page.getByLabel(/สร้างคิวตรวจอัตโนมัติ/).uncheck();
    await page.getByRole("button", { name: "บันทึกแผน", exact: true }).click();
    await page.waitForFunction(async () => (await window.boxFleet.snapshot()).videoQaPlans.length === 1);
    const planId = await page.evaluate(async () => (await window.boxFleet.snapshot()).videoQaPlans[0].id);
    await page.getByLabel("เลือกแผนตรวจ").selectOption(planId);
    await page.getByRole("button", { name: "ทดลองดูงานรายเครื่อง" }).click();
    await panel("ทดลองดูและเริ่มแผน").getByText("พร้อมตรวจด้วยผู้ใช้").waitFor();
    await capture("plan-preview", panel("ทดลองดูและเริ่มแผน"));

    await page.getByRole("button", { name: "เริ่มแผน" }).click();
    await page.getByRole("button", { name: "ผลรายรอบ" }).click();
    await capture("results-queued", panel("ผลรายรอบ"));
    await page.getByRole("button", { name: "เริ่มตรวจ" }).first().click();
    await page.getByRole("button", { name: "เห็นวิดีโอเป้าหมาย" }).click();
    await page.getByRole("button", { name: "เห็นวิดีโอกำลังเล่น" }).click();
    await capture("results-playing", panel("ผลรายรอบ"));
    await page.getByRole("button", { name: "ฉันเห็นวิดีโอจบ" }).click();
    await page.waitForFunction(async () => (await window.boxFleet.snapshot()).videoQaRuns[0]?.items[0]?.state === "completed");
    await capture("results-completed", panel("ผลรายรอบ"));
  } finally {
    if (app) await app.close();
    await fs.rm(root, { recursive: true, force: true });
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
