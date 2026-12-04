const crypto = require("node:crypto");

const KINDS = Object.freeze({ facebook: "page", instagram: "account", tiktok: "account", shopee: "shop" });
const VIDEO_KINDS = new Set(["video", "reel", "live"]);
const DOMAINS = Object.freeze({
  facebook: ["facebook.com", "fb.watch"],
  instagram: ["instagram.com"],
  tiktok: ["tiktok.com"],
  shopee: ["shopee.co.th", "shopee.com", "shopee.sg", "shopee.ph", "shopee.my", "shopee.vn", "shopee.tw", "shopee.id"],
});
const MAX_IMPORT_BYTES = 256 * 1024;
const MAX_IMPORT_ROWS = 2000;
const MAX_TASKS = 2000;
const uuid = () => crypto.randomUUID();

function label(value) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 100 || /[\x00-\x1f]/.test(value))
    throw Error("ชื่อภายในต้องมี 1–100 ตัวอักษร");
  return value.trim();
}
function urlFor(platform, value) {
  if (!Object.hasOwn(DOMAINS, platform) || typeof value !== "string" || value.length > 1024)
    throw Error("แพลตฟอร์มหรือลิงก์ไม่ถูกต้อง");
  let url;
  try { url = new URL(value); } catch { throw Error("ต้องใช้ลิงก์ HTTPS ของแพลตฟอร์ม"); }
  const hostname = url.hostname.toLowerCase();
  const normalizedPath = url.pathname.replace(/\/+$/, "");
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash || value.includes("?") || value.includes("#") ||
      !DOMAINS[platform].some((domain) => hostname === domain || hostname === `www.${domain}` || hostname === `m.${domain}`) ||
      !normalizedPath || /[\x00-\x1f]/.test(value))
    throw Error("ลิงก์ต้องเป็น HTTPS ของแพลตฟอร์ม ไม่มี credential, query หรือ fragment");
  return `https://${hostname.replace(/^(www|m)\./, "")}${normalizedPath}`;
}
function sourceInput(input) {
  if (!input || typeof input !== "object" || !Object.hasOwn(KINDS, input.platform) || input.kind !== KINDS[input.platform])
    throw Error("ประเภทแหล่งคอนเทนต์ไม่ถูกต้อง");
  if (input.active !== undefined && typeof input.active !== "boolean") throw Error("สถานะแหล่งคอนเทนต์ไม่ถูกต้อง");
  return { platform: input.platform, kind: input.kind, label: label(input.label), url: urlFor(input.platform, input.url), active: input.active !== false };
}
function videoInput(input, sources) {
  const source = sources.find((row) => row.id === input?.sourceId);
  if (!source || !VIDEO_KINDS.has(input.kind)) throw Error("แหล่งคอนเทนต์หรือประเภทวิดีโอไม่ถูกต้อง");
  if (input.active !== undefined && typeof input.active !== "boolean") throw Error("สถานะวิดีโอไม่ถูกต้อง");
  const order = Number(input.order ?? 1), expectedSeconds = input.expectedSeconds == null || input.expectedSeconds === "" ? null : Number(input.expectedSeconds);
  if (!Number.isInteger(order) || order < 1 || order > 100000 ||
      (expectedSeconds !== null && (!Number.isInteger(expectedSeconds) || expectedSeconds < 1 || expectedSeconds > 86400)))
    throw Error("ลำดับหรือระยะเวลาวิดีโอไม่ถูกต้อง");
  if (input.kind === "live" && expectedSeconds === null) throw Error("Live ต้องระบุระยะเวลาเฝ้าดู");
  const url = urlFor(source.platform, input.url);
  if (url === source.url) throw Error("ลิงก์วิดีโอต้องต่างจากลิงก์แหล่งคอนเทนต์");
  return { sourceId: source.id, kind: input.kind, label: label(input.label), url, order,
    expectedSeconds, active: input.active !== false };
}
function parseDelimited(input) {
  if (typeof input !== "string" || Buffer.byteLength(input) > MAX_IMPORT_BYTES) throw Error("ไฟล์นำเข้าเกิน 256 KiB");
  const text = input.replace(/^\uFEFF/, ""), delimiter = text.split(/\r?\n/, 1)[0].includes("\t") ? "\t" : ",";
  const rows = []; let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else if (!quoted && cell === "") quoted = true;
      else if (quoted) quoted = false;
      else throw Error("รูปแบบ CSV/TSV ไม่ถูกต้อง");
    } else if (!quoted && (ch === delimiter || ch === "\n" || ch === "\r")) {
      row.push(cell); cell = "";
      if (ch !== delimiter) { if (row.some((value) => value !== "")) rows.push(row); row = []; if (ch === "\r" && text[i + 1] === "\n") i++; }
    } else cell += ch;
    if (rows.length > MAX_IMPORT_ROWS + 1) throw Error("ไฟล์นำเข้าเกิน 2,000 แถว");
  }
  if (quoted) throw Error("เครื่องหมายคำพูดใน CSV/TSV ไม่ครบ");
  row.push(cell); if (row.some((value) => value !== "")) rows.push(row);
  const columns = ["platform", "sourceLabel", "sourceKind", "sourceUrl", "videoLabel", "videoKind", "videoUrl", "order", "expectedSeconds"];
  if (rows.length < 2 || rows[0].join("|") !== columns.join("|")) throw Error("หัวตารางนำเข้าไม่ตรงรูปแบบ");
  return rows.slice(1).map((values, index) => ({ line: index + 2, values }));
}
function stageImport(data, text) {
  const sources = structuredClone(data.videoQaSources || []), videos = structuredClone(data.videoQaVideos || []);
  const rows = [], now = new Date().toISOString();
  for (const { line, values } of parseDelimited(text)) {
    try {
      if (values.length !== 9) throw Error("จำนวนคอลัมน์ไม่ถูกต้อง");
      const [platform, sourceLabel, sourceKind, sourceUrl, videoLabel, videoKind, videoUrl, order, expectedSeconds] = values;
      const s = sourceInput({ platform, label: sourceLabel, kind: sourceKind, url: sourceUrl });
      let source = sources.find((entry) => entry.platform === s.platform && entry.url === s.url);
      if (source && (source.label !== s.label || source.kind !== s.kind)) throw Error("แหล่งคอนเทนต์ซ้ำแต่ข้อมูลไม่ตรงกัน");
      if (!source) { source = { id: uuid(), ...s, createdAt: now }; sources.push(source); }
      const v = videoInput({ sourceId: source.id, label: videoLabel, kind: videoKind, url: videoUrl, order, expectedSeconds }, sources);
      if (videos.some((entry) => entry.sourceId === source.id && entry.url === v.url)) throw Error("วิดีโอซ้ำ");
      videos.push({ id: uuid(), ...v, createdAt: now });
      rows.push({ line, valid: true, source: s.label, video: v.label });
    } catch (error) { rows.push({ line, valid: false, reason: error.message }); }
  }
  if (sources.length > 2000 || videos.length > 5000) rows.push({ line: 0, valid: false, reason: "ทะเบียนเกินขีดจำกัด" });
  return { rows, sources, videos, valid: rows.every((row) => row.valid), addedSources: sources.length - (data.videoQaSources || []).length,
    addedVideos: videos.length - (data.videoQaVideos || []).length };
}
function planInput(input, data) {
  if (!input || typeof input !== "object" || !["distribute", "compare"].includes(input.mode)) throw Error("โหมดแผนตรวจไม่ถูกต้อง");
  const videoIds = input.videoIds, deviceIds = input.deviceIds, maxRounds = Number(input.maxRounds), endsAt = input.endsAt;
  const startsAt = input.startsAt || new Date().toISOString(), roundIntervalMinutes = Number(input.roundIntervalMinutes ?? 0);
  if (input.autoQueue !== undefined && typeof input.autoQueue !== "boolean") throw Error("การสร้างคิวอัตโนมัติไม่ถูกต้อง");
  if (!Array.isArray(videoIds) || !videoIds.length || videoIds.length > 2000 || new Set(videoIds).size !== videoIds.length ||
      !videoIds.every((key) => data.videoQaVideos.some((v) => v.id === key && v.active && data.videoQaSources.some((s) => s.id === v.sourceId && s.active))) ||
      !Array.isArray(deviceIds) || !deviceIds.length || deviceIds.length > 200 || new Set(deviceIds).size !== deviceIds.length ||
      !deviceIds.every((key) => typeof key === "string" && key.length < 256) ||
      !Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > 20 ||
      !Number.isInteger(roundIntervalMinutes) || roundIntervalMinutes < 0 || roundIntervalMinutes > 10080 ||
      typeof startsAt !== "string" || !Number.isFinite(Date.parse(startsAt)) ||
      typeof endsAt !== "string" || !Number.isFinite(Date.parse(endsAt)) || Date.parse(endsAt) <= Date.now() ||
      Date.parse(endsAt) > Date.now() + 90 * 86400000 || Date.parse(startsAt) >= Date.parse(endsAt) ||
      Date.parse(startsAt) + (maxRounds - 1) * roundIntervalMinutes * 60000 > Date.parse(endsAt))
    throw Error("รายการเครื่อง วิดีโอ จำนวนรอบ หรือเวลาสิ้นสุดไม่ถูกต้อง");
  const count = videoIds.length * maxRounds * (input.mode === "compare" ? deviceIds.length : 1);
  if (count > MAX_TASKS) throw Error("แผนตรวจเกิน 2,000 รายการ");
  return { name: label(input.name), mode: input.mode, videoIds: [...videoIds], deviceIds: [...deviceIds], maxRounds,
    startsAt: new Date(startsAt).toISOString(), roundIntervalMinutes, endsAt: new Date(endsAt).toISOString(),
    autoQueue: input.autoQueue === true };
}
function assignments(plan) {
  const items = []; let index = 0;
  for (let round = 1; round <= plan.maxRounds; round++)
    for (const videoId of plan.videoIds)
      for (const deviceId of plan.mode === "compare" ? plan.deviceIds : [plan.deviceIds[index++ % plan.deviceIds.length]])
        items.push({ id: uuid(), videoId, deviceId, round, state: "queued" });
  return items;
}

module.exports = { KINDS, label, sourceInput, videoInput, stageImport, planInput, assignments, urlFor };
