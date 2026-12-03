const keys = new Set(["home", "back", "recent", "power", "volume-up", "volume-down",
  "clipboard-copy", "clipboard-paste", "notifications-open", "notifications-close"]);

function validateCommand(action) {
  if (!action || typeof action !== "object" || Array.isArray(action))
    throw Error("คำสั่งที่บันทึกไม่ถูกต้อง");
  if (keys.has(action.type)) return { type: action.type };
  if (["tap", "swipe", "text"].includes(action.type))
    return require("./script.cjs").compileScript([action])[0];
  if (["launch", "app-stop"].includes(action.type) &&
      /^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/.test(action.package || ""))
    return { type: action.type, package: action.package };
  throw Error("คลังคำสั่งรองรับเฉพาะ ADB input, clipboard copy/paste, แผงแจ้งเตือน และเปิด/หยุดแอปที่ระบุ Package");
}

module.exports = { validateCommand };
