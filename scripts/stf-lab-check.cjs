// The two dedicated Android emulators, disposable STF accounts and Linux providers belong to this test only.
const assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const { execFileSync } = require("node:child_process"),
  { createHash } = require("node:crypto");
const { Coordinator, DeviceAgent } = require("../backend/core.cjs"),
  { SimProvider } = require("../backend/providers.cjs"),
  { JsonStore } = require("../backend/store.cjs");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function main() {
  const lab = process.env.BOX_STF_LAB,
    base = "http://127.0.0.1:17101",
    qa = JSON.parse(await fs.readFile(path.join(lab, "boxqa.json"))),
    other = JSON.parse(await fs.readFile(path.join(lab, "boxother.json")));
  const adb = (serial, ...args) =>
    execFileSync("adb", ["-s", serial, ...args], {
      timeout: 18000,
      encoding: "utf8",
    });
  for (const [s, n] of [
    ["emulator-5584", "BoxStfQA"],
    ["emulator-5586", "BoxStfQB"],
  ])
    assert.equal(adb(s, "emu", "avd", "name").split(/\r?\n/)[0], n);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "box-lab-")),
    c = new Coordinator({
      store: new JsonStore(path.join(root, "data.json")),
      agent: new DeviceAgent({ provider: new SimProvider(0) }),
    });
  const report = {
    at: new Date(),
    registry: 0,
    commandReady: 0,
    liveScreens: 0,
    checks: [],
    errors: [],
  };
  const check = async (name, fn) => {
    try {
      const result = await fn();
      report.checks.push({ name, result: result ?? true });
      console.log(name, "OK");
    } catch (e) {
      report.errors.push({ name, error: e.message });
      console.error(name, e.message);
    }
  };
  let stf, first, second;
  try {
    const host = await c.addHost({
      kind: "stf",
      name: "STF QA",
      url: base,
      token: qa.token,
    });
    stf = c.stf.get(host.id);
    await stf.login(qa.cookies.map((c) => c.name + "=" + c.value).join("; "));
    const ds = c.devices().filter((d) => d.source === "DeviceFarmer STF");
    first = ds.find((d) => d.serial.endsWith(":5585"));
    second = ds.find((d) => d.serial.endsWith(":5587"));
    assert(first && second && first.providerName !== second.providerName);
    const api = async (user, route, method = "GET", body) => {
      const r = await fetch(base + "/api/v1" + route, {
        method,
        headers: {
          authorization: "Bearer " + user.token,
          "content-type": "application/json",
        },
        body: body && JSON.stringify(body),
      });
      return { status: r.status, ...(await r.json()) };
    };
    const direct = "/user/devices/" + encodeURIComponent(second.serial);
    await check("external user owns B", async () => {
      const res = await api(other, "/user/devices", "POST", {
        serial: second.serial,
        usage: "manual",
        timeout: 60000,
      });
      assert.equal(res.status, 200);
      try {
        await assert.rejects(c.reserve(second.id, 5));
      } finally {
        await api(
          other,
          direct +
            "?" +
            new URLSearchParams({
              reservationId: res.owner.reservationId,
              deviceChannel: res.deviceChannel,
            }),
          "DELETE",
        );
      }
    });
    await c.reserve(first.id, 5);
    await c.reserve(second.id, 5);
    report.registry = ds.length;
    report.commandReady = c
      .devices()
      .filter((d) => d.capabilities?.includes("home")).length;
    await check("two Box operators and a viewer", async () => {
      for (const [id, role] of [
        ["b", "operator"],
        ["v", "viewer"],
      ])
        await c.access.context.run(
          { id, role, expires: Date.now() + 10000 },
          () => assert.rejects(c.action(first.id, { type: "home" })),
        );
    });
    await check("two live providers", async () => {
      const start = Date.now(),
        sessions = await Promise.all(
          [first, second].map((d) =>
            c.media({ op: "open", deviceId: d.id, profile: { width: 360 } }),
          ),
        );
      const seq = [0, 0],
        times = [0, 0],
        firstTimes = [0, 0];
      const duration = Math.max(
        20000,
        Number(process.env.BOX_STF_SOAK_MS || 20000),
      );
      let nextChange = 0,
        toggles = 0,
        paused = false,
        resumed = false,
        observedGap = false,
        recovered = false;
      const secondScreen = stf.streams.get(
        c.mediaRoutes.get(sessions[1].handle).id,
      );
      const mid = Math.floor(duration / 2);
      let lastFrame = 0,
        firstFrameMs;
      try {
        while (Date.now() - start < duration) {
          const elapsed = Date.now() - start;
          if (elapsed >= mid && !paused) {
            secondScreen.socket.send("off");
            paused = true;
          }
          if (elapsed >= mid + 6500 && !resumed) {
            secondScreen.socket.send("on");
            resumed = true;
          }
          if (elapsed >= nextChange) {
            toggles++;
            await Promise.all(
              [first, second].map((d) =>
                c.action(
                  d.id,
                  toggles % 2
                    ? { type: "home" }
                    : { type: "launch", package: "com.android.settings" },
                ),
              ),
            );
            nextChange = elapsed + 1800;
          }
          const frames = await Promise.all(
            sessions.map((s, i) =>
              c.media({ op: "read", handle: s.handle, after: seq[i] }),
            ),
          );
          frames.forEach((f, i) => {
            if (f.image) {
              seq[i] = f.sequence;
              times[i] = f.time;
              firstTimes[i] ||= Date.now() - start;
              lastFrame = Math.max(lastFrame, f.time);
            }
          });
          const active = times.map((at) => at > 0 && Date.now() - at <= 4000);
          if (paused && !resumed && active[0] && !active[1]) observedGap = true;
          if (resumed && active.every(Boolean)) recovered = true;
          if (active.every(Boolean)) {
            report.liveScreens = 2;
            firstFrameMs ??= Date.now() - start;
          }
          await wait(200);
        }
        assert.equal(report.liveScreens, 2);
        assert(
          observedGap && recovered,
          "paused screen must leave and rejoin the fresh-frame count",
        );
        return {
          elapsedMs: Date.now() - start,
          firstFrameMs,
          lastFrame,
          firstFrameMsByDevice: firstTimes,
          lastFrameByDevice: times,
          observedGap,
          recovered,
          receivedSequences: seq,
          width: 360,
        };
      } finally {
        for (const s of sessions)
          await c.media({ op: "stop", handle: s.handle });
        assert.equal(stf.streams.size, 0);
      }
    });
    report.closedStreamHandles = stf.streams.size;
    await check("APK reaches the selected device", async () => {
      const installed = [];
      for (const [file, pkg] of [
        ["android-helper/prebuilt/box-input.apk", "th.boxphone.input"],
        ["android-helper/build/field-test.apk", "th.boxphone.fixture"],
      ]) {
        // These packages belong to the disposable BoxStfQA emulator checked above.
        if (
          adb("emulator-5584", "shell", "pm", "list", "packages", pkg)
            .trim()
            .split(/\r?\n/)
            .includes("package:" + pkg)
        )
          assert.match(adb("emulator-5584", "uninstall", pkg), /Success/);
        const res = await c.action(first.id, {
          type: "install",
          file: path.resolve(file),
        });
        const bytes = await fs.readFile(file);
        const hash = createHash("sha256").update(bytes).digest("hex");
        assert(res.includes(hash));
        const devicePath = adb("emulator-5584", "shell", "pm", "path", pkg)
          .trim()
          .split("\n")[0]
          .slice(8);
        assert.match(devicePath, /^\/data\/app\//);
        assert(
          adb("emulator-5584", "shell", "sha256sum", devicePath).startsWith(
            hash,
          ),
        );
        installed.push({
          file: path.basename(file),
          bytes: bytes.length,
          sha256: hash,
          provider: first.providerName,
          verifiedOnDevice: true,
        });
      }
      return installed;
    });
    function prepareFixtureScreen() {
      const serial = "emulator-5584";
      adb(serial, "shell", "input", "keyevent", "KEYCODE_WAKEUP");
      adb(serial, "shell", "wm", "dismiss-keyguard");
      adb(serial, "shell", "cmd", "statusbar", "collapse");
    }
    await check("Thai and emoji arrive in the field", async () => {
      prepareFixtureScreen();
      adb("emulator-5584", "shell", "am", "force-stop", "th.boxphone.fixture");
      adb(
        "emulator-5584",
        "shell",
        "am",
        "start",
        "-W",
        "-n",
        "th.boxphone.fixture/th.boxphone.input.TestField",
      );
      await wait(500);
      const sample = "ทดสอบ กำลังพิมพ์ 123 😊";
      await c.action(first.id, { type: "text", text: sample });
      adb(
        "emulator-5584",
        "shell",
        "uiautomator",
        "dump",
        "/data/local/tmp/box-qa-field.xml",
      );
      const xml = adb(
        "emulator-5584",
        "exec-out",
        "cat",
        "/data/local/tmp/box-qa-field.xml",
      );
      assert(
        xml
          .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, v) =>
            String.fromCodePoint(
              v[0] === "x" ? parseInt(v.slice(1), 16) : Number(v),
            ),
          )
          .includes(sample),
      );
      adb("emulator-5584", "shell", "am", "force-stop", "th.boxphone.fixture");
      adb(
        "emulator-5584",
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
      await assert.rejects(c.action(first.id, { type: "text", text: sample }));
      return "field text matched, password field refused";
    });
    await check("file verified on Android", async () => {
      const name = "box-stf-" + Date.now() + ".bin",
        bytes = Buffer.from([0, 1, 2, 245, 255]),
        file = path.join(root, name);
      await fs.writeFile(file, bytes);
      const res = await c.action(first.id, { type: "push", file });
      const hash = createHash("sha256").update(bytes).digest("hex");
      assert(res.includes(hash));
      assert(
        adb(
          "emulator-5584",
          "shell",
          "sha256sum",
          "/sdcard/Download/" + name,
        ).startsWith(hash),
      );
      adb("emulator-5584", "shell", "rm", "/sdcard/Download/" + name);
      return hash;
    });
    await check("gestures in portrait and landscape", async () => {
      const measured = [];
      const field = "th.boxphone.fixture/th.boxphone.input.TestField";
      const serial = "emulator-5584";
      const xml = () => {
        adb(
          serial,
          "shell",
          "uiautomator",
          "dump",
          "/data/local/tmp/box-field.xml",
        );
        return adb(serial, "exec-out", "cat", "/data/local/tmp/box-field.xml");
      };
      for (const orientation of ["portrait", "landscape"]) {
        prepareFixtureScreen();
        adb(
          serial,
          "shell",
          "am",
          "start",
          "-S",
          "-W",
          "-n",
          field,
          "--es",
          "gestureOrientation",
          orientation,
        );
        await wait(1200);
        const tree = xml(),
          bounds = tree.match(
            /<node[^>]*text="READY"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/,
          );
        assert(bounds, "gesture target missing");
        const width = Number(bounds[3]),
          height = Number(bounds[4]);
        assert.equal(width > height, orientation === "landscape");
        for (const [type, x, y, x2, y2] of [
          ["tap", 0.1, 0.1],
          ["tap", 0.9, 0.1],
          ["tap", 0.9, 0.9],
          ["tap", 0.1, 0.9],
          ["long-press", 0.5, 0.5],
          ["swipe", 0.5, 0.75, 0.5, 0.25],
        ]) {
          await c.action(first.id, {
            type,
            normalized: true,
            x,
            y,
            x2,
            y2,
            frameAspect: width / height,
          });
          const m = xml().match(
            /text="(tap|long-press|swipe) (\d+) (\d+) (\d+) (\d+)"/,
          );
          assert(m);
          assert.equal(m[1], type);
          for (const [v, observed] of [
            [x * (width - 1), m[2]],
            [y * (height - 1), m[3]],
            [(x2 ?? x) * (width - 1), m[4]],
            [(y2 ?? y) * (height - 1), m[5]],
          ])
            assert(
              Math.abs(v - Number(observed)) <= 4,
              orientation + " target coordinate",
            );
          measured.push({
            orientation,
            type,
            coordinates: m.slice(2).map(Number),
          });
        }
      }
      adb(serial, "shell", "am", "force-stop", "th.boxphone.fixture");
      return measured;
    });
    await check(
      "failed step captures a decodable JPEG on the original STF grant",
      async () => {
        c.setSettings({ captureFailures: true, downloadDir: root });
        try {
          const result = await c.batch({
            deviceIds: [first.id],
            action: { type: "launch", package: "bad package" },
          });
          let job;
          const deadline = Date.now() + 20000;
          do {
            job = c.store.data.jobs.find((j) => j.id === result.id);
            if (job.state !== "running") break;
            await wait(80);
          } while (Date.now() < deadline);
          const target = job.targets[0];
          assert.equal(target.state, "failed");
          assert(!target.sentAt);
          assert.equal(target.evidenceInfo?.deviceId, first.id);
          assert.equal(path.extname(target.evidence), ".jpeg");
          const bytes = await fs.readFile(target.evidence);
          assert.equal(
            createHash("sha256").update(bytes).digest("hex"),
            target.evidenceInfo.sha256,
          );
          const { width, height } = require("jpeg-js").decode(bytes);
          assert(width && height);
          if (process.env.BOX_STF_EVIDENCE)
            await fs.writeFile(
              path.join(process.env.BOX_STF_EVIDENCE, "failed-step.jpeg"),
              bytes,
            );
          return { ...target.evidenceInfo, width, height, bytes: bytes.length };
        } finally {
          c.setSettings({ captureFailures: false });
        }
      },
    );
    await check("gestures and app launch", async () => {
      for (const a of [
        { type: "launch", package: "com.android.settings" },
        { type: "tap", normalized: true, x: 0.5, y: 0.5 },
        { type: "long-press", normalized: true, x: 0.4, y: 0.4 },
        { type: "swipe", normalized: true, x: 0.5, y: 0.8, x2: 0.5, y2: 0.3 },
        { type: "home" },
      ])
        await c.action(second.id, a);
      assert.match(
        adb("emulator-5586", "shell", "dumpsys", "activity", "activities")
          .split("\n")
          .find((x) => x.includes("topResumedActivity")) || "",
        /launcher/i,
      );
    });
    await check("external release stops input and B continues", async () => {
      const u = (
        await api(qa, "/user/devices/" + encodeURIComponent(first.serial))
      ).device;
      const r = await api(
        qa,
        "/user/devices/" +
          encodeURIComponent(first.serial) +
          "?" +
          new URLSearchParams({
            reservationId: u.owner.reservationId,
            deviceChannel: u.channel,
          }),
        "DELETE",
      );
      assert.equal(r.status, 200);
      await assert.rejects(c.action(first.id, { type: "home" }));
      await c.action(second.id, { type: "home" });
      await c.pollHosts();
    });
    await check("real command with a dropped acknowledgement", async () => {
      adb(
        "emulator-5586",
        "shell",
        "am",
        "start",
        "-W",
        "-a",
        "android.settings.SETTINGS",
      );
      const socket = stf.socket;
      let dropped = false;
      // Drop the actual transport before transaction() receives the first completion.
      socket.prependAny((event) => {
        if (event !== "tx.done" || dropped) return;
        dropped = true;
        socket.io.engine.close();
        socket.disconnect();
      });
      await assert.rejects(c.action(second.id, { type: "home" }), {
        unknown: true,
      });
      assert(dropped);
      assert.match(
        adb("emulator-5586", "shell", "dumpsys", "activity", "activities")
          .split("\n")
          .find((s) => s.includes("topResumedActivity")) || "",
        /launcher/i,
      );
      assert.equal(c.snapshot().audit[0].state, "unknown");
      return { homeVerifiedOnAndroid: true, displayedOutcome: "unknown" };
    });
  } finally {
    if (stf)
      for (const d of [first, second].filter(Boolean))
        if (stf.grants.has(d.id)) await c.reserve(d.id, 0).catch(() => {});
    c.close();
    await fs.rm(root, { recursive: true, force: true });
    if (process.env.BOX_STF_EVIDENCE)
      await fs.writeFile(
        path.join(process.env.BOX_STF_EVIDENCE, "stf-lab.json"),
        JSON.stringify(report, null, 2),
      );
  }
  assert.equal(report.errors.length, 0);
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
