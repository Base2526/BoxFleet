/* global window, document, innerHeight, innerWidth, scrollY, scrollTo */
const fs = require("fs"),
  path = require("path"),
  os = require("os"),
  assert = require("assert/strict");
const { _electron } = require("playwright-core");
const phase = process.argv[2],
  real = phase === "xiaomi",
  out = "docs/evidence/0.3.5",
  version = phase === "before" ? "0.3.4" : "0.3.5";
const exe =
  process.argv[3] ||
  path.resolve(
    "release/" +
      version +
      "/mac-arm64/BoxFleet Desktop.app/Contents/MacOS/BoxFleet Desktop",
  );
(async () => {
  let records = [];
  for (const n of real ? [1] : phase === "before" ? [4, 1] : [0, 1, 4, 12]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "box-layout-"));
    const env = { ...process.env };
    if (!real)
      Object.assign(env, {
        BOXFLEET_SIMULATOR: String(n),
        BOXFLEET_ALL_READY: "1",
        BOXFLEET_SIM_FAULTS: "0",
      });
    let app = await _electron.launch({
      executablePath: exe,
      args: ["--user-data-dir=" + dir],
      env,
    });
    try {
      const w = await app.firstWindow();
      w.setDefaultTimeout(real ? 30000 : 12000);
      await w.evaluate(() => window.boxFleet.refresh());
      const cards = w.locator(".phone-card");
      if (!real)
        await w.waitForFunction(
          (n) => document.querySelectorAll(".phone-card").length === n,
          n,
        );
      const card = real
        ? cards.filter({ hasText: "25078RA3EA" })
        : cards.first();
      for (const [width, height] of phase === "before" || real
        ? [[1440, 900]]
        : [
            [1280, 800],
            [1440, 900],
          ]) {
        await app.evaluate(
          ({ BrowserWindow }, [width, height]) =>
            BrowserWindow.getAllWindows()[0].setContentSize(width, height),
          [width, height],
        );
        const cdp = await w.context().newCDPSession(w);
        await cdp.send("Emulation.setDeviceMetricsOverride", {
          width,
          height,
          deviceScaleFactor: 1,
          mobile: false,
        });
        if (real) await card.locator(".screen-button").waitFor();
        else if (n) await card.locator(".screen-button img").waitFor();
        const stats = await w.evaluate(() => ({
          width: innerWidth,
          height: innerHeight,
          overflow: document.documentElement.scrollWidth - innerWidth,
          top: document
            .querySelector(".screen-button img")
            ?.getBoundingClientRect().top,
        }));
        records.push({ n, ...stats });
        if (phase === "after") {
          assert.equal(stats.overflow, 0);
          if (n) assert(stats.top <= 160);
        }
        if (phase === "after" && n === 12) {
          const last = cards.last();
          await last.getByRole("checkbox").check();
          await w.evaluate(() =>
            scrollTo(0, document.documentElement.scrollHeight),
          );
          const geometry = await w.evaluate(() => {
            const cells = document.querySelectorAll(".phone-card");
            const last = cells[cells.length - 1];
            return {
              lastBottom: last.getBoundingClientRect().bottom,
              barTop: document
                .querySelector(".batch-panel")
                .getBoundingClientRect().top,
              controlsClear: Array.from(cells).every(
                (cell) =>
                  cell.querySelector(".screen-button").getBoundingClientRect()
                    .bottom <=
                  cell.querySelector(".card-actions").getBoundingClientRect()
                    .top +
                    1,
              ),
            };
          });
          assert(geometry.controlsClear);
          assert(geometry.lastBottom <= geometry.barTop + 1);
          records.push({ geometry, width });
          const at = await w.evaluate(() => scrollY);
          await last.locator(".card-name").click();
          await w.getByRole("button", { name: "กลับจอรวม" }).click();
          assert(Math.abs((await w.evaluate(() => scrollY)) - at) <= 2);
          await w
            .locator(".batch-panel")
            .getByText("ล้าง", { exact: true })
            .click();
          await w.evaluate(() => scrollTo(0, 0));
        }
        if (width === 1440 && n === 4)
          await w.screenshot({
            scale: "css",
            path: out + "/" + phase + "-grid.png",
          });
        if (width === 1440 && n === 1 && !real) {
          await card.locator(".screen-button").click();
          await w.locator(".focus-screen img").waitFor();
          await w.screenshot({
            scale: "css",
            path: out + "/" + phase + "-focus.png",
          });
          await w.keyboard.press("Escape");
        }
      }
      if (phase === "after" && n === 4) {
        // Hold A's reply until B is visible. Exercise the normal focus controls.
        await app.evaluate(({ app }) => {
          const { SimProvider } = process.mainModule.require(
            app.getAppPath() + "/backend/providers.cjs",
          );
          const action = SimProvider.prototype.action;
          SimProvider.prototype.action = async function (serial, request) {
            if (serial === "SIM-001" && request.type === "back") {
              await new Promise((resolve) => setTimeout(resolve, 1000));
              throw Error("ทดสอบผลล่าช้าของ A");
            }
            return action.call(this, serial, request);
          };
        });
        await card.locator(".card-name").click();
        await w
          .getByRole("dialog")
          .getByRole("button", { name: "Back", exact: true })
          .click();
        await w.getByRole("button", { name: "กลับจอรวม" }).click();
        await cards.nth(1).locator(".screen-button").click();
        await w.waitForFunction(async () =>
          (await window.boxFleet.snapshot()).audit.some(
            (e) => e.type === "back" && e.state === "failed",
          ),
        );
        assert.equal(
          await w
            .getByRole("dialog")
            .getByText(/ทดสอบผลล่าช้าของ A/)
            .count(),
          0,
        );
        assert.match(await w.locator(".focus-head").textContent(), /SIM-002/);
        await w.getByRole("button", { name: "กลับจอรวม" }).click();
        await card.locator("details summary").click();
        assert.match(
          await card.locator("details").innerText(),
          /ทดสอบผลล่าช้าของ A/,
        );
        records.push({
          lateResult: "A failed after B opened; reason shown on A only",
        });
        const sel = cards.locator("input[type=checkbox]");
        await sel.nth(0).check();
        await sel.nth(1).check();
        await card.locator(".screen-button").click();
        await w.getByRole("button", { name: "กลับจอรวม" }).click();
        assert(await sel.nth(1).isChecked());
        let confirmation;
        w.once("dialog", async (d) => {
          confirmation = d.message();
          await d.accept();
        });
        await w
          .locator(".batch-panel")
          .getByRole("button", { name: "Home", exact: true })
          .click();
        await w.waitForFunction(
          () =>
            document.querySelectorAll(".recent-command").length >= 2 &&
            Array.from(document.querySelectorAll(".recent-command")).filter(
              (e) => e.textContent.includes("สำเร็จ"),
            ).length === 2,
        );
        records.push({ batch: confirmation });
        await app.evaluate(({ app }) => {
          const { SimProvider } = process.mainModule.require(
            app.getAppPath() + "/backend/providers.cjs",
          );
          const list = SimProvider.prototype.list;
          SimProvider.prototype.list = async function () {
            return (await list.call(this)).filter(
              (d) => d.serial !== "SIM-002",
            );
          };
        });
        await w.evaluate(() => window.boxFleet.refresh());
        await w
          .locator(".batch-panel")
          .getByText("ออฟไลน์ 1 เครื่อง")
          .waitFor();
        w.once("dialog", async (d) => {
          confirmation = d.message();
          await d.accept();
        });
        await w
          .locator(".batch-panel")
          .getByRole("button", { name: "Home", exact: true })
          .click();
        await w.waitForFunction(async () => {
          const job = (await window.boxFleet.snapshot()).jobs[0];
          return (
            job?.targets.some((d) => d.state === "failed") &&
            job.targets.some((d) => d.state === "succeeded")
          );
        });
        assert(confirmation.includes("ออฟไลน์"));
        records.push({ disconnectPreview: confirmation });
        await w.getByLabel("กรองสถานะ").selectOption("all");
        await cards
          .filter({ hasText: "ไม่ได้เชื่อมต่อ" })
          .getByText("รายละเอียดข้อผิดพลาด")
          .click();
        const offline = await cards
          .filter({ hasText: "ไม่ได้เชื่อมต่อ" })
          .locator("details")
          .innerText();
        records.push({ offline });
      }
      if (real) {
        await card.getByText("เปิดจอสดในการ์ด", { exact: true }).click();
        await card.locator("img[data-sequence]").waitFor();
        await w.waitForFunction(
          () =>
            Number(
              document.querySelector("img[data-sequence]")?.dataset.sequence,
            ) > 1,
        );
        records.push({
          live: await card
            .locator("img[data-sequence]")
            .getAttribute("data-frame-time"),
          status: await card.locator(".live-view [role=status]").textContent(),
        });
        assert.equal(await card.locator(".thumb-time").count(), 0);
        if (await card.locator(".compact-stream").count()) await card.getByRole("button", {name:"รายละเอียด", exact:true}).click();
        await card.getByText("ปิดจอสดในการ์ด", { exact: true }).click();
        await card.locator(".thumb-time").waitFor();
        await w.waitForFunction(() =>
          document
            .querySelector(".thumb-time")
            ?.textContent.includes("ภาพย่อ ·"),
        );
        records.push({
          thumbnail: await card.locator(".thumb-time").textContent(),
        });
      }
      if (phase === "after" && !n) {
        await w.getByRole("button", { name: "ขยายเมนู" }).click();
        await app.close();
        app = await _electron.launch({
          executablePath: exe,
          args: ["--user-data-dir=" + dir],
          env,
        });
        const reopened = await app.firstWindow();
        await reopened.getByRole("button", { name: "ย่อเมนู" }).waitFor();
        records.push({ navAfterRestart: "expanded" });
      }
    } finally {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  fs.writeFileSync(
    out + "/" + phase + ".json",
    JSON.stringify(records, null, 2),
  );
  console.log(records);
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
