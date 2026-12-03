/* global window */
const labLogin = require("./stf-qa-login.cjs");
const { _electron } = require("playwright-core");
const os = require("node:os"),
  path = require("node:path"),
  fs = require("node:fs/promises");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
// This test is limited to the isolated STF mock-auth lab and explicitly named AVDs.
async function main() {
  const base = "http://127.0.0.1:17101",
    qa = JSON.parse(await fs.readFile(process.env.BOX_STF_QA_FILE));
  const serial = "host.docker.internal:5585",
    avd = "emulator-5584";
  const adb = (...args) =>
    execFileSync("adb", ["-s", avd, ...args], {
      encoding: "utf8",
      timeout: 15000,
    });
  assert.equal(adb("emu", "avd", "name").split(/\r?\n/)[0], "BoxStfQA");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "box-stf-ui-"));
  const exe = process.argv[2],
    start = new Date().toISOString();
  let app, w;
  const api = async (route) => {
    const r = await fetch(base + "/api/v1" + route, {
      headers: { authorization: "Bearer " + qa.token },
    });
    return r.json();
  };
  const evidence = process.env.BOX_STF_EVIDENCE;
  try {
    app = await _electron.launch({
      executablePath: exe || require("electron"),
      args: [...(exe ? [] : ["."]), "--user-data-dir=" + dir],
      env: { ...process.env, BOX_PHONE_SIMULATOR: "0" },
    });
    w = await app.firstWindow();
    w.setDefaultTimeout(16000);
    await w.locator("nav button").filter({ hasText: "โฮสต์" }).click();
    await w.getByLabel("ระบบ", { exact: true }).selectOption("stf");
    await w.getByPlaceholder("เช่น Rack A").fill("STF QA");
    await w.getByPlaceholder("https://192.168.1.20:4777").fill(base);
    await w.getByPlaceholder("STF access token").fill(qa.token);
    await w.getByRole("button", { name: "ทดสอบการเชื่อมต่อ STF" }).click();
    await w
      .getByRole("status")
      .filter({ hasText: /พบ Android/ })
      .waitFor();
    await w.getByRole("button", { name: "เชื่อมต่อโฮสต์", exact: true }).click();
    await w.getByRole("button", { name: "เข้าสู่ระบบควบคุม STF" }).waitFor();
    console.log("STF inventory visible in Electron");
    await labLogin(app, w);
    await w.locator("nav button").filter({ hasText: "จอรวม" }).click();
    const card = w
      .locator(".phone-card")
      .filter({ hasText: "box-lab-linux" })
      .first();
    await card.waitFor();
    if (evidence)
      await w.screenshot({ path: path.join(evidence, "stf-inventory.png") });
    await card.locator(".screen-button").click();
    const dlg = w.getByRole("dialog");
    await dlg.getByRole("button", { name: "จอง 15 นาที" }).click();
    await w.waitForFunction(
      async (serial) =>
        (await window.boxPhone.snapshot()).devices
          .find((d) => d.serial === serial)
          ?.capabilities.includes("home"),
      serial,
      { timeout: 16000 },
    );
    let device;
    for (let i = 0; i < 60; i++) {
      device = (
        await api(
          "/user/devices/" +
            encodeURIComponent(serial) +
            "?fields=serial,owner,provider",
        )
      ).device;
      if (device?.owner?.email === "boxqa@example.test") break;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(device, "STF must confirm the owner");
    assert.equal(device.owner.email, "boxqa@example.test");
    adb("shell", "am", "start", "-a", "android.settings.SETTINGS");
    const t = Date.now();
    await dlg.getByRole("button", { name: "จอสดในแอป" }).click();
    await dlg.getByAltText("จอสด", { exact: true }).waitFor({ timeout: 18000 });
    const firstFrameMs = Date.now() - t;
    await dlg.getByRole("button", { name: "Home", exact: true }).click();
    await w.waitForFunction(
      async (serial) =>
        (await window.boxPhone.snapshot()).devices.find(
          (d) => d.serial === serial,
        )?.lastCommand?.state === "succeeded",
      serial,
    );
    await dlg.getByText(/ส่งคำสั่งไป.*แล้ว/).waitFor();
    const activity = adb("shell", "dumpsys", "activity", "activities")
      .split("\n")
      .filter((s) => /topResumedActivity|mResumedActivity/.test(s))
      .join(" ");
    assert.match(activity, /launcher|NexusLauncherActivity/i);
    if (evidence)
      await w.screenshot({ path: path.join(evidence, "stf-control.png") });
    await dlg.getByRole("button", { name: "ปิด ×" }).click();
    const b = w.locator(".phone-card").filter({ hasText: "box-lab-b" }).first();
    await b.locator(".screen-button").click();
    await dlg.getByRole("button", { name: "จอง 15 นาที" }).click();
    await dlg.getByText("จอง 15 นาทีแล้ว", { exact: true }).waitFor();
    await dlg.getByRole("button", { name: "ปิด ×" }).click();
    for (const row of [card, b]) {
      await row.getByRole("button", { name: "เลือก", exact: true }).click();
      await row.getByRole("button", { name: "เปิดจอสดในการ์ด" }).click();
      await row.getByAltText("จอสด", { exact: true }).waitFor();
    }
    const snap = await w.evaluate(() => window.boxPhone.snapshot());
    const processes = await app.evaluate(({ app }) =>
      app.getAppMetrics().map((p) => ({
        type: p.type,
        cpuPercent: p.cpu.percentCPUUsage,
        workingSetKiB: p.memory.workingSetSize,
      })),
    );
    const liveScreens = await w.locator('.phone-card img[alt="จอสด"]').count();
    assert.equal(liveScreens, 2);
    const jpegBytes = await w.evaluate(async (s) => {
      const device = (await window.boxPhone.snapshot()).devices.find(
        (d) => d.serial === s,
      );
      const image = await window.boxPhone.screenshot(device.id);
      if (!image.startsWith("data:image/jpeg;base64,/9j/"))
        throw Error("expected a JPEG from STF");
      return atob(image.split(",")[1]).length;
    }, serial);
    if (evidence)
      await w.screenshot({
        path: path.join(evidence, "stf-two-providers.png"),
      });
    w.once("dialog", (d) => d.accept());
    await w.getByRole("button", { name: "Home", exact: true }).click();
    const batch = await (async () => {
      for (let i = 0; i < 100; i++) {
        const j = await w.evaluate(
          async () => (await window.boxPhone.snapshot()).jobs[0],
        );
        if (j && j.state !== "running") return j;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw Error("STF batch timeout");
    })();
    assert.equal(
      batch.targets.filter((t) => t.state === "succeeded").length,
      2,
    );
    for (const row of [b, card]) {
      await row.getByRole("button", { name: "รายละเอียด", exact: true }).click();
      await dlg.getByRole("button", { name: "คืนเครื่อง", exact: true }).click();
      await dlg.getByText("คืนเครื่องแล้ว", { exact: true }).waitFor();
      const targetSerial = row === b ? "host.docker.internal:5587" : serial;
      await w.waitForFunction(async (s) => {
        const d = (await window.boxPhone.snapshot()).devices.find(
          (d) => d.serial === s,
        );
        return d && !d.boxSession && !d.stfOwner;
      }, targetSerial);
      const deadline = Date.now() + 8000;
      while (
        (await api("/devices/" + encodeURIComponent(targetSerial))).device
          ?.owner
      ) {
        if (Date.now() >= deadline)
          throw Error("STF still reports the released reservation");
        await new Promise((r) => setTimeout(r, 120));
      }
      if (row === b) await dlg.getByRole("button", { name: "ปิด ×" }).click();
    }
    await w.waitForFunction(
      async (serial) =>
        !(await window.boxPhone.snapshot()).devices.find(
          (d) => d.serial === serial,
        )?.stfOwner,
      serial,
    );
    await dlg.getByText("คืนเครื่องแล้ว", { exact: true }).waitFor();
    assert.equal(
      (await api("/devices/" + encodeURIComponent(serial))).device.owner,
      null,
    );
    const report = {
      at: start,
      packaged: !!exe,
      registry: snap.devices.length,
      commandReady: snap.devices.filter((d) => d.capabilities?.includes("home"))
        .length,
      liveScreens,
      firstFrameMs,
      processes,
      screenshotBytes: jpegBytes,
      queueAndCommandMs: batch.targets.map((t) => ({
        host: t.providerName,
        queue: t.queueMs,
        execution: Date.parse(t.finishedAt) - Date.parse(t.sentAt),
      })),
      provider: device.provider.name,
      device: "Android Emulator API 37",
      homeVerifiedInAndroid: true,
      ownershipReleased: true,
      twoProviderBatch: batch.targets.map((t) => ({
        id: t.deviceId,
        host: t.providerName,
        state: t.state,
        correlationId: t.correlationId,
      })),
    };
    console.log(JSON.stringify(report));
    if (evidence)
      await fs.writeFile(
        path.join(evidence, "stf-ui.json"),
        JSON.stringify(report, null, 2),
      );
  } catch (e) {
    if (w)
      console.error(
        "UI",
        await w
          .locator(".notice")
          .allTextContents()
          .catch(() => []),
      );
    throw e;
  } finally {
    await app?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error(e.stack);
  process.exitCode = 1;
});
