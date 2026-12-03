const { isIP } = require("node:net");
const { execFile } = require("node:child_process");
const { adbPath } = require("./providers.cjs");

async function wireless({ address, port, code, mode }, execute = execFile) {
  if (!isIP(address) || !Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("กรอก IP และพอร์ตจากหน้าจอ Wireless debugging");
  if (
    !["pair", "connect"].includes(mode) ||
    (mode === "pair" && !/^\d{6}$/.test(code))
  )
    throw new Error("ใช้รหัสจับคู่หกหลักจากโทรศัพท์");
  const endpoint =
    isIP(address) === 6 ? "[" + address + "]:" + port : address + ":" + port;
  const adb = adbPath();
  if (!adb) throw new Error("ไม่พบ Android Platform Tools บนโฮสต์");
  return new Promise((resolve, reject) => {
    const child = execute(
      adb,
      [mode, endpoint],
      { timeout: 20000 },
      (error, output) => {
        const ok =
          mode === "pair"
            ? /successfully paired/i
            : /^(already )?connected to/i;
        if (error || !ok.test(output.trim()))
          reject(
            new Error(
              mode === "pair"
                ? "จับคู่ไม่สำเร็จ ตรวจพอร์ตจับคู่และขอรหัสใหม่บนโทรศัพท์"
                : "เชื่อมต่อไม่สำเร็จ ใช้พอร์ตเชื่อมต่อจากหน้าหลัก Wireless debugging",
            ),
          );
        else resolve(true);
      },
    );
    child.stdin.on("error", () => {});
    child.stdin.end(mode === "pair" ? code + "\n" : "");
  });
}
module.exports = { wireless };
