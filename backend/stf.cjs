const { randomUUID } = require("node:crypto");
const { io } = require("socket.io-client");
const WebSocket = require("ws");

const fields =
  "serial,platform,model,name,version,channel,provider,present,ready,status,owner,claimed,claimedByYou,display,battery";
const inputTypes = [
  "home",
  "back",
  "recent",
  "volume-up",
  "volume-down",
  "tap",
  "long-press",
  "swipe",
  "launch",
  "text",
  "install",
  "push",
  "helper-status",
  "helper-remove",
];
const ready = (d) => d.present === true && d.ready === true && d.status === 3;
const providerName = (d) =>
  typeof d.provider === "string" ? d.provider : d.provider?.name;
const pathFor = (serial) => "/user/devices/" + encodeURIComponent(serial);
function origin(value) {
  let u;
  try {
    u = new URL(value);
  } catch {
    throw Error("URL ของ STF ไม่ถูกต้อง");
  }
  if (
    (u.protocol !== "https:" &&
      !(u.protocol === "http:" && u.hostname === "127.0.0.1")) ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    u.pathname !== "/"
  )
    throw Error("ระบุ URL หลักของ STF ผ่าน HTTPS หรือ HTTP บน 127.0.0.1");
  return u.origin;
}
function ambiguous() {
  return Object.assign(Error("ไม่ทราบผล ตรวจเครื่องก่อนส่งซ้ำ"), { unknown: true });
}
async function rest(
  url,
  headers,
  path,
  method = "GET",
  body,
  fetchImpl = fetch,
) {
  let response, data;
  try {
    response = await fetchImpl(origin(url) + "/api/v1" + path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(18000),
      headers: {
        ...headers,
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.ok) data = await response.json();
  } catch (e) {
    if (/cert|TLS|SELF_SIGNED/i.test(e.cause?.code || ""))
      throw Error("ใบรับรอง HTTPS ของ STF ไม่ผ่าน", { cause: e });
    if (method !== "GET") throw ambiguous();
    throw Error("ติดต่อ STF ไม่ได้ ตรวจ URL และเครือข่าย", { cause: e });
  }
  if (response.status === 401)
    throw Error("STF ปฏิเสธข้อมูลยืนยันตัวตน ตรวจ token หรือ session ที่หมดอายุ");
  if (response.status === 403) throw Error("บัญชี STF ไม่มีสิทธิ์ หรือเครื่องถูกจองแล้ว");
  if (response.status === 409) throw Error("สิทธิ์การจอง STF เปลี่ยนแล้ว");
  if (!response.ok || data?.success !== true) {
    if (method !== "GET" && response.status >= 500) throw ambiguous();
    throw Error("STF ไม่ยืนยันคำขอ (HTTP " + response.status + ")");
  }
  return data;
}
async function connectSocket(url, cookie) {
  const s = io(origin(url), {
    forceNew: true,
    autoConnect: false,
    reconnection: false,
    timeout: 5000,
    transports: ["websocket"],
    extraHeaders: { Cookie: cookie },
  });
  await new Promise((resolve, reject) => {
    s.once("connect", resolve);
    s.once("connect_error", () => {
      s.disconnect();
      reject(Error("เปิด session ควบคุม STF ไม่สำเร็จ"));
    });
    s.connect();
  });
  return s;
}
function transaction(socket, device, event, body, verify, timeout = 14000) {
  const tx = "tx." + randomUUID();
  return new Promise((resolve, reject) => {
    const chunks = new Map();
    let terminal;
    function settle() {
      if (!terminal || chunks.size !== terminal.seq) return;
      if (
        verify &&
        !Array.from({ length: terminal.seq }, (_, i) => chunks.get(i))
          .join("")
          .includes(verify)
      )
        return finish(ambiguous());
      finish(
        null,
        Array.from({ length: terminal.seq }, (_, i) => chunks.get(i))
          .join("")
          .slice(-32768),
      );
    }
    function finish(err, result) {
      clearTimeout(timer);
      socket
        .off("tx.progress", progress)
        .off("tx.done", done)
        .off("tx.cancel", cancel)
        .off("disconnect", lost);
      if (err) reject(err);
      else resolve(result);
    }
    function progress(c, m) {
      if (
        c !== tx ||
        m?.source !== device.serial ||
        !Number.isInteger(m.seq) ||
        m.seq < 0
      )
        return;
      if (m.seq > 2048) return finish(ambiguous());
      chunks.set(m.seq, String(m.data || "").slice(-32768));
      settle();
    }
    function done(c, m) {
      if (c !== tx || m?.source !== device.serial) return;
      if (!m.success) return finish(Error("STF แจ้งว่าคำสั่งไม่สำเร็จ"));
      terminal = m;
      settle();
    }
    function cancel(c) {
      if (c === tx) finish(Error("STF ยกเลิกคำสั่ง ตรวจสิทธิ์การจอง"));
    }
    function lost() {
      finish(ambiguous());
    }
    const timer = setTimeout(lost, timeout);
    socket
      .on("tx.progress", progress)
      .on("tx.done", done)
      .on("tx.cancel", cancel)
      .once("disconnect", lost);
    if (!socket.connected) return finish(Error("STF ตัดการเชื่อมต่อก่อนส่ง"));
    // The control socket has reconnection disabled. Preserve writes queued behind an active WebSocket write.
    socket.emit(event, device.channel, tx, body);
  });
}
function command(action, display) {
  const keys = {
    home: 3,
    back: 4,
    recent: 187,
    "volume-up": 24,
    "volume-down": 25,
  };
  if (Object.hasOwn(keys, action.type))
    return "input keyevent " + keys[action.type];
  if (
    action.type === "launch" &&
    /^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/.test(action.package)
  )
    return (
      "am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -p " +
      action.package +
      " | grep -q '^Status: ok'"
    );
  if (!["tap", "long-press", "swipe"].includes(action.type))
    throw Error("คำสั่งนี้ใช้กับ STF ไม่ได้");
  const rotated = [90, 270].includes(display?.rotation);
  const aspect = rotated
    ? display.height / display.width
    : display.width / display.height;
  if (
    action.frameAspect !== undefined &&
    (!Number.isFinite(action.frameAspect) ||
      Math.abs(action.frameAspect / aspect - 1) > 0.03)
  )
    throw Error("สัดส่วนจอเปลี่ยน รอภาพล่าสุดก่อนแตะอีกครั้ง");
  function point(key) {
    const axis =
      key.startsWith("x") !== rotated ? display?.width : display?.height;
    const v = action[key];
    if (
      !Number.isFinite(v) ||
      !Number.isInteger(axis) ||
      v < 0 ||
      (action.normalized ? v > 1 : !Number.isInteger(v) || v >= axis)
    )
      throw Error("ตรวจพิกัดและขนาดภาพ STF");
    return action.normalized ? Math.round(v * (axis - 1)) : v;
  }
  const x = point("x"),
    y = point("y");
  if (action.type === "tap") return "input tap " + x + " " + y;
  const x2 = action.type === "swipe" ? point("x2") : x,
    y2 = action.type === "swipe" ? point("y2") : y;
  const ms = Math.min(
    5000,
    Math.max(
      100,
      Math.round(
        Number(action.duration) || (action.type === "swipe" ? 350 : 800),
      ),
    ),
  );
  return ["input swipe", x, y, x2, y2, ms].join(" ");
}
class Stf {
  constructor(host, token, fetchImpl) {
    this.host = host;
    this.token = token;
    this.fetch = fetchImpl;
    this.routes = new Map();
    this.grants = new Map();
    this.releasing = new Set();
    this.streams = new Map();
  }
  api(path, method, body) {
    return rest(
      this.host.url,
      { authorization: "Bearer " + this.token },
      path,
      method,
      body,
      this.fetch,
    );
  }
  async test() {
    const { user } = await this.api("/user");
    if (!user?.email) throw Error("STF ไม่ส่งตัวตนของบัญชี");
    this.email = user.email;
    const { devices } = await this.api("/devices?fields=" + fields);
    if (!Array.isArray(devices)) throw Error("ข้อมูลทะเบียน STF ผิดรูปแบบ");
    return devices;
  }
  async login(cookie) {
    const { user } = await rest(
      this.host.url,
      { cookie },
      "/user",
      "GET",
      undefined,
      this.fetch,
    );
    if (!this.email || user?.email !== this.email)
      throw Error("กรุณาเข้าสู่ STF ด้วยบัญชีเดียวกับ token");
    if (user.privilege === "admin")
      throw Error("ใช้บัญชีผู้ใช้ STF สำหรับควบคุม เพื่อให้ STF ปฏิเสธคำสั่งเมื่อผู้อื่นจอง");
    const s = await connectSocket(this.host.url, cookie);
    this.socket?.disconnect();
    this.socket = s;
    this.cookie = cookie;
    for (const [id, g] of this.grants)
      if (g.confirmed) await this.toolsFor({ id, serial: g.serial }, g);
  }
  async list() {
    const grantsAtStart = new Map(
      [...this.grants].filter(([, g]) => g.confirmed),
    );
    const { devices } = await this.api("/devices?fields=" + fields);
    const items = devices.filter(
      (d) => d.platform !== "iOS" && d.serial && providerName(d),
    );
    const routes = new Map();
    for (const d of items) {
      if (!ready(d) || !d.channel) continue;
      const key = JSON.stringify([providerName(d), d.serial]),
        old = this.routes.get(key);
      const endpoint = JSON.stringify([d.provider?.channel, d.channel]);
      routes.set(
        key,
        old?.endpoint === endpoint
          ? old
          : { id: randomUUID(), endpoint, channel: d.channel },
      );
    }
    this.routes = routes;
    for (const [key, g] of grantsAtStart)
      if (
        this.grants.get(key) === g &&
        (!items.some((d) => this.matches(g, d)) ||
          this.route(g.provider, g.serial)?.id !== g.connection ||
          Date.now() >= g.until)
      )
        this.drop(key);
    await this.recover?.(items);
    return items.map((d) => ({
      hostId: this.host.id,
      providerName: providerName(d),
      source: "DeviceFarmer STF",
      serial: d.serial,
      platform: "Android",
      model: d.model || "Android",
      deviceName: d.name || d.model,
      systemVersion: d.version,
      state:
        ready(d) && d.channel
          ? "device"
          : d.present && d.status === 2
            ? "unauthorized"
            : "offline",
      connectionId: this.route(providerName(d), d.serial)?.id,
      stfOwner: d.owner?.name || (d.owner ? "ผู้ใช้ STF" : null),
      stfBusy: !!d.owner || (d.claimed && !d.claimedByYou),
      battery: d.battery?.level ?? null,
      resolution: d.display?.width
        ? d.display.width + "x" + d.display.height
        : undefined,
      lastSeen: new Date().toISOString(),
      capabilities: [],
    }));
  }
  route(provider, serial) {
    return this.routes.get(JSON.stringify([provider, serial]));
  }
  matches(g, d) {
    return (
      !!d &&
      ready(d) &&
      d.serial === g.serial &&
      providerName(d) === g.provider &&
      d.channel === g.channel &&
      d.owner?.reservationId === g.reservation &&
      d.owner?.email === this.email
    );
  }
  grant(device, actor) {
    const g = this.grants.get(device.id);
    return g &&
      g.confirmed &&
      g.actor === actor &&
      g.until > Date.now() &&
      g.connection === device.connectionId
      ? g
      : null;
  }
  caps(device, actor) {
    const g = this.grant(device, actor);
    if (!g) return [];
    return [
      "screenshot",
      "live",
      ...(this.socket?.connected
        ? inputTypes.filter(
            (t) =>
              (t !== "push" || g.fileHelper) && (t !== "text" || g.textHelper),
          )
        : []),
    ];
  }
  async toolsFor(d, g) {
    if (!this.socket?.connected) return;
    const current = await this.checked(d, g);
    const output = await transaction(this.socket, current, "shell.command", {
      command: "pm list instrumentation",
      timeout: 5000,
    });
    g.fileHelper =
      output.includes("ReceiveFile") &&
      Number.parseInt(current.version, 10) >= 10;
    g.textHelper = output.includes("FocusProbe");
  }
  async reserve(d, actor, until) {
    const before = (
      await this.api(
        "/devices/" + encodeURIComponent(d.serial) + "?fields=" + fields,
      )
    ).device;
    const route = this.route(d.providerName, d.serial);
    if (
      !ready(before) ||
      route?.id !== d.connectionId ||
      before.channel !== route?.channel ||
      providerName(before) !== d.providerName ||
      before.owner
    )
      throw Error("เครื่อง STF ไม่ว่างหรือเส้นทางเปลี่ยน");
    const res = await this.api("/user/devices", "POST", {
      serial: d.serial,
      timeout: Math.max(1, until - Date.now()),
      usage: "manual",
    });
    if (
      !res.owner?.reservationId ||
      res.owner.email !== this.email ||
      res.deviceChannel !== before.channel
    )
      throw ambiguous();
    const g = {
      session: randomUUID(),
      actor,
      until,
      serial: d.serial,
      provider: d.providerName,
      channel: before.channel,
      connection: d.connectionId,
      reservation: res.owner.reservationId,
    };
    this.grants.set(d.id, g);
    this.remember?.(d.id, g);
    try {
      const deadline = Date.now() + 3500;
      for (;;) {
        try {
          await this.checked(d, g);
          g.confirmed = true;
          break;
        } catch (e) {
          if (Date.now() >= deadline || this.grants.get(d.id) !== g) throw e;
          await new Promise((r) => setTimeout(r, 120));
        }
      }
      await this.toolsFor(d, g).catch(() => {});
    } catch (e) {
      await this.release(d, actor).catch(() => {});
      throw e;
    }
  }
  async checked(d, g) {
    if (!g || g !== this.grants.get(d.id) || g.until <= Date.now())
      throw Error("ต้องจองเครื่อง STF ใหม่ก่อนใช้งาน");
    const { device } = await this.api(pathFor(d.serial) + "?fields=" + fields);
    if (
      g !== this.grants.get(d.id) ||
      g.until <= Date.now() ||
      this.route(g.provider, g.serial)?.id !== g.connection ||
      !this.matches(g, device)
    )
      throw Error("สิทธิ์การจองหรือปลายทาง STF เปลี่ยนแล้ว");
    return device;
  }
  drop(id) {
    this.grants.delete(id);
    for (const [handle, s] of this.streams)
      if (s.device.id === id) this.stop(handle);
  }
  async releaseExact(g) {
    await this.api(
      pathFor(g.serial) +
        "?" +
        new URLSearchParams({
          reservationId: g.reservation,
          deviceChannel: g.channel,
        }),
      "DELETE",
    );
    const deadline = Date.now() + 5000;
    for (;;) {
      const { device } = await this.api(
        "/devices/" + encodeURIComponent(g.serial) + "?fields=serial,owner",
      );
      if (device && device.owner?.reservationId !== g.reservation) return;
      if (Date.now() >= deadline)
        throw Error("STF ยังไม่ยืนยันการคืนเครื่อง ตรวจสถานะที่หน้าโฮสต์");
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  }
  async release(d, actor) {
    const g = this.grants.get(d.id);
    if (!g || g.actor !== actor) throw Error("ไม่มีการจอง STF ของผู้ใช้นี้");
    this.releasing.add(d.id);
    this.drop(d.id);
    try {
      await this.releaseExact(g);
      if (!this.grants.has(d.id)) this.remember?.(d.id, null, g.reservation);
    } finally {
      this.releasing.delete(d.id);
    }
  }
  async asset(d, g, action, guard, beforeSend) {
    const fs = require("node:fs/promises"),
      path = require("node:path");
    const { createHash } = require("node:crypto");
    const apk = action.type === "install";
    if (typeof action.file !== "string" || !path.isAbsolute(action.file))
      throw Error("กรุณาเลือกไฟล์");
    const name = path.basename(action.file),
      stat = await fs.stat(action.file);
    if (
      !stat.isFile() ||
      stat.size > 32 * 1024 * 1024 ||
      name.length > 160 ||
      /[\\/:\x00-\x1f]/.test(name) ||
      (apk && !/\.apk$/i.test(name))
    )
      throw Error("ตรวจชื่อและขนาดไฟล์ สูงสุด 32 MiB");
    const bytes = await fs.readFile(action.file);
    if (bytes.length !== stat.size) throw Error("ไฟล์เปลี่ยนขณะอ่าน");
    const hash = createHash("sha256").update(bytes).digest("hex");
    const form = new FormData();
    form.append("file", new Blob([bytes]), name);
    const root = origin(this.host.url);
    const headers = {
      Cookie: this.cookie,
      "X-XSRF-TOKEN": decodeURIComponent(
        this.cookie.match(/(?:^|; )XSRF-TOKEN=([^;]+)/)?.[1] || "",
      ),
    };
    const r = await this.fetch(root + "/s/upload/" + (apk ? "apk" : "blob"), {
      method: "POST",
      body: form,
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(60000),
    });
    const href = (await r.json()).resources?.file?.href;
    if (
      !r.ok ||
      typeof href !== "string" ||
      !/^\/s\/(?:apk|blob)\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.%-]+$/.test(href)
    )
      throw Error("STF Storage ไม่ยืนยันไฟล์");
    const shell = async (cmd, marker, timeout = 18000, mutates = false) => {
      const raw = await this.checked(d, g);
      guard();
      if (mutates) beforeSend();
      return transaction(
        this.socket,
        raw,
        "shell.command",
        { command: cmd, timeout: timeout - 2000 },
        marker,
        timeout,
      );
    };
    if (apk) {
      const mr = await this.fetch(root + href + "/manifest", {
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(20000),
      });
      const manifest = (await mr.json()).manifest;
      if (
        !mr.ok ||
        !/^[A-Za-z][\w]*(\.[A-Za-z][\w]*)+$/.test(manifest?.package || "")
      )
        throw Error("อ่าน package name จาก APK ไม่ได้");
      const pkg = manifest.package;
      const current = await shell("pm path " + pkg);
      if (current.includes("package:")) {
        if (
          (
            await shell(
              'sha256sum "$(pm path ' + pkg + ' | head -1 | cut -c9-)"',
            )
          ).startsWith(hash)
        )
          return "ติดตั้งไฟล์นี้อยู่แล้ว SHA-256 " + hash;
        throw Error("พบแอปเดิมต่างรุ่นบนเครื่อง ตรวจการอัปเดตก่อนติดตั้ง");
      }
      const device = await this.checked(d, g);
      guard();
      beforeSend();
      await transaction(
        this.socket,
        device,
        "device.install",
        { href, manifest, launch: false },
        null,
        120000,
      );
      await shell(
        'sha256sum "$(pm path ' + pkg + ' | head -1 | cut -c9-)"',
        hash,
      );
    } else {
      const b64 = (v) => Buffer.from(v).toString("base64");
      const check = await shell("pm list instrumentation");
      if (
        !check.includes("th.boxphone.input/.ReceiveFile") &&
        !check.includes("th.boxphone.input/th.boxphone.input.ReceiveFile")
      )
        throw Error("ติดตั้ง Box Phone Input รุ่นรองรับรับไฟล์ก่อน");
      const result = await shell(
        "am instrument -w -e name " +
          b64(name) +
          " -e url " +
          b64(root + href) +
          " -e sha " +
          hash +
          " -e size " +
          bytes.length +
          " th.boxphone.input/.ReceiveFile",
        null,
        120000,
        true,
      );
      if (result.includes("boxResult=failed"))
        throw Error(
          "Android รับไฟล์จาก STF Storage ไม่สำเร็จ ตรวจเครือข่ายและพื้นที่ว่าง",
        );
      if (!result.includes("boxResult=" + hash)) throw ambiguous();
    }
    return name + " · " + bytes.length + " bytes · SHA-256 " + hash;
  }
  async action(d, g, action, guard, beforeSend = () => {}) {
    const raw = await this.checked(d, g);
    if (!this.socket?.connected) throw Error("เข้าสู่ระบบควบคุม STF ที่หน้าโฮสต์");
    guard();
    if (["install", "push"].includes(action.type)) {
      const result = await this.asset(d, g, action, guard, beforeSend);
      if (action.type === "install") await this.toolsFor(d, g).catch(() => {});
      return result;
    }
    if (action.type === "helper-status") {
      beforeSend();
      const out = await transaction(this.socket, raw, "shell.command", {
        command: "pm list instrumentation",
        timeout: 5000,
      });
      return out.includes("th.boxphone.input") ? "ติดตั้งแล้ว" : "ยังไม่ได้ติดตั้ง";
    }
    if (action.type === "helper-remove") {
      beforeSend();
      await transaction(this.socket, raw, "device.uninstall", {
        packageName: "th.boxphone.input",
      });
      g.fileHelper = false;
      g.textHelper = false;
      return "ถอดส่วนเสริมแล้ว";
    }
    if (action.type === "text") {
      if (
        !action.text ||
        typeof action.text !== "string" ||
        action.text.length > 2000
      )
        throw Error("ตรวจข้อความที่จะส่ง");
      const probe = async () => {
        const target = await this.checked(d, g);
        guard();
        const out = await transaction(this.socket, target, "shell.command", {
          command: "am instrument -w th.boxphone.input/.FocusProbe",
          timeout: 9000,
        });
        const encoded = out.match(/field=([A-Za-z0-9+/=]+)/)?.[1];
        try {
          return JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
        } catch {
          throw Error("ติดตั้งส่วนเสริมและเลือกช่องข้อความที่อนุญาตให้อ่านค่า");
        }
      };
      const before = await probe();
      const start =
        before.start < 0
          ? before.value.length
          : Math.min(before.start, before.end);
      const end =
        before.end < 0
          ? before.value.length
          : Math.max(before.start, before.end);
      const expected =
        before.value.slice(0, start) + action.text + before.value.slice(end);
      const target = await this.checked(d, g);
      guard();
      beforeSend();
      await transaction(this.socket, target, "clipboard.paste", {
        text: action.text,
      });
      for (const delay of [300, 500, 800]) {
        await new Promise((resolve) => setTimeout(resolve, delay));
        try {
          const after = await probe();
          if (
            after.value === expected &&
            after.app === before.app &&
            after.view === before.view
          )
            return "ตรวจข้อความในช่องกรอกแล้ว";
        } catch {
          break;
        }
      }
      throw ambiguous();
    }
    const cmd = command(action, raw.display);
    beforeSend();
    const marker = "BOX_OK_" + randomUUID().replaceAll("-", "");
    await transaction(
      this.socket,
      raw,
      "shell.command",
      {
        command: cmd + " && echo " + marker,
        timeout: Math.max(
          1000,
          Math.min(120000, Number(action.timeoutMs) || 10000),
        ),
      },
      marker,
      Math.max(1000, Math.min(120000, Number(action.timeoutMs) || 10000)) +
        2000,
    );
    return "STF ยืนยันคำสั่งแล้ว";
  }
  async open(d, g, profile = {}) {
    const raw = await this.checked(d, g);
    if (
      this.streams.size >= 8 ||
      [...this.streams.values()].filter(
        (s) => s.device.providerName === d.providerName,
      ).length >= 4
    )
      throw Error("เปิดจอครบขีดจำกัด STF (4 ต่อ provider และ 8 ต่อระบบ)");
    const url = new URL(raw.display?.url),
      base = new URL(this.host.url);
    if (
      url.username ||
      url.password ||
      url.hostname !== base.hostname ||
      (url.protocol !== "wss:" &&
        !(
          url.protocol === "ws:" &&
          base.protocol === "http:" &&
          url.hostname === "127.0.0.1"
        ))
    )
      throw Error("ตั้งค่า screen WebSocket ผ่านชื่อโฮสต์ STF และ WSS");
    const handle = randomUUID(),
      socket = new WebSocket(url, {
        maxPayload: 12 * 1024 * 1024,
        handshakeTimeout: 6000,
      });
    const s = {
      device: d,
      g,
      socket,
      sequence: 0,
      time: 0,
      touched: Date.now(),
      image: null,
      error: null,
    };
    this.streams.set(handle, s);
    socket.on("open", () => {
      const width = Math.min(1080, Math.max(180, Number(profile.width) || 540));
      const ratio = raw.display.height / raw.display.width;
      s.socket.send("size " + width + "x" + Math.round(width * ratio));
      s.socket.send("on");
    });
    socket.on("message", (bytes, binary) => {
      if (binary && bytes[0] === 255 && bytes[1] === 216) {
        s.image = "data:image/jpeg;base64," + bytes.toString("base64");
        s.time = Date.now();
        s.sequence++;
      }
    });
    socket.on("error", () => {
      s.error = "เชื่อมต่อจอ STF ไม่สำเร็จ";
    });
    socket.on("close", () => {
      s.error ||= "จอ STF ขาดการเชื่อมต่อ";
    });
    return handle;
  }
  async read(handle, after, g) {
    const s = this.streams.get(handle);
    if (!s || !g || s.g !== g) throw Error("ปิดจอ STF แล้ว");
    try {
      await this.checked(s.device, g);
      if (s.error) throw Error(s.error);
      s.touched = Date.now();
      return {
        sequence: s.sequence,
        time: s.time,
        image: s.sequence > after ? s.image : null,
      };
    } catch (e) {
      this.stop(handle);
      throw e;
    }
  }
  stop(handle) {
    const s = this.streams.get(handle);
    if (s) {
      this.streams.delete(handle);
      s.socket.terminate();
    }
  }
  reap() {
    for (const [key, s] of this.streams)
      if (Date.now() - s.touched > 12000 || s.g.until <= Date.now())
        this.stop(key);
  }
  close() {
    for (const key of this.grants.keys()) this.drop(key);
    this.socket?.disconnect();
    this.cookie = null;
  }
}
module.exports = { Stf, origin, command };
