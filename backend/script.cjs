const allowed = new Set(["tap", "swipe", "text", "wait"]);

function point(value) {
  if (!Number.isInteger(value) || value < 0 || value > 20000)
    throw Error("พิกัดสคริปต์ต้องเป็นจำนวนเต็ม 0–20000");
  return value;
}

function compileScript(steps) {
  if (!Array.isArray(steps) || !steps.length || steps.length > 20)
    throw Error("สคริปต์ต้องมี 1–20 ขั้นตอน");
  let waitTotal = 0;
  let textBytes = 0;
  const commands = steps.map((step) => {
    if (!step || typeof step !== "object" || Array.isArray(step) || !allowed.has(step.type))
      throw Error("สคริปต์รองรับ tap/swipe/text/wait เท่านั้น");
    if (step.type === "wait") {
      if (!Number.isInteger(step.ms) || step.ms < 0 || step.ms > 60000)
        throw Error("รอได้ 0–60000 ms ต่อขั้น");
      waitTotal += step.ms;
      return { type: "wait", ms: step.ms };
    }
    if (step.type === "text") {
      if (typeof step.text !== "string" || !step.text || step.text.length > 2000)
        throw Error("ข้อความต้องมี 1–2000 ตัวอักษร");
      textBytes += Buffer.byteLength(step.text, "utf8");
      if (textBytes > 8192) throw Error("ข้อมูลข้อความสคริปต์เกิน 8 KiB");
      return { type: "text", text: step.text };
    }
    const command = { type: step.type, x: point(step.x), y: point(step.y) };
    if (step.type === "swipe") {
      command.x2 = point(step.x2);
      command.y2 = point(step.y2);
      if (!Number.isInteger(step.duration) || step.duration < 100 || step.duration > 5000)
        throw Error("ระยะเวลาปัดต้องเป็น 100–5000 ms");
      command.duration = step.duration;
    }
    return command;
  });
  if (waitTotal > 120000) throw Error("เวลารอรวมเกิน 120 วินาที");
  return commands;
}

module.exports = { compileScript };
