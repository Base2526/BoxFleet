/* global window, document */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { _electron } = require("playwright-core");

async function check(mode, executablePath, evidence) {
  const sim = mode === "sim";
  assert(sim || mode === "xiaomi");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "boxfleet-live-card-"));
  const env = { ...process.env };
  if (sim) Object.assign(env, { BOXFLEET_SIMULATOR: "1", BOXFLEET_ALL_READY: "1" });
  const app = await _electron.launch({ executablePath, args: ["--user-data-dir=" + profile], env });
  try {
    const w = await app.firstWindow();
    w.setDefaultTimeout(30000);
    const result = { mode, version: await app.evaluate(({ app }) => app.getVersion()) };
    if (sim) {
      // Pause only the simulated media reads so the packaged UI exercises its real timers.
      await app.evaluate(({ app }) => {
        const { MediaSessions } = process.mainModule.require(app.getAppPath() + "/backend/media.cjs");
        const read = MediaSessions.prototype.read;
        process.env.BOXFLEET_TEST_PAUSE_FRAMES = "1";
        MediaSessions.prototype.read = function (id, after) {
          if (process.env.BOXFLEET_TEST_PAUSE_FRAMES === "fail") throw Error("สตรีมหยุดระหว่างทดสอบ");
          const frame = read.call(this, id, after);
          return process.env.BOXFLEET_TEST_PAUSE_FRAMES === "1" ? { ...frame, image: null } : frame;
        };
      });
    }
    const pause = (value) => app.evaluate((_, v) => { process.env.BOXFLEET_TEST_PAUSE_FRAMES = v; }, value);
    await w.evaluate(() => window.boxFleet.refresh());
    const card = sim ? w.locator(".phone-card").first() : w.locator(".phone-card").filter({ hasText: "25078RA3EA" });
    await card.getByRole("button", { name: "เปิดจอสดในการ์ด" }).click();
    if (sim) {
      await card.locator('[data-frame-state="waiting"]').waitFor();
      await pause("0");
    }
    const frame = card.locator('img[data-fresh="true"]');
    await frame.waitFor();
    const first = await frame.evaluate(el => ({ sequence: Number(el.dataset.sequence), time: Number(el.dataset.frameTime), device: el.dataset.device }));
    await w.waitForFunction(({sequence, time, device}) =>
      Array.from(document.querySelectorAll(".compact-stream img")).some(el =>
        el.dataset.device === device && Number(el.dataset.sequence) > sequence && Number(el.dataset.frameTime) > time), first);
    const observed = await frame.evaluate(el => ({
      sequence: Number(el.dataset.sequence), frameTime: Number(el.dataset.frameTime), firstFrameMs: Number(el.dataset.firstMs),
      width: el.naturalWidth, height: el.naturalHeight, objectFit: window.getComputedStyle(el).objectFit,
    }));
    assert.equal(observed.objectFit, "contain");
    result.frames = { firstSequence: first.sequence, ...observed };
    result.status = await card.locator(".live-status").innerText();
    assert.equal(await card.locator(".live-facts").count(), 0);
    const details = card.getByRole("button", {name:"รายละเอียด", exact:true});
    await details.click();
    assert.match(await card.locator(".live-facts").innerText(), /เฟรมเป้าหมาย/);
    assert(await card.getByText("อัดจอสด WebM").isEnabled());
    if (sim) {
      await pause("1");
      await card.locator('[data-frame-state="stale"]').waitFor();
      assert(await card.getByText("อัดจอสด WebM").isDisabled());
      assert.match(await card.locator(".state").innerText(), /เชื่อมต่อ/);
      await card.getByRole("button", {name:"ย่อรายละเอียด"}).click();
      if (evidence) await card.screenshot({
        path: path.join(evidence, "sim-stale.png"),
        mask: [card.locator(".live-footer span").first()],
        maskColor: "#526782",
      });
      await pause("0");
      await frame.waitFor();
      result.staleRecovered = true;
      await pause("fail");
      await card.locator('[data-frame-state="stopped"]').waitFor();
      assert.equal(await card.getByText("รอเฟรมแรก", {exact:true}).count(), 0);
      assert.equal(await card.getByRole("alert").innerText(), "สตรีมหยุดระหว่างทดสอบ");
      await pause("0");
      await card.getByRole("button", {name:"เปิดจอสดอีกครั้ง"}).click();
      await frame.waitFor();
      assert.equal(await frame.getAttribute("data-device"), first.device);
      result.retryRecovered = true;
    }
    await card.getByRole("button", {name:"โฟกัสเครื่องนี้"}).click();
    const focusFrame = w.locator('.focus-screen img[data-fresh="true"]');
    await focusFrame.waitFor();
    assert.equal(await focusFrame.getAttribute("data-device"), first.device);
    await w.getByRole("button", { name:"กลับจอรวม" }).click();
    await frame.waitFor();
    result.focusReturned = true;
    await details.click();
    await card.getByRole("button", {name:"ปิดจอสดในการ์ด"}).click();
    await card.locator(".screen-button img").waitFor();
    assert.equal(await card.locator(".compact-stream").count(), 0);
    result.thumbnailRestored = true;
    if (evidence) fs.writeFileSync(path.join(evidence, mode + ".json"), JSON.stringify(result, null, 2) + "\n");
    console.log(result);
  } catch (error) {
    const w = app.windows()[0];
    if (w) console.error(await w.locator(".compact-stream").allTextContents());
    throw error;
  } finally {
    await app.close();
    fs.rmSync(profile, { recursive:true, force:true, maxRetries:4, retryDelay:200 });
  }
}
const [mode, exe, evidence] = process.argv.slice(2);
if (evidence) fs.mkdirSync(evidence, {recursive:true});
check(mode, exe, evidence).catch(e => { console.error(e); process.exitCode = 1; });
