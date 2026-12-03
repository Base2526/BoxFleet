/* global window, document */
// Electron UI check with isolated simulator profiles and a loopback Agent only.
const assert = require("node:assert/strict");
const { _electron } = require("playwright-core");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "boxfleet-diagnostic-ui-"));
  const exportOne = path.join(root, "first.json");
  const exportTwo = path.join(root, "offline-agent.json");
  let app;
  let agent;
  let legacyProxy;
  async function readWhenWritten(file) {
    for (let attempt = 0; attempt < 50; attempt++) {
      try { return JSON.parse(await fs.readFile(file, "utf8")); }
      catch (error) {
        if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    throw Error("Diagnostic export did not create a file");
  }
  try {
    const packaged = process.argv[2];
    app = await _electron.launch({ executablePath: packaged || require("electron"),
      args: [...(packaged ? [] : ["."]), "--user-data-dir=" + path.join(root, "profile")],
      env: { ...process.env, BOXFLEET_SIMULATOR: "2", BOXFLEET_ALL_READY: "1", BOXFLEET_SIM_FAULTS: "0" } });
    const page = await app.firstWindow();
    await page.waitForFunction(async () => (await window.boxFleet.snapshot()).devices.length === 2);
    await page.locator(".phone-card").first().click();
    await page.getByText("ข้อความ ไฟล์ และ Macro", { exact: true }).click();
    const macroRecording = page.getByLabel("บันทึกคำสั่งลง Macro (กด F2 เพื่อจบ)");
    const auditBeforeShortcut = await page.evaluate(async () => (await window.boxFleet.snapshot()).audit?.length || 0);
    await macroRecording.check();
    await page.getByPlaceholder("พิมพ์หรือวางข้อความ").fill("fixture input");
    await page.keyboard.press("F2");
    assert.equal(await macroRecording.isChecked(), true);
    await page.getByRole("button", { name: "วางข้อความจาก clipboard คอม" }).focus();
    await page.keyboard.press("F2");
    assert.equal(await macroRecording.isChecked(), false);
    assert.equal(await page.evaluate(async () => (await window.boxFleet.snapshot()).audit?.length || 0), auditBeforeShortcut);
    const clipboardText = "fixture clipboard text for UI check";
    await app.evaluate(({ clipboard }) => {
      clipboard.readText = () => "fixture clipboard text for UI check";
    });
    await page.getByRole("button", { name: "วางข้อความจาก clipboard คอม" }).click();
    await page.getByRole("dialog").getByText("ส่งข้อความจาก clipboard คอมแล้ว ตรวจผลในช่องปลายทาง", { exact: true }).waitFor();
    await page.getByRole("button", { name: "จอสดในแอป" }).click();
    const webm = path.join(root, "simulator-video.webm");
    await app.evaluate(({ dialog }, destination) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });
    }, webm);
    await page.waitForFunction(() => {
      const button = [...document.querySelectorAll("button")].find((item) => item.textContent?.includes("อัดจอสด WebM"));
      return button && !button.disabled;
    });
    await page.getByRole("button", { name: "อัดจอสด WebM" }).click();
    await page.getByRole("button", { name: "หยุดบันทึก WebM" }).waitFor();
    await page.waitForTimeout(1200);
    await page.getByRole("button", { name: "หยุดบันทึก WebM" }).click();
    await page.getByRole("dialog").getByText("บันทึกวิดีโอแล้ว", { exact: true }).waitFor();
    const recorded = await fs.readFile(webm);
    assert(recorded.length > 4);
    assert.equal(recorded.subarray(0, 4).toString("hex"), "1a45dfa3");
    await page.getByRole("button", { name: "เปิดจอควบคุมลอยทับ ↗" }).click();
    assert.equal(await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((win) => win.isAlwaysOnTop())), true);
    await app.evaluate(({ BrowserWindow }) => {
      for (const win of BrowserWindow.getAllWindows()) if (win.isAlwaysOnTop()) win.close();
    });
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "ตั้งค่า", exact: true }).click();
    await page.getByRole("tab", { name: "ข้อมูลและการสำรอง" }).click();
    await page.locator("#diagnostic-range").selectOption("168");
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, exportOne);
    await page.getByRole("button", { name: "ส่งออก log วินิจฉัย" }).click();
    await page.locator(".notice").getByText("ส่งออก log วินิจฉัยแล้ว").waitFor();
    const first = await readWhenWritten(exportOne);
    assert.equal(first.schemaVersion, 1);
    assert(Math.abs(Date.parse(first.to) - Date.parse(first.from) - 168 * 3600000) < 1000);
    for (const field of ["truncated", "truncatedCount", "lostEventsKnown", "agentEvidence"])
      assert(Object.hasOwn(first, field), field);
    assert(!JSON.stringify(first).includes(clipboardText));
    for (const hours of [24, 336]) {
      const file = path.join(root, `range-${hours}.json`);
      await page.locator("#diagnostic-range").selectOption(String(hours));
      await app.evaluate(({ dialog }, destination) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });
      }, file);
      await page.getByRole("button", { name: "ส่งออก log วินิจฉัย" }).click();
      const bundle = await readWhenWritten(file);
      assert(Math.abs(Date.parse(bundle.to) - Date.parse(bundle.from) - hours * 3600000) < 1000);
    }
    const token = crypto.randomBytes(32).toString("hex");
    agent = spawn(process.execPath, ["backend/agent-server.cjs"], {
      env: { ...process.env, BOXFLEET_AGENT_PORT: "0", BOXFLEET_AGENT_TOKEN: token,
        BOXFLEET_AGENT_LOG_DIR: path.join(root, "agent"), BOXFLEET_SIMULATOR: "1",
        BOXFLEET_ALL_READY: "1" }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const [line] = await once(agent.stdout, "data");
    const url = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert(url, "Agent loopback URL");
    await page.getByRole("button", { name: "โฮสต์", exact: true }).click();
    await page.getByLabel("ชื่อโฮสต์").fill("Loopback Agent");
    await page.getByLabel("HTTPS URL").fill(url);
    await page.getByLabel("Token สำหรับเชื่อมต่อ").fill(token);
    await page.getByRole("button", { name: "ตรวจและเพิ่มโฮสต์" }).click();
    await page.locator(".notice").getByText("ตรวจการเชื่อมต่อและเพิ่มโฮสต์แล้ว").waitFor();
    let legacyMode = "truncated";
    legacyProxy = http.createServer(async (request, response) => {
      if (request.url?.startsWith("/v1/diagnostic?")) {
        response.writeHead(legacyMode === "truncated" ? 200 : 404, { "content-type": "application/json" });
        response.end(JSON.stringify(legacyMode === "truncated"
          ? { schemaVersion: 1, events: [], truncated: true, truncatedCount: 0, lostEventsKnown: 0 }
          : { error: "Unknown route" }));
        return;
      }
      try {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const upstream = await fetch(new URL(request.url, url), { method: request.method,
          headers: { authorization: request.headers.authorization,
            ...(chunks.length ? { "content-type": "application/json" } : {}) },
          body: chunks.length ? Buffer.concat(chunks) : undefined });
        response.writeHead(upstream.status, { "content-type": "application/json" });
        response.end(Buffer.from(await upstream.arrayBuffer()));
      } catch {
        response.writeHead(502, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "Proxy unavailable" }));
      }
    });
    await new Promise((resolve) => legacyProxy.listen(0, "127.0.0.1", resolve));
    await page.getByLabel("ชื่อโฮสต์").fill("Legacy Agent fixture");
    await page.getByLabel("HTTPS URL").fill(`http://127.0.0.1:${legacyProxy.address().port}`);
    await page.getByLabel("Token สำหรับเชื่อมต่อ").fill(token);
    await page.getByRole("button", { name: "ตรวจและเพิ่มโฮสต์" }).click();
    await page.getByRole("button", { name: "ตั้งค่า", exact: true }).click();
    await page.getByRole("tab", { name: "ข้อมูลและการสำรอง" }).click();
    const truncatedExport = path.join(root, "truncated-agent.json");
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, truncatedExport);
    await page.getByRole("button", { name: "ส่งออก log วินิจฉัย" }).click();
    const truncatedBundle = await readWhenWritten(truncatedExport);
    assert.equal(truncatedBundle.truncated, true);
    assert.equal(truncatedBundle.agentSourcesUnavailable, 0);
    assert(truncatedBundle.agentEvidence.some((item) => item.status === "available" && item.truncated === true));
    legacyMode = "legacy";
    const legacyExport = path.join(root, "legacy-agent.json");
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, legacyExport);
    await page.getByRole("button", { name: "ส่งออก log วินิจฉัย" }).click();
    const legacyBundle = await readWhenWritten(legacyExport);
    assert.equal(legacyBundle.agentSourcesTotal, 2);
    assert.equal(legacyBundle.agentSourcesUnavailable, 1);
    assert.equal(legacyBundle.agentEvidence.filter((item) => item.status === "available").length, 1);
    legacyProxy.closeAllConnections();
    await new Promise((resolve) => legacyProxy.close(resolve));
    legacyProxy = null;
    agent.kill();
    await once(agent, "exit");
    agent = null;
    await page.evaluate(() => window.boxFleet.refresh());
    await page.getByRole("button", { name: "ตั้งค่า", exact: true }).click();
    await page.getByRole("tab", { name: "ข้อมูลและการสำรอง" }).click();
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, exportTwo);
    await page.getByRole("button", { name: "ส่งออก log วินิจฉัย" }).click();
    await fs.stat(exportTwo);
    const second = JSON.parse(await fs.readFile(exportTwo, "utf8"));
    assert(second.agentSourcesUnavailable >= 1);
    assert(second.agentEvidence.some((item) => item.status === "unavailable"));
    assert(!JSON.stringify(second).includes(token));
    assert(!JSON.stringify(second).includes("SIM-"));
    console.log("Electron simulator UI: F2, floating window, clipboard paste, WebM, diagnostic ranges, truncated/legacy/offline Agent passed");
  } finally {
    if (legacyProxy) { legacyProxy.closeAllConnections(); await new Promise((resolve) => legacyProxy.close(resolve)); }
    if (agent) { agent.kill(); await once(agent, "exit").catch(() => {}); }
    if (app) await app.close().catch(() => {});
    const resolvedRoot = await fs.realpath(root);
    const resolvedTemp = await fs.realpath(os.tmpdir());
    if (path.dirname(resolvedRoot) === resolvedTemp && path.basename(resolvedRoot).startsWith("boxfleet-diagnostic-ui-"))
      await fs.rm(resolvedRoot, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
