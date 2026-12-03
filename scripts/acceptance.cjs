/* global window, document, requestAnimationFrame, cancelAnimationFrame, MutationObserver */

const { _electron } = require("playwright-core");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const executablePath = process.argv[2] || require("electron");
const packaged = path.resolve(executablePath) !== path.resolve(require("electron"));
async function launch(dir, env) {
  return _electron.launch({
    executablePath,
    args: [...(packaged ? [] : ["."]), "--user-data-dir=" + dir],
    env: { ...process.env, ...env },
  });
}
async function waitForDevices(page, count) {
  await page.waitForFunction(
    async (n) => (await window.boxFleet.snapshot()).devices.length === n,
    count,
    { timeout: 30000 },
  );
}
async function load(n, faults, withVideo = false, occupied = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "box-load-"));
  const token = crypto.randomBytes(20).toString("hex");
  const cfg = path.join(root, "operators.json");
  const accounts = ["admin", "operator"].map((role) => ({
    role,
    id: role,
    token: crypto.randomBytes(32).toString("hex"),
    expires: new Date(Date.now() + 300000).toISOString(),
  }));
  const port = occupied ? await require("./qa-operator.cjs").testPort() : 0;
  if (occupied) {
    const cert = path.join(root, "cert"),
      key = path.join(root, "key");
    require("child_process").execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-nodes",
        "-newkey",
        "rsa:2048",
        "-keyout",
        key,
        "-out",
        cert,
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
      ],
      { stdio: "ignore" },
    );
    await fs.writeFile(
      cfg,
      JSON.stringify({ bind: "127.0.0.1", port, cert, key, accounts }),
      { mode: 0o600 },
    );
  }
  const agent = spawn(process.execPath, ["backend/agent-server.cjs"], {
    env: {
      ...process.env,
      BOXFLEET_AGENT_PORT: "0",
      BOXFLEET_AGENT_TOKEN: token,
      BOXFLEET_SIMULATOR: String(n / 2),
      BOXFLEET_ALL_READY: faults ? "0" : "1",
      BOXFLEET_SIM_FAULTS: faults ? "offline" : "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let app;
  try {
    const [line] = await once(agent.stdout, "data");
    const url = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    app = await launch(root, {
      ...(occupied ? { BOXFLEET_OPERATOR_CONFIG: cfg } : {}),
      BOXFLEET_SIMULATOR: String(n / 2),
      BOXFLEET_ALL_READY: faults ? "0" : "1",
      BOXFLEET_SIM_FAULTS: faults ? "offline" : "0",
    });
    const w = await app.firstWindow();
    if (occupied) {
      await w.locator('input[type="password"]').fill(accounts[0].token);
      await w.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).click();
    }
    await waitForDevices(w, n / 2);
    if (n === 10 && !faults && !occupied) {
      await w.getByRole("button", { name: "โฮสต์", exact: true }).click();
      await w.getByLabel("ชื่อโฮสต์").fill("QA");
      await w.getByLabel("HTTPS URL").fill(url);
      await w.getByLabel("Token สำหรับเชื่อมต่อ").fill(token);
      await w.getByRole("button", { name: "ตรวจและเพิ่มโฮสต์" }).click();
      await w.locator(".notice").getByText("ตรวจการเชื่อมต่อและเพิ่มโฮสต์แล้ว").waitFor();
      await w.getByRole("button", { name: "จอรวม", exact: true }).click();
    } else await w.evaluate((data) => window.boxFleet.addHost(data), {
      name: "QA", url, token,
    });
    await waitForDevices(w, n);
    if (occupied) {
      const targets = await w.evaluate(async () => {
        const s = await window.boxFleet.snapshot();
        return s.hosts.map(
          (h) =>
            s.devices.find((d) => d.hostId === h.id && d.state === "device").id,
        );
      });
      for (const deviceId of targets)
        assert.equal(
          (
            await require("./qa-operator.cjs").operatorRequest(
              {
                port,
                cert: path.join(root, "cert"),
                servername: "localhost",
                token: accounts[1].token,
              },
              "/v1/reserve",
              { deviceId, minutes: 2 },
            )
          ).status,
          200,
        );
    }
    const search = w.getByLabel("ค้นหาเครื่อง");
    await search.evaluate((input) => {
      window.boxSearchCommitMs = null;
      input.addEventListener(
        "input",
        () => {
          const start = performance.now();
          const observer = new MutationObserver(() => {
            if (document.querySelectorAll(".phone-card").length === 2) {
              window.boxSearchCommitMs = performance.now() - start;
              observer.disconnect();
            }
          });
          observer.observe(document.body, { childList: true, subtree: true });
        },
        { once: true, capture: true },
      );
    });
    const inputStart = performance.now();
    await search.fill("SIM-002");
    try {
      await w.waitForFunction(
        () => document.querySelectorAll(".phone-card").length === 2,
      );
    } catch (error) {
      const state = await w.evaluate(async () => ({
        cards: document.querySelectorAll(".phone-card").length,
        search: document.querySelector('input[aria-label="ค้นหาเครื่อง"]')?.value,
        devices: (await window.boxFleet.snapshot()).devices.map(({ serial, state }) => ({ serial, state })),
      }));
      throw Error(`Search did not show both simulator routes: ${JSON.stringify(state)}`, { cause: error });
    }
    const searchResponseMs = Math.round(performance.now() - inputStart);
    const searchCommitMs = await w.evaluate(() => window.boxSearchCommitMs);
    assert.equal(typeof searchCommitMs, "number");
    await search.fill("");
    let frameMetrics = [];
    if (withVideo) {
      await w.getByLabel("จำนวนจอสดสูงสุด").selectOption("8");
      await w.evaluate(async () => {
        const snap = await window.boxFleet.snapshot();
        const order = snap.hosts.flatMap((h) =>
          snap.devices
            .filter((d) => d.hostId === h.id && d.state === "device")
            .slice(0, 4)
            .map((d) => d.id),
        );
        await window.boxFleet.setSettings({
          sort: "manual",
          layout: order,
          fps: 5,
        });
      });
      for (let i = 0; i < 8; i++)
        await w
          .locator(".phone-card")
          .nth(i)
          .getByRole("button", { name: "เปิดจอสดในการ์ด" })
          .click();
      await w.waitForFunction(
        () =>
          document.querySelectorAll('.phone-card img[alt="จอสด"]').length === 8,
      );
      frameMetrics = await w.evaluate(async () => {
        const frames = new Map(),
          end = Date.now() + 1400;
        while (Date.now() < end) {
          for (const img of document.querySelectorAll(
            'img[data-sequence][data-fresh="true"]',
          )) {
            const { device, sequence, frameTime } = img.dataset,
              at = Number(frameTime),
              seq = Number(sequence);
            const row = frames.get(device) || {
              device,
              firstFrameMs: Number(img.dataset.firstMs),
              lastSourceTime: 0,
              lastSequence: 0,
              intervals: [],
            };
            if (seq > row.lastSequence) {
              if (row.lastSourceTime)
                row.intervals.push(at - row.lastSourceTime);
              row.lastSourceTime = at;
              row.lastSequence = seq;
              frames.set(device, row);
            }
          }
          await new Promise((r) => setTimeout(r, 45));
        }
        return [...frames.values()].map(({ intervals, ...r }) => ({
          ...r,
          observedSourceFrameIntervalP95Ms:
            intervals.sort((a, b) => a - b)[
              Math.ceil(intervals.length * 0.95) - 1
            ] ?? null,
        }));
      });
      assert.equal(frameMetrics.length, 8);
      for (const r of frameMetrics)
        assert(r.observedSourceFrameIntervalP95Ms > 0);
      if (process.platform !== "win32") {
        agent.kill("SIGSTOP");
        try {
          await w.waitForFunction(
            () =>
              document.querySelectorAll('img[data-fresh="true"]').length === 4,
            null,
            { timeout: 8500 },
          );
        } finally {
          agent.kill("SIGCONT");
        }
        try {
          await w.waitForFunction(
            () =>
              document.querySelectorAll('img[data-fresh="true"]').length === 8,
            null,
            { timeout: 12000 },
          );
        } catch (error) {
          console.error(
            await w.locator(".phone-card [role=status]").allTextContents(),
          );
          throw error;
        }
      }
    }
    const result = await w.evaluate(async () => {
      const api = window.boxFleet;
      const snap = await api.snapshot(),
        ids = snap.devices.map((d) => d.id);
      const previewStart = performance.now();
      const preview = await api.preview({
        deviceIds: ids,
        action: { type: "home" },
      });
      const previewMs = performance.now() - previewStart;
      const start = performance.now();
      const samples = [];
      let lastTick, raf;
      function sample(t) {
        if (lastTick !== undefined) samples.push(t - lastTick);
        lastTick = t;
        raf = requestAnimationFrame(sample);
      }
      raf = requestAnimationFrame(sample);
      const jobs = await Promise.all(
        [ids.slice(0, ids.length / 2), ids.slice(ids.length / 2)].map(
          (deviceIds) =>
            api.batch({ deviceIds, action: { type: "home" }, concurrency: 8 }),
        ),
      );
      let rows;
      do {
        await new Promise((r) => requestAnimationFrame(r));
        rows = (await api.snapshot()).jobs.filter((j) =>
          jobs.some((v) => v.id === j.id),
        );
        if (performance.now() - start > 30000) throw Error("load timeout");
      } while (rows.some((j) => j.state === "running"));
      cancelAnimationFrame(raf);
      const targets = rows.flatMap((j) => j.targets),
        ms = targets
          .filter((t) => t.sentAt)
          .map((t) => Date.parse(t.finishedAt) - Date.parse(t.sentAt));
      function pct(values, p) {
        return (
          values.sort((a, b) => a - b)[
            Math.max(0, Math.ceil(values.length * p) - 1)
          ] ?? null
        );
      }
      return {
        registry: ids.length,
        offline: snap.devices.filter((d) => d.state === "offline").length,
        commandReady: preview.filter((r) => r.steps[0].supported).length,
        previewMs,
        selected: ids.length,
        rejectedBeforeSend: targets.filter(
          (t) => !t.sentAt && ["failed", "cancelled"].includes(t.state),
        ).length,
        unknown: targets.filter((t) => t.state === "unknown").length,
        liveScreens: document.querySelectorAll(
          '.phone-card img[alt="จอสด"][data-fresh="true"]',
        ).length,
        hosts: 2,
        concurrentJobs: 2,
        sent: targets.filter((t) => t.sentAt).length,
        results: targets.length,
        targets: targets.map((t) => ({
          deviceId: t.deviceId,
          hostId: t.hostId,
          state: t.state,
          sentAt: t.sentAt || null,
          finishedAt: t.finishedAt || null,
          queueMs: t.queueMs ?? null,
        })),
        succeeded: targets.filter((t) => t.state === "succeeded").length,
        failed: targets.filter((t) => t.state === "failed").length,
        batchMs: Math.round(performance.now() - start),
        commandP50Ms: pct(ms, 0.5),
        commandP95Ms: pct(ms, 0.95),
        queueP95Ms: pct(
          targets.filter((t) => t.queueMs != null).map((t) => t.queueMs),
          0.95,
        ),
        rendererFrameIntervalP95Ms: pct(samples, 0.95),
        coordinatorRssMiB: (await api.snapshot()).metrics.memoryMb,
      };
    });
    result.sourceFrames = frameMetrics;
    if (withVideo) result.agentPauseFreshScreens = process.platform === "win32" ? null : [8, 4, 8];
    if (process.platform !== "win32") {
      const usage = require("node:child_process")
        .execFileSync("ps", ["-o", "%cpu=,rss=", "-p", String(agent.pid)], {
          encoding: "utf8",
        })
        .trim()
        .split(/\s+/)
        .map(Number);
      result.agentUsage = { cpuPercent: usage[0], rssKiB: usage[1] };
    } else result.agentUsage = null;
    result.searchResponseMs = searchResponseMs;
    result.reactSearchInputToDOMCommitMs = searchCommitMs;
    result.scenario = occupied
      ? "reserved-by-other"
      : faults
        ? "partial-offline"
        : "ready";
    result.electronProcesses = await app.evaluate(({ app }) =>
      app.getAppMetrics().map((p) => ({
        type: p.type,
        cpuPercent: p.cpu.percentCPUUsage,
        workingSetKiB: p.memory.workingSetSize,
      })),
    );
    assert.equal(result.results, n);
    assert.equal(result.offline, faults ? 2 : 0);
    assert.equal(result.succeeded, result.commandReady);
    assert.equal(result.failed, faults || occupied ? 2 : 0);
    return result;
  } finally {
    await app?.close();
    agent.kill();
    await fs.rm(root, { recursive: true, force: true });
  }
}
async function verifyPageGeometry(w, app, selector) {
  for (const [width, height] of [[1280, 800], [1920, 1080], [920, 700]]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), [width, height]);
    for (const collapsed of [false, true]) {
      const currentCollapsed = await w.getByRole("button", { name: "ขยายเมนู" }).count() > 0;
      if (currentCollapsed !== collapsed)
        await w.getByRole("button", { name: collapsed ? "ย่อเมนู" : "ขยายเมนู" }).click();
      const layout = await w.evaluate((rootSelector) => {
        const root = document.querySelector(rootSelector);
        const controls = [...root.querySelectorAll("button,input,select,textarea")]
          .map((node) => node.getBoundingClientRect())
          .filter((box) => box.width > 0 && box.height > 0);
        const collisions = [];
        for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length; j++) {
          const a = controls[i], b = controls[j];
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) collisions.push([i, j]);
        }
        return {
          viewport: window.innerWidth,
          viewportHeight: window.innerHeight,
          documentWidth: document.documentElement.scrollWidth,
          outOfView: controls.some((box) => box.left < -1 || box.right > window.innerWidth + 1),
          collisions,
        };
      }, selector);
      assert(layout.viewport >= width - 24 && layout.viewportHeight >= height - 80,
        `${selector} did not reach ${width}x${height}`);
      assert(layout.documentWidth <= layout.viewport + 2, `${selector} horizontal overflow at ${width}x${height}`);
      assert.equal(layout.outOfView, false, `${selector} control outside viewport at ${width}x${height}`);
      assert.equal(layout.collisions.length, 0, `${selector} controls overlap at ${width}x${height}`);
    }
  }
  if (await w.getByRole("button", { name: "ขยายเมนู" }).count())
    await w.getByRole("button", { name: "ขยายเมนู" }).click();
}

async function flow() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "boxfleet-ui-"));
  const dir = path.join(root, "boxfleet");
  const oldStore = new (require("../backend/store.cjs").JsonStore)(
    path.join(root, "box-phone-desktop", "box-phone-data.json"),
  );
  oldStore.data.settings.thumbnailInterval = 7000;
  oldStore.save();
  let app;
  try {
    app = await launch(dir, { BOXFLEET_SIMULATOR: "0" });
    let w = await app.firstWindow();
    await w.getByText("ยังไม่พบอุปกรณ์", { exact: true }).waitFor();
    assert.equal((await w.evaluate(() => window.boxFleet.snapshot())).settings.thumbnailInterval, 7000);
    assert.equal(await w.title(), "BoxFleet");
    assert.equal(await app.evaluate(({ app }) => app.getName()), "boxfleet");
    const collapsedToggle = w.getByRole("button", { name: "ขยายเมนู" });
    const collapsedToggleBox = await collapsedToggle.boundingBox();
    const collapsedNavBox = await w.locator("#primary-navigation .nav").first().boundingBox();
    assert(collapsedToggleBox && collapsedNavBox);
    assert.equal(await w.locator(".sidebar").evaluate((el) => Math.round(el.getBoundingClientRect().width)), 58);
    await collapsedToggle.click();
    const expandedToggle = w.getByRole("button", { name: "ย่อเมนู" });
    const expandedToggleBox = await expandedToggle.boundingBox();
    const expandedNavBox = await w.locator("#primary-navigation .nav").first().boundingBox();
    const brandBox = await w.locator(".brand").boundingBox();
    assert(expandedToggleBox && expandedNavBox && brandBox);
    assert.equal(await w.locator("img.brand-mark").evaluate((image) =>
      image.complete && image.naturalWidth > 0), true);
    assert.equal(await expandedToggle.getAttribute("aria-expanded"), "true");
    assert.equal(await w.locator(".sidebar").evaluate((el) => Math.round(el.getBoundingClientRect().width)), 216);
    assert(Math.abs(expandedToggleBox.y - collapsedToggleBox.y) <= 1);
    assert(Math.abs(expandedNavBox.y - collapsedNavBox.y) <= 1);
    assert(brandBox.x + brandBox.width <= expandedToggleBox.x);
    await w.getByRole("button", { name: "โฮสต์", exact: true }).click();
    await w.getByRole("heading", { name: "สถานะโฮสต์" }).waitFor();
    assert.match(await w.locator(".host-status-panel").innerText(), /พร้อมใช้งาน/);
    assert.equal(await w.getByRole("button", { name: "ตรวจและเพิ่มโฮสต์" }).isDisabled(), true);
    await w.locator(".host-extra").first().locator("summary").click();
    assert.match(await w.locator(".wireless-content").innerText(), /โหมดจำลองไม่รองรับ/);
    assert.equal(await w.getByRole("button", { name: "จับคู่", exact: true }).isDisabled(), true);
    assert.equal(await w.getByRole("button", { name: "เชื่อมต่อ", exact: true }).isDisabled(), true);
    await w.getByRole("button", { name: "ตรวจสถานะอีกครั้ง" }).click();
    await w.locator(".notice").getByText("ตรวจสถานะโฮสต์แล้ว").waitFor();
    await verifyPageGeometry(w, app, ".hosts-page");
    await w.getByRole("button", { name: "ตั้งค่า", exact: true }).click();
    await w.getByRole("tab", { name: "ทั่วไป" }).waitFor();
    assert.equal(await w.getByLabel("ช่วงอัปเดตภาพย่อ").isVisible(), false);
    await w.getByLabel("ชื่อโปรไฟล์").fill("QA UI");
    await w.getByRole("button", { name: "บันทึกเป็นโปรไฟล์" }).click();
    await w.waitForFunction(async () => !!(await window.boxFleet.snapshot()).settings.profiles?.["QA UI"]);
    await w.getByLabel("ธีม").selectOption("light");
    await w.waitForFunction(async () => (await window.boxFleet.snapshot()).settings.theme === "light");
    await w.reload();
    await w.getByRole("button", { name: "ตั้งค่า", exact: true }).click();
    assert.equal(await w.getByLabel("ธีม").inputValue(), "light");
    await w.getByLabel("ธีม").selectOption("dark");
    await w.getByRole("tab", { name: "จอและงาน" }).click();
    assert.equal(await w.getByLabel("ช่วงอัปเดตภาพย่อ").inputValue(), "7000");
    await w.getByLabel("จำนวนงานพร้อมกันสูงสุด").selectOption("16");
    await w.waitForFunction(async () => (await window.boxFleet.snapshot()).settings.maxConcurrent === 16);
    await w.getByRole("tab", { name: "ทั่วไป" }).click();
    await w.getByLabel("โปรไฟล์ที่บันทึกไว้").selectOption("QA UI");
    await w.waitForFunction(async () => (await window.boxFleet.snapshot()).settings.maxConcurrent === 8);
    await w.getByRole("tab", { name: "คีย์ลัด" }).click();
    await w.getByLabel("คีย์ลัด home").fill("x");
    await w.waitForFunction(async () => (await window.boxFleet.snapshot()).settings.keys?.home === "x");
    await w.getByLabel("คีย์ลัด home").fill("h");
    await w.getByRole("tab", { name: "ข้อมูลและการสำรอง" }).click();
    await w.getByText("บอร์ดไร้จอและ ADB key ที่ได้รับอนุญาต").click();
    assert.equal(await w.getByRole("button", { name: "เลือก ADB key และรีสตาร์ต server" }).isDisabled(), true);
    await w.getByRole("button", { name: "ส่งออกข้อมูล" }).waitFor();
    await verifyPageGeometry(w, app, ".settings-page");
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1360, 900));
    await expandedToggle.click();
    await w.evaluate(() => {
      localStorage.removeItem("boxfleet-nav");
      localStorage.setItem("box-nav", "expanded");
    });
    await w.reload();
    await w.getByRole("button", { name: "ย่อเมนู" }).waitFor();
    assert.deepEqual(await w.evaluate(() => ({
      current: localStorage.getItem("boxfleet-nav"),
      previous: localStorage.getItem("box-nav"),
    })), { current: "expanded", previous: null });
    await w.getByRole("button", { name: "ย่อเมนู" }).click();
    await app.close();
    app = await launch(dir, { BOXFLEET_SIMULATOR: "4" });
    w = await app.firstWindow();
    await waitForDevices(w, 4);
    await w
      .getByRole("button", { name: "อุปกรณ์", exact: false })
      .first()
      .click();
    await w.getByPlaceholder("ชื่อกลุ่มใหม่").fill("QA");
    await w.getByRole("button", { name: "สร้างกลุ่ม" }).click();
    await w.getByRole("button", { name: "รายละเอียด" }).first().click();
    await w.getByText("แก้ไขทะเบียน", { exact: true }).click();
    const groupSelect = w.locator(".focus-controls select").filter({ has: w.locator('option:text-is("QA")') });
    await groupSelect.selectOption({ label: "QA" });
    await w.getByRole("button", { name: "ปิด ×" }).click();
    await w.getByRole("button", { name: "จอรวม" }).click();
    await w.getByLabel("กรองกลุ่ม").selectOption({ label: "QA" });
    await w.locator(".phone-card").first().waitFor();
    await w.locator(".screen-button").first().click();
    await w.locator(".focus-screen img").waitFor();
    await w.getByRole("button", { name: "กลับจอรวม" }).click();
    await w.getByRole("button", { name: "เลือกทั้งหมด" }).click();
    w.once("dialog", (d) => d.accept());
    await w.getByRole("button", { name: "Home", exact: true }).click();
    await w.getByRole("button", { name: "งานและผลลัพธ์" }).click();
    await w.locator(".job-targets .green").first().waitFor();
    await app.close();
    app = await launch(dir, { BOXFLEET_SIMULATOR: "4" });
    w = await app.firstWindow();
    await waitForDevices(w, 4);
    const s = await w.evaluate(() => window.boxFleet.snapshot());
    assert(s.devices.some((d) => d.groupId === s.groups[0].id));
    assert.equal(s.jobs[0].state, "completed");
    assert.equal(s.settings.thumbnailInterval, 7000);
    assert.equal(new (require("../backend/store.cjs").JsonStore)(oldStore.file).data.settings.thumbnailInterval, 7000);
    await w.evaluate(() => window.boxFleet.setSettings({ statusOnly: true }));
    await app.evaluate(({ app }) => {
      const { SimProvider } = process.mainModule.require(
        app.getAppPath() + "/backend/providers.cjs",
      );
      const capture = SimProvider.prototype.screenshot;
      SimProvider.prototype.screenshot = async function (serial) {
        if (serial === "SIM-001") await new Promise((r) => setTimeout(r, 900));
        return capture.call(this, serial);
      };
    });
    await w.locator(".screen-button").nth(0).click();
    await w.getByRole("button", { name: "กลับจอรวม" }).click();
    await w.locator(".screen-button").nth(1).click();
    await w.locator(".focus-screen img").waitFor();
    await new Promise((r) => setTimeout(r, 1050));
    const img = w.locator(".focus-screen img");
    const src = await img.getAttribute("src");
    assert.match(
      Buffer.from(src.split(",")[1], "base64").toString(),
      /SIM-002/,
    );
    assert.match(await w.locator(".focus-head small").innerText(), /SIM-002/);
    await img.click();
    await w.waitForFunction(async () => {
      const snap = await window.boxFleet.snapshot();
      return snap.audit.some(
        (e) =>
          e.type === "tap" &&
          e.deviceId === snap.devices.find((d) => d.serial === "SIM-002").id,
      );
    });
    const detachedPromise = app.waitForEvent("window");
    await w.getByRole("button", { name: "เปิดจอควบคุมสด ↗" }).click();
    const detached = await detachedPromise;
    assert.equal(await detached.title(), "BoxFleet · จอควบคุม");
    await detached.locator("#screen[src]").waitFor();
    await detached.getByRole("button", { name: "Home" }).click();
    await w.waitForFunction(async () => {
      const snap = await window.boxFleet.snapshot();
      return snap.audit.some((entry) => entry.type === "home" &&
        entry.deviceId === snap.devices.find((device) => device.serial === "SIM-002").id);
    });
    await detached.close();
    await w.getByText("ข้อความ ไฟล์ และ Macro", {exact:true}).click();
    await w.getByLabel("บันทึกคำสั่งลง Macro").check();
    await w
      .getByRole("dialog")
      .getByRole("button", { name: "Home", exact: true })
      .click();
    await w.getByRole("button", { name: "กลับจอรวม" }).click();
    await w.getByRole("button", { name: "เลือกทั้งหมด" }).click();
    await w.getByText("คำสั่งเพิ่มเติม", { exact: true }).click();
    await w
      .locator("summary")
      .filter({ hasText: "เครื่องที่เลือกและทะเบียน" })
      .click();
    await w.getByLabel("แท็กที่จะเพิ่ม").fill("QA");
    w.once("dialog", (d) => d.accept());
    await w.getByRole("button", { name: "แก้ข้อมูลที่เลือก" }).click();
    await w.waitForFunction(async () =>
      (await window.boxFleet.snapshot()).devices.every((d) =>
        d.tags?.includes("QA"),
      ),
    );
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [dir],
      });
    }, dir);
    w.once("dialog", (d) => d.accept());
    await w.getByRole("button", { name: "บันทึกภาพเป็นชุด" }).click();
    await w.waitForFunction(() =>
      document.querySelector(".notice")?.textContent.includes("สำเร็จ"),
    );
    assert.equal(
      (await fs.readdir(dir)).filter((f) => f.endsWith(".svg")).length,
      4,
    );
    await w.getByRole("button", { name: "อัตโนมัติ" }).click();
    await w.getByPlaceholder("เช่น เปิดหน้าหลักและส่งข้อความ").fill("QA-record");
    await w.getByRole("button", { name: "+ Back", exact: true }).click();
    await w.getByRole("button", { name: "ขึ้น", exact: true }).last().click();
    await w.getByRole("button", { name: "บันทึก Macro", exact: true }).click();
    await w.waitForFunction(
      async () => (await window.boxFleet.snapshot()).macros.length === 1,
    );
    const before = await w.evaluate(() => window.boxFleet.snapshot());
    assert.deepEqual(
      before.macros[0].steps.map((s) => s.type),
      ["back", "home"],
    );
    w.once("dialog", (d) => d.accept());
    await w.getByRole("button", { name: "ทดลองดูขั้นตอน" }).click();
    assert.equal(
      (await w.evaluate(() => window.boxFleet.snapshot())).audit.length,
      before.audit.length,
    );
    w.once("dialog", (d) => d.accept());
    await w.getByRole("button", { name: "รันกับ 4 เครื่อง" }).click();
    await w.waitForFunction(async () =>
      (await window.boxFleet.snapshot()).jobs.some(
        (j) =>
          j.action.type === "macro" &&
          j.state === "completed" &&
          j.targets.length === 4,
      ),
    );
    await w.getByPlaceholder("เช่น เปิดหน้าหลักและส่งข้อความ").fill("safe-script");
    await w.getByPlaceholder("ข้อความสำหรับขั้นตอน").fill("hello");
    await w.getByRole("button", { name: "+ ข้อความ" }).click();
    await w.getByRole("button", { name: "บันทึกเป็นสคริปต์จำกัด" }).click();
    await w.waitForFunction(async () => (await window.boxFleet.snapshot()).macros.some((m) => m.kind === "script"));
    await w.getByRole("button", { name: "จอรวม" }).click();
    await w.evaluate(async () => {
      const s = await window.boxFleet.snapshot();
      for (let i = 0; i < s.devices.length; i++)
        await window.boxFleet.setDevice({ id: s.devices[i].id, slot: i + 1 });
    });
    for (let i = 1; i <= 4; i++) {
      const folder = path.join(dir, String(i));
      await fs.mkdir(folder);
      await fs.writeFile(path.join(folder, `slot-${i}.jpg`), String(i));
      await fs.writeFile(path.join(folder, `extra-${i}.png`), `extra-${i}`);
    }
    await w.getByText("คำสั่งเพิ่มเติม", { exact: true }).click();
    w.once("dialog", (d) => d.accept());
    await w.getByRole("button", { name: "ส่งไฟล์ต่างกันตามหมายเลขช่อง" }).click();
    await w.waitForFunction(async () => (await window.boxFleet.snapshot()).jobs.some((j) =>
      j.action.type === "slot-files" && j.state === "completed" && j.targets.length === 4 &&
      j.targets.every((target) => target.steps.length === 2)));
    await w.locator(".card-name").first().click();
    await w.getByText("ข้อความ ไฟล์ และ Macro", { exact: true }).click();
    await w.getByRole("button", { name: "รายการแอป" }).click();
    await w.getByLabel("แอปที่ติดตั้ง").waitFor();
    await w.getByLabel("แอปที่ติดตั้ง").selectOption("com.example.simulated");
    const beforeClear = await w.evaluate(async () => (await window.boxFleet.snapshot()).audit.filter((e) => e.type === "app-clear").length);
    assert.equal(await w.getByRole("button", { name: "ล้างข้อมูลแอป" }).isDisabled(), true);
    assert.equal(await w.evaluate(async () => (await window.boxFleet.snapshot()).audit.filter((e) => e.type === "app-clear").length), beforeClear);
    await app.evaluate(({ app }) => {
      const { SimProvider } = process.mainModule.require(app.getAppPath() + "/backend/providers.cjs");
      const list = SimProvider.prototype.list;
      SimProvider.prototype.list = async function () {
        return (await list.call(this)).map((device) => ({ ...device,
          capabilities: [...device.capabilities, "app-clear"] }));
      };
    });
    await w.evaluate(() => window.boxFleet.refresh());
    await w.getByRole("button", { name: "ล้างข้อมูลแอป" }).waitFor({ state: "visible" });
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }); });
    await w.getByRole("button", { name: "ล้างข้อมูลแอป" }).click();
    assert.equal(await w.evaluate(async () => (await window.boxFleet.snapshot()).audit.filter((e) => e.type === "app-clear").length), beforeClear);
    return "ผ่าน UI simulator: โฮสต์/ตั้งค่าแบบจัดหมวด การเพิ่ม Agent จริงบน loopback การบันทึกและโหลดโปรไฟล์ ปุ่มที่ simulator ไม่รองรับปิดอยู่ หน้าต่างหลายขนาด ชื่อ BoxFleet และงานเดิม";
  } finally {
    await app?.close();
    await fs.rm(root, { recursive: true, force: true });
  }
}
(async () => {
  const results = [];
  if (process.env.BOX_QA_VIDEO_ONLY) {
    const r = await load(200, false, true);
    console.log(r.liveScreens);
    return;
  }
  const flowResult = await flow();
  if (process.env.BOX_QA_FLOW_ONLY) {
    console.log(flowResult);
    return;
  }
  for (const n of [10, 40, 100, 200])
    for (const faults of [false, true]) {
      results.push(await load(n, faults));
      console.log(n, faults, "ok");
    }
  for (const n of [10, 40, 100, 200])
    results.push(await load(n, false, false, true));
  results.push(await load(200, false, true));
  await fs.writeFile(
    process.env.BOX_QA_OUTPUT || `docs/evidence/phonefarm-simulator-${new Date().toISOString().slice(0, 10)}-${process.pid}.json`,
    JSON.stringify(
      {
        at: new Date(),
        packaged,
        flow: flowResult,
        checks: [
          "group persistence",
          "sidebar toggle alignment",
          "BoxFleet title and legacy navigation preference migration",
          "hosts and settings expanded/collapsed at 1280x800, 1920x1080 and narrow window",
          "host refresh, Agent form connection, simulator-only Wi-Fi disabled",
          "settings categories, saved values, profile reload and unsupported ADB key disabled",
          "late frame and gesture routing",
          "bulk metadata",
          "batch screenshot files",
          "macro recorder and reorder",
          "dry run without input",
          "macro replay",
          "detached window input binding",
          "multiple files per registered slot",
          "unsupported app action disabled and cancelled dialog sends nothing",
        ],
        host: {
          cpu: os.cpus()[0].model,
          ramGiB: Math.round(os.totalmem() / 2 ** 30),
          network: "loopback",
        },
        results,
      },
      null,
      2,
    ),
    { flag: "wx" },
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
