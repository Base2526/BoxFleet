/* global window */
const { _electron } = require("playwright-core");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { execFile, spawn } = require("node:child_process"),
  { promisify } = require("node:util"),
  { once } = require("node:events");
const exec = promisify(execFile);
const { XMLParser } = require("fast-xml-parser");
const assert = require("node:assert/strict");
const serial = process.env.BOX_QA_EMULATOR;
const binary = process.argv[2];
async function main() {
  if (!/^emulator-\d+$/.test(serial || ""))
    throw Error("กำหนด BOX_QA_EMULATOR เป็น emulator ชั่วคราวที่เตรียมไว้");
  const adb = (...args) =>
    exec("adb", ["-s", serial, ...args], {
      timeout: 18000,
      maxBuffer: 8000000,
    });
  assert.equal(
    (await adb("emu", "avd", "name")).stdout.split(/\r?\n/)[0],
    "BoxPhoneQA",
  );
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "box-physical-"));
  const agentToken = crypto.randomBytes(32).toString("hex");
  const agent = spawn(process.execPath, ["backend/agent-server.cjs"], {
    env: {
      ...process.env,
      BOX_PHONE_AGENT_PORT: "0",
      BOX_PHONE_AGENT_TOKEN: agentToken,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let app;
  try {
    const [line] = await once(agent.stdout, "data");
    const url = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    app = await _electron.launch({
      executablePath: binary,
      args: ["--user-data-dir=" + root],
      env: { ...process.env, BOX_PHONE_SIMULATOR: "" },
    });
    const w = await app.firstWindow();
    await w.waitForFunction(
      async () =>
        (await window.boxPhone.snapshot()).devices.some(
          (d) => d.platform === "iOS Simulator",
        ),
      undefined,
      { timeout: 40000 },
    );
    const snapshot = await w.evaluate(() => window.boxPhone.refresh());
    console.log(
      snapshot.devices.map((d) => [d.platform, d.model, d.state]),
      snapshot.tools.errors,
    );
    const hardware = snapshot.devices
      .filter((d) => d.platform === "iOS")
      .map((d) => ({
        platform: d.platform,
        model: d.model,
        version: d.systemVersion,
        state: d.state,
        capabilities: d.capabilities,
      }));
    const ios = snapshot.devices.find((d) => d.platform === "iOS Simulator");
    const shot = await w.evaluate(
      (id) => window.boxPhone.screenshot(id),
      ios.id,
    );
    assert.match(shot, /^data:image\/png/);
    await w.evaluate(
      (id) =>
        window.boxPhone.action({
          deviceId: id,
          action: { type: "launch", package: "com.apple.Preferences" },
        }),
      ios.id,
    );
    await w.evaluate((v) => window.boxPhone.addHost(v), {
      name: "QA-loopback",
      url,
      token: agentToken,
    });
    const phone = await w.evaluate(
      async (serial) =>
        (await window.boxPhone.snapshot()).devices.find(
          (d) => d.serial === serial && d.hostId !== "local",
        ),
      serial,
    );
    assert(phone);
    const assetName = "box-" + crypto.randomUUID() + ".txt",
      assetPath = path.join(root, assetName);
    const payload = Buffer.from("ไฟล์จาก Coordinator " + crypto.randomUUID());
    await fs.writeFile(assetPath, payload);
    await w.evaluate(
      ({ id, file }) =>
        window.boxPhone.action({
          deviceId: id,
          action: { type: "push", file },
        }),
      { id: phone.id, file: assetPath },
    );
    assert.equal(
      (await adb("exec-out", "cat", "/sdcard/Download/" + assetName)).stdout,
      payload.toString(),
    );
    await adb("shell", "rm", "/sdcard/Download/" + assetName);
    await w.evaluate((id) => window.boxPhone.helperInstall(id), phone.id);
    await adb("shell", "input", "keyevent", "KEYCODE_WAKEUP");
    await adb("shell", "wm", "dismiss-keyguard");
    const input = "ทดสอบ กำลังพิมพ์ 123 😊";
    await adb("shell", "am", "force-stop", "th.boxphone.fixture");
    await adb(
      "shell",
      "am",
      "start",
      "-W",
      "-n",
      "th.boxphone.fixture/th.boxphone.input.TestField",
    );
    await w.evaluate(
      ({ id, text }) =>
        window.boxPhone.action({
          deviceId: id,
          action: { type: "text", text, paste: true },
        }),
      { id: phone.id, text: input },
    );
    await adb("shell", "uiautomator", "dump", "/sdcard/box-check.xml");
    const xml = (await adb("shell", "cat", "/sdcard/box-check.xml")).stdout;
    const tree = new XMLParser({
      ignoreAttributes: false,
      processEntities: false,
    }).parse(xml);
    const fields = [];
    function scan(node) {
      if (!node || typeof node !== "object") return;
      if (node["@_class"] === "android.widget.EditText")
        fields.push(
          node["@_text"].replace(/&#(\d+);/g, (_, n) =>
            String.fromCodePoint(Number(n)),
          ),
        );
      Object.values(node).forEach(scan);
    }
    scan(tree);
    assert.deepEqual(fields, [input]);
    await adb("shell", "am", "force-stop", "th.boxphone.fixture");
    await adb(
      "shell",
      "am",
      "start",
      "-W",
      "-n",
      "th.boxphone.fixture/th.boxphone.input.TestField",
      "--ez",
      "restricted",
      "true",
    );
    await assert.rejects(
      w.evaluate(
        ({ id, text }) =>
          window.boxPhone.action({
            deviceId: id,
            action: { type: "text", text, paste: true },
          }),
        { id: phone.id, text: input },
      ),
      /ช่องที่อนุญาต/,
    );
    const session = await w.evaluate(
      (id) =>
        window.boxPhone.media({
          op: "open",
          deviceId: id,
          profile: { width: 360, mbps: 2, fps: 5 },
        }),
      phone.id,
    );
    let seq = 0,
      count = 0,
      drops = 0;
    let lastPollWithFrame = 0,
      longestGapMs = 0;
    const start = Date.now();
    try {
      while (Date.now() - start < Number(process.env.BOX_QA_LIVE_MS || 60000)) {
        await w.evaluate(
          ({ id, type }) =>
            window.boxPhone.action({ deviceId: id, action: { type } }),
          { id: phone.id, type: count % 2 ? "recent" : "home" },
        );
        await new Promise((r) => setTimeout(r, 1200));
        const frame = await w.evaluate((v) => window.boxPhone.media(v), {
          op: "read",
          handle: session.handle,
          after: seq,
        });
        if (frame.image) {
          assert.match(frame.image, /^data:image\/jpeg;base64,/);
          seq = frame.sequence;
          if (lastPollWithFrame)
            longestGapMs = Math.max(
              longestGapMs,
              Date.now() - lastPollWithFrame,
            );
          lastPollWithFrame = Date.now();
        } else if (count > 2) drops++;
        count++;
      }
      assert(seq > 1);
    } finally {
      await w.evaluate(
        (handle) => window.boxPhone.media({ op: "stop", handle }),
        session.handle,
      );
    }
    const elapsed = (Date.now() - start) / 1000;
    const local = snapshot.devices.find(
      (d) => d.serial === serial && d.hostId === "local",
    );
    const localStream = await w.evaluate(
      (deviceId) =>
        window.boxPhone.media({
          op: "open",
          deviceId,
          profile: { width: 360, mbps: 2, fps: 5 },
        }),
      local.id,
    );
    let localImage;
    try {
      for (let i = 0; i < 32 && !localImage; i++) {
        await adb("shell", "input", "keyevent", i % 2 ? "3" : "187");
        await new Promise((r) => setTimeout(r, 700));
        const frame = await w.evaluate(
          (handle) => window.boxPhone.media({ op: "read", handle, after: 0 }),
          localStream.handle,
        );
        localImage = frame.image;
      }
      assert.match(localImage || "", /^data:image\/jpeg;base64,/);
    } finally {
      await w.evaluate(
        (handle) => window.boxPhone.media({ op: "stop", handle }),
        localStream.handle,
      );
    }

    const video = path.join(root, "qa.webm");
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, video);
    await w.getByLabel("ค้นหาเครื่อง").fill("QA-loopback " + serial);
    await w.locator(".screen-button").first().click();
    await w.getByRole("button", { name: "จอสดในแอป", exact: true }).click();
    let eventIndex = 0;
    const animate = setInterval(
      () =>
        adb("shell", "input", "keyevent", ++eventIndex % 2 ? "3" : "187").catch(
          () => {},
        ),
      700,
    );
    let probe;
    try {
      await w
        .locator('.focus-screen img[alt="จอสด"]')
        .waitFor({ timeout: 35000 });
      await w.getByRole("button", { name: "อัดจอสด WebM" }).click();
      await new Promise((r) => setTimeout(r, 3200));
      await w.getByRole("button", { name: "หยุดบันทึก WebM" }).click();
      await w.getByText("บันทึกวิดีโอแล้ว", { exact: true }).waitFor();
      probe = JSON.parse(
        (
          await exec("ffprobe", [
            "-v",
            "quiet",
            "-of",
            "json",
            "-show_streams",
            video,
          ])
        ).stdout,
      ).streams[0];
      assert.equal(probe.codec_name, "vp8");
      assert(probe.width > 0);
    } catch (error) {
      console.error(await w.locator(".focus-screen").innerText());
      throw error;
    } finally {
      clearInterval(animate);
    }
    const results = {
      at: new Date(),
      hardware,
      host: os.cpus()[0].model,
      iOSSimulator: {
        version: ios.systemVersion,
        screenshot: true,
        launchSettings: true,
      },
      androidEmulator: {
        api: (
          await adb("shell", "getprop", "ro.build.version.sdk")
        ).stdout.trim(),
        unicodeReadback: input,
        restrictedFieldRejected: true,
        via: "Agent loopback separate process",
      },
      mixedRegistry: snapshot.devices.length,
      commandReady: snapshot.devices.filter((d) =>
        d.capabilities?.includes("launch"),
      ).length,
      simultaneousLiveScreens: 1,
      liveSource: "Android Emulator via remote Agent",
      streamProfile: { width: 360, fps: 5, mbps: 2 },
      longestObservedFrameGapMs: longestGapMs,
      secondsAtLastFreshFrame: (lastPollWithFrame - start) / 1000,
      os: os.version(),
      hostRamGiB: Math.round(os.totalmem() / 2 ** 30),
      cpuCores: os.cpus().length,
      ffmpeg: (await exec("ffmpeg", ["-version"])).stdout.split("\n")[0],
      network: "loopback",
      usbHubPowerWatts: null,
      jpegFrames: seq,
      seconds: elapsed,
      webm: {
        codec: probe.codec_name,
        width: probe.width,
        height: probe.height,
        bytes: (await fs.stat(video)).size,
      },
      remoteFileReadback: true,
      remoteHelperInstall: true,
      polls: count,
      pollsWithNoNewFrameAfterWarmup: drops,
      localAndroidLiveVerified: true,
      physicalAndroidCount: 0,
      physicalLiveScreens: 0,
    };
    await fs.writeFile(
      "docs/device-results.json",
      JSON.stringify(results, null, 2),
    );
    console.log(JSON.stringify(results));
  } finally {
    await app?.close();
    agent.kill();
    await fs.rm(root, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
