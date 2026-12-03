const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const { adbPath, SimProvider } = require("./providers.cjs");
class MediaSessions {
  constructor(agent) {
    this.agent = agent;
    this.sessions = new Map();
  }
  open(serial, profile = {}, connection, transport) {
    const device = this.agent.devices.find(
      (d) => d.serial === serial && d.state === "device",
    );
    if (
      !device ||
      device.platform?.startsWith("iOS") ||
      !/^\d+$/.test(device.transportId)
    )
      throw Error("จอสดใช้ได้กับ Android ที่พร้อมผ่าน ADB");
    if (
      connection &&
      (device.connectionId !== connection || device.transportId !== transport)
    )
      throw Error("การเชื่อมต่อเปลี่ยน กรุณาเปิดจออีกครั้ง");
    if (this.sessions.size >= 4) throw Error("จอสดของโฮสต์นี้เต็ม (4 จอ)");
    const fps = [5, 10, 20].includes(profile.fps) ? profile.fps : 10;
    const rate = [1, 2, 4, 8].includes(profile.mbps) ? profile.mbps : 2;
    const size = [360, 540, 720].includes(profile.width) ? profile.width : 540;
    const id = randomUUID();
    const s = {
      id,
      serial,
      transport: device.transportId,
      connection: device.connectionId,
      profile: { fps, rate, size },
      sequence: 0,
      time: null,
      frame: null,
      retries: 0,
    };
    this.sessions.set(id, s);
    try {
      if (this.agent.provider instanceof SimProvider) this.startSimulator(s);
      else this.start(s);
      this.touch(s);
    } catch (error) {
      this.stop(id);
      throw error;
    }
    return { id, serial };
  }
  startSimulator(s) {
    const render = async () => {
      if (!this.sessions.has(s.id)) return;
      try {
        const device = this.agent.devices.find(
          (d) =>
            d.serial === s.serial &&
            d.connectionId === s.connection &&
            d.state === "device",
        );
        if (!device) throw Error("เครื่องจำลองออฟไลน์");
        s.simImage = await this.agent.provider.screenshot(
          s.serial,
          s.sequence + 1,
        );
        if (!this.sessions.has(s.id)) return;
        s.sequence++;
        s.time = Date.now();
        s.restart = setTimeout(render, 1000 / s.profile.fps);
        s.restart.unref();
      } catch (error) {
        s.error = error.message;
      }
    };
    render();
  }
  start(s) {
    const { fps, rate, size } = s.profile;
    const device = this.agent.devices.find(
      (d) =>
        d.serial === s.serial &&
        d.transportId === s.transport &&
        d.connectionId === s.connection &&
        d.state === "device",
    );
    if (!device) {
      s.error = "การเชื่อมต่อเปลี่ยน กรุณาเปิดจออีกครั้ง";
      return;
    }
    const adb = spawn(
      adbPath(),
      [
        "-t",
        device.transportId,
        "exec-out",
        "screenrecord",
        "--bit-rate",
        String(rate * 1000000),
        "--output-format=h264",
        "-",
      ],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    const ff =
      process.env.FFMPEG_PATH ||
      ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].find((p) =>
        fs.existsSync(p),
      ) ||
      "ffmpeg";
    const decode = spawn(
      ff,
      [
        "-loglevel",
        "error",
        "-probesize",
        "32",
        "-analyzeduration",
        "0",
        "-f",
        "h264",
        "-i",
        "pipe:0",
        "-vf",
        "fps=" + fps + ",scale=" + size + ":-2",
        "-c:v",
        "mjpeg",
        "-f",
        "image2pipe",
        "pipe:1",
      ],
      { stdio: ["pipe", "pipe", "ignore"] },
    );
    Object.assign(s, { adb, decode });
    let ended = false;
    const previous = s.sequence;
    const finish = () => {
      if (ended) return;
      ended = true;
      adb.kill();
      decode.kill();
      if (!this.sessions.has(s.id)) return;
      if (s.sequence > previous) s.retries = 0;
      if (++s.retries > 3) {
        s.error = "สตรีมหยุดแล้ว ตรวจ FFmpeg และโฮสต์ก่อนเปิดใหม่";
        return;
      }
      s.restart = setTimeout(() => this.start(s), 250 * 2 ** s.retries);
      s.restart.unref();
    };
    for (const proc of [adb, decode]) {
      proc.once("error", finish);
      proc.once("exit", finish);
    }
    decode.stdin.on("error", () => {});
    adb.stdout.pipe(decode.stdin);
    let buffer = Buffer.alloc(0);
    decode.stdout.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      let end;
      while ((end = buffer.indexOf(Buffer.from([255, 217]))) >= 0) {
        const jpeg = buffer.subarray(0, end + 2);
        buffer = buffer.subarray(end + 2);
        if (jpeg[0] === 255 && jpeg[1] === 216) {
          s.frame = jpeg.toString("base64");
          s.sequence++;
          s.time = Date.now();
        }
      }
      if (buffer.length > 8 * 1024 * 1024) finish();
    });
  }
  touch(s) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => this.stop(s.id), 20000);
    s.timer.unref();
  }
  read(id, after) {
    const s = this.sessions.get(id);
    if (!s || s.error) throw Error(s?.error || "จอสดหมดเวลา");
    if (
      !this.agent.devices.some(
        (d) =>
          d.serial === s.serial &&
          d.connectionId === s.connection &&
          d.transportId === s.transport &&
          d.state === "device",
      )
    ) {
      this.stop(id);
      throw Error("การเชื่อมต่อของภาพเปลี่ยน");
    }
    this.touch(s);
    return {
      time: s.time,
      sequence: s.sequence,
      image:
        (s.simImage || s.frame) && s.sequence !== after
          ? s.simImage || "data:image/jpeg;base64," + s.frame
          : null,
    };
  }
  stop(id) {
    const s = this.sessions.get(id);
    if (!s) return;
    this.sessions.delete(id);
    clearTimeout(s.timer);
    clearTimeout(s.restart);
    s.adb?.kill();
    s.decode?.kill();
  }
  close() {
    for (const id of this.sessions.keys()) this.stop(id);
  }
}
module.exports = { MediaSessions };
