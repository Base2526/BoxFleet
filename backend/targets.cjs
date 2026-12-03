const { XMLParser } = require("fast-xml-parser");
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
function resolveStep(step, device) {
  const s = structuredClone(step);
  for (const field of ["text", "package"])
    if (typeof s[field] === "string")
      s[field] = s[field].replace(
        /\{\{(serial|name|location|model|platform)\}\}/g,
        (_, key) => String(device[key] || ""),
      );
  return s;
}
function expand(steps, device) {
  const expanded = [];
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
      } else expanded.push(resolveStep(s, device));
      if (expanded.length > 100) throw Error("Macro เกิน 100 ขั้นตอน");
    }
  }
  visit(steps, 0);
  return expanded;
}
module.exports = { findTarget, expand, resolveStep };
