const { XMLParser } = require("fast-xml-parser");
const { createHash } = require("node:crypto");
function findTarget(xml, selector) {
  if (
    !["resource-id", "text", "content-desc"].includes(selector?.by) ||
    !selector.value
  )
    throw Error("ระบุองค์ประกอบที่ต้องการ");
  const tree = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@",
    processEntities: false,
  }).parse(xml);
  const matches = [];
  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (node["@" + selector.by] === selector.value) matches.push(node);
    for (const child of Object.values(node)) walk(child);
  }
  walk(tree);
  if (matches.length !== 1)
    throw Error("พบองค์ประกอบ " + matches.length + " รายการ ต้องพบหนึ่งรายการ");
  const b = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(matches[0]["@bounds"]);
  if (!b) throw Error("อ่านตำแหน่งองค์ประกอบไม่ได้");
  return {
    x: Math.floor((+b[1] + +b[3]) / 2),
    y: Math.floor((+b[2] + +b[4]) / 2),
  };
}
function resolveStep(step, device, variables = {}) {
  const s = structuredClone(step);
  for (const field of ["text", "package"])
    if (typeof s[field] === "string")
      s[field] = s[field].replace(
        /\{\{([A-Za-z][A-Za-z0-9_]*)\}\}/g,
        (_, key) => {
          if (["serial", "name", "location", "model", "platform"].includes(key))
            return String(device[key] || "");
          if (!Object.hasOwn(variables, key))
            throw Error("ไม่มีข้อมูลรายเครื่องสำหรับ " + key);
          return String(variables[key]);
        },
      );
  return s;
}
function expand(steps, device, variables = {}, options = {}) {
  const expanded = [];
  const speed = Number(options.speed) || 1;
  if (speed < 0.25 || speed > 4) throw Error("ความเร็ว Macro ต้องอยู่ระหว่าง 0.25–4");
  const seed = String(options.planSeed || "");
  if (seed.length > 100) throw Error("รหัสแผนงานยาวเกินไป");
  function sample(min, max, index) {
    if (min === max) return min;
    const bytes = createHash("sha256")
      .update(seed + "|" + device.id + "|" + index)
      .digest();
    return min + (bytes.readUInt32BE(0) % (max - min + 1));
  }
  function visit(steps, depth) {
    if (depth > 6 || !Array.isArray(steps) || steps.length > 100)
      throw Error("ตรวจรูปแบบและจำนวนขั้นตอน Macro");
    for (const s of steps) {
      if (s.type === "if") {
        if (
          !["platform", "model", "location", "serial", "state"].includes(
            s.field,
          )
        )
          throw Error("เงื่อนไขไม่รองรับ");
        visit(
          String(device[s.field] || "") === s.equals ? s.then : s.else || [],
          depth + 1,
        );
      } else if (s.type === "loop") {
        if (!Number.isInteger(s.times) || s.times < 1 || s.times > 20)
          throw Error("วนซ้ำได้ 1–20 รอบ");
        for (let i = 0; i < s.times; i++) visit(s.steps, depth + 1);
      } else {
        const step = resolveStep(s, device, variables);
        if (step.type === "wait") {
          const min = Number(step.minMs ?? step.ms);
          const max = Number(step.maxMs ?? step.ms);
          if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < min || max > 60000)
            throw Error("เวลารอ Macro ต้องอยู่ระหว่าง 0–60000 ms");
          step.ms = Math.round(sample(min, max, expanded.length) / speed);
          delete step.minMs;
          delete step.maxMs;
        } else if (["swipe", "long-press"].includes(step.type) && step.duration)
          step.duration = Math.max(100, Math.round(Number(step.duration) / speed));
        expanded.push(step);
      }
      if (expanded.length > 100) throw Error("Macro เกิน 100 ขั้นตอน");
    }
  }
  visit(steps, 0);
  return expanded;
}
module.exports = { findTarget, expand, resolveStep };
