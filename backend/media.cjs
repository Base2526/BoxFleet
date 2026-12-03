const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const { adbPath, SimProvider } = require("./providers.cjs");
function videoFilter(fps, size, probe = false) {
  return (probe || fps === 60 ? "" : `fps=${fps},`) + `scale=${size}:-2`;
}
class MediaSessions {
  constructor(agent) {
    this.agent = agent;
    this.sessions = new Map();
    this.proven60 = new Map();
  }
  supports60(device) {
    const proof = this.proven60.get(device.serial);
    return !!proof && proof.connection === device.connectionId &&
      proof.transport === device.transportId && proof.until > Date.now();
  }
  async probe60(serial, connection, transport) {
    if (this.agent.provider instanceof SimProvider) throw Error("60 fps ต้องพิสูจน์บน Android จริง");
    const device = this.agent.devices.find((item) => item.serial === serial);
    if (!device || device.state !== "device" || device.connectionId !== connection ||
        device.transportId !== transport) throw Error("การเชื่อมต่อเปลี่ยนก่อนตรวจ 60 fps");
    const session = this.open(serial, { fps: 60, width: 360, mbps: 2, probe: true }, connection, transport, true);
    try {
      const start = Date.now();
      let stream = this.sessions.get(session.id);
      while (stream && !stream.sequence && !stream.error && Date.now() - start < 5000) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        stream = this.sessions.get(session.id);
      }
      if (!stream || stream.error || !stream.sequence) throw Error(stream?.error || "ไม่พบเฟรมต้นทาง");
      const first = stream.sequence;
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const current = this.agent.devices.find((item) => item.serial === serial);
      if (current?.connectionId !== connection || current.transportId !== transport || current.state !== "device")
        throw Error("การเชื่อมต่อเปลี่ยนระหว่างตรวจ 60 fps");
      const frames = stream.sequence - first;
      const measuredFps = Math.round(frames / 2);
      if (frames >= 110)
        this.proven60.set(serial, { connection, transport, until: Date.now() + 600000 });
      else this.proven60.delete(serial);
      return { supported: frames >= 110, measuredFps,
        reason: frames >= 110 ? "รับเฟรมต้นทางถึง 55 fps" : "เฟรมต้นทางต่ำกว่า 55 fps" };
    } finally { this.stop(session.id); }
  }
  open(serial, profile = {}, connection, transport, internalProbe = false) {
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
    if (profile.probe && !internalProbe) throw Error("ต้องใช้ขั้นตอนตรวจ 60 fps");
    if (profile.fps === 60 && !profile.probe && !this.supports60(device))
      throw Error("ยังไม่พิสูจน์ว่าเครื่องนี้ส่งเฟรมถึง 60 fps");
    const fps = [5, 10, 20, 60].includes(profile.fps) ? profile.fps : 10;
    const rate = [1, 2, 4, 8].includes(profile.mbps) ? profile.mbps : 2;
    const size = [360, 540, 720].includes(profile.width) ? profile.width : 540;
    const id = randomUUID();
    const s = {
      id,
      serial,
      transport: device.transportId,
      connection: device.connectionId,
      profile: { fps, rate, size, probe: internalProbe && profile.probe === true },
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
        "-threads",
        "1",
        "-f",
        "h264",
        "-i",
        "pipe:0",
        "-vf",
        videoFilter(fps, size, s.profile.probe),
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
    const finish = (reason) => {
      if (ended) return;
      ended = true;
      adb.kill();
      decode.kill();
      if (!this.sessions.has(s.id)) return;
      if (reason) {
        s.error = reason;
        return;
      }
      if (s.sequence > previous) s.retries = 0;
      if (++s.retries > 3) {
        s.error = "สตรีมหยุดแล้ว ตรวจ FFmpeg และโฮสต์ก่อนเปิดใหม่";
        return;
      }
      s.restart = setTimeout(() => this.start(s), 250 * 2 ** s.retries);
      s.restart.unref();
    };
    for (const [proc, tool] of [[adb, "ADB"], [decode, "FFmpeg"]]) {
      proc.once("error", (err) => finish(err.code === "ENOENT" || err.code === "EACCES"
        ? `เปิด ${tool} บนโฮสต์ไม่ได้ ตรวจการติดตั้งและสิทธิ์เรียกใช้` : undefined));
      proc.once("close", () => finish());
    }
    // adb exec-out can send screenrecord diagnostics on stdout with exit code zero.
    const displayError = Buffer.from("ERROR: INVALID_LAYER_STACK");
    let prefixLength = 0;
    function checkHeader(chunk) {
      const length = Math.min(chunk.length, displayError.length - prefixLength);
      if (!chunk.subarray(0, length).equals(displayError.subarray(prefixLength, prefixLength + length))) {
        adb.stdout.off("data", checkHeader);
        return;
      }
      prefixLength += length;
      if (prefixLength === displayError.length) {
        adb.stdout.off("data", checkHeader);
        finish("Android ยังส่งภาพหน้าจอไม่ได้ ให้ปลุกจอโทรศัพท์ แล้วกดเปิดจอสดอีกครั้ง");
      }
    }
    adb.stdout.on("data", checkHeader);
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
module.exports = { MediaSessions, videoFilter };
