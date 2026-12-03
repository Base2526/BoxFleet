const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto");
const { execFileSync } = require("node:child_process"),
  { Coordinator, DeviceAgent } = require("../backend/core.cjs"),
  { JsonStore } = require("../backend/store.cjs"),
  { SimProvider } = require("../backend/providers.cjs");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function main() {
  const qa = JSON.parse(await fs.readFile(process.env.BOX_STF_QA_FILE)),
    serial = "emulator-5584",
    adb = (...args) => execFileSync("adb", ["-s", serial, ...args]);
  assert.equal(
    adb("emu", "avd", "name").toString().split(/\r?\n/)[0],
    "BoxStfQA",
  );
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "box-still-")),
    c = new Coordinator({
      store: new JsonStore(path.join(dir, "state")),
      agent: new DeviceAgent({ provider: new SimProvider(0) }),
    });
  let d, session;
  try {
    const h = await c.addHost({
      kind: "stf",
      name: "QA",
      url: "http://127.0.0.1:17101",
      token: qa.token,
    });
    const stf = c.stf.get(h.id);
    await stf.login(qa.cookies.map((x) => x.name + "=" + x.value).join("; "));
    d = c.devices().find((d) => d.serial.endsWith(":5585"));
    await c.reserve(d.id, 1);
    await c.action(d.id, {
      type: "install",
      file: path.resolve("android-helper/build/field-test.apk"),
    });
    adb("shell", "input", "keyevent", "KEYCODE_WAKEUP");
    adb("shell", "wm", "dismiss-keyguard");
    adb("shell", "cmd", "statusbar", "collapse");
    adb(
      "shell",
      "am",
      "start",
      "-S",
      "-W",
      "-n",
      "th.boxphone.fixture/th.boxphone.input.TestField",
      "--es",
      "gestureOrientation",
      "portrait",
    );
    await wait(2800);
    const capture = () =>
      crypto.hash("sha256", adb("exec-out", "screencap", "-p"));
    const first = capture();
    session = await c.media({
      op: "open",
      deviceId: d.id,
      profile: { width: 360 },
    });
    const start = Date.now();
    let sequence = 0,
      updates = 0,
      lastTime = 0,
      firstTime = 0;
    while (Date.now() - start < 6200) {
      const frame = await c.media({
        op: "read",
        handle: session.handle,
        after: sequence,
      });
      if (frame.image) {
        updates++;
        sequence = frame.sequence;
        lastTime = frame.time;
        firstTime ||= frame.time;
      }
      await wait(240);
    }
    assert(updates > 0);
    const last = capture();
    assert.equal(last, first, "Android screen changed during the idle sample");
    console.log(
      JSON.stringify(
        {
          at: new Date(),
          provider: "STF 3.10.0 on Android Emulator",
          registry: c.devices().length,
          commandReady: c
            .devices()
            .filter((d) => d.capabilities?.includes("home")).length,
          liveScreensAtEnd: Date.now() - lastTime <= 4000 ? 1 : 0,
          elapsedMs: Date.now() - start,
          observedSequenceChanges: updates,
          lastSequence: sequence,
          firstFrameTime: firstTime,
          lastFrameTime: lastTime,
          screenPixelsUnchanged: true,
          endpointPngSha256: last,
        },
        null,
        2,
      ),
    );
  } finally {
    if (session)
      await c.media({ op: "stop", handle: session.handle }).catch(() => {});
    if (d) await c.reserve(d.id, 0).catch(() => {});
    c.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
