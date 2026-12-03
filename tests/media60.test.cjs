const test = require("node:test");
const assert = require("node:assert/strict");
const { DeviceAgent } = require("../backend/core.cjs");
const { SimProvider } = require("../backend/providers.cjs");
const { videoFilter } = require("../backend/media.cjs");

test("60 fps stays unavailable until a live connection has measured proof", async () => {
  assert.equal(videoFilter(60, 360), "scale=360:-2");
  assert.equal(videoFilter(20, 360), "fps=20,scale=360:-2");
  const agent = new DeviceAgent({ provider: new SimProvider(1) });
  try {
    await agent.refresh();
    const device = agent.devices[0];
    assert.equal(agent.media.supports60(device), false);
    assert.throws(() => agent.media.open(device.serial, { fps: 60 }, device.connectionId, device.transportId), /ยังไม่พิสูจน์/);
    await assert.rejects(agent.media.probe60(device.serial, device.connectionId, device.transportId), /Android จริง/);
    agent.media.proven60.set(device.serial, { connection: device.connectionId, transport: device.transportId, until: Date.now() + 1000 });
    assert.equal(agent.media.supports60(device), true);
    assert.equal(agent.media.supports60({ ...device, connectionId: "changed" }), false);
    assert.equal(agent.media.supports60({ ...device, transportId: "changed" }), false);
  } finally { agent.close(); }
});

test("screenrecord display diagnostic on stdout survives chunk boundaries and a zero exit", {
  skip: process.platform === "win32",
}, async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { MediaSessions } = require("../backend/media.cjs");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "boxfleet-media-test-"));
  const adb = path.join(tmp, "adb");
  fs.writeFileSync(adb, "#!/bin/sh\nprintf 'ERROR: INVALID_'\nsleep 0.1\nprintf 'LAYER_STACK, please check your display state.\\n'\n", {mode:0o700});
  const decoder = path.join(tmp, "decoder");
  fs.writeFileSync(decoder, "#!/bin/sh\ncat >/dev/null\n", {mode:0o700});
  const oldAdb = process.env.ADB_PATH, oldFF = process.env.FFMPEG_PATH;
  process.env.ADB_PATH = adb;
  process.env.FFMPEG_PATH = decoder;
  const device = {serial:"test", connectionId:"one", transportId:"1", state:"device"};
  const media = new MediaSessions({devices:[device]});
  try {
    const { id } = media.open("test", {}, "one", "1");
    await assert.rejects(async () => {
      const deadline = Date.now() + 2500;
      while (Date.now() < deadline) {
        media.read(id, 0);
        await new Promise(resolve => setTimeout(resolve, 35));
      }
    }, /ให้ปลุกจอ/);
  } finally {
    media.close();
    if (oldAdb === undefined) delete process.env.ADB_PATH; else process.env.ADB_PATH = oldAdb;
    if (oldFF === undefined) delete process.env.FFMPEG_PATH; else process.env.FFMPEG_PATH = oldFF;
    fs.rmSync(tmp, {recursive:true, force:true});
  }
});
