const { BrowserWindow, session } = require("electron");
const { randomUUID } = require("node:crypto");
async function loginStf(parent, client, authorized) {
  const partition = session.fromPartition("box-stf-" + randomUUID());
  partition.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
  partition.on("will-download", (event) => event.preventDefault());
  const window = new BrowserWindow({
    parent,
    modal: true,
    width: 760,
    height: 740,
    title: "เข้าสู่ระบบ DeviceFarmer STF",
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      session: partition,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("https://") && new URL(url).origin !== client.host.url)
      event.preventDefault();
  });
  let finished = false;
  try {
    await window.loadURL(client.host.url);
    const end = Date.now() + 180000;
    while (!window.isDestroyed() && Date.now() < end && authorized()) {
      const url = new URL(window.webContents.getURL());
      if (
        url.origin === client.host.url &&
        !url.pathname.startsWith("/auth/")
      ) {
        const cookies = await partition.cookies.get({ url: client.host.url });
        if (cookies.length) {
          await client.login(
            cookies.map((c) => c.name + "=" + c.value).join("; "),
          );
          finished = true;
          break;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 450));
    }
    if (!finished) throw Error("ยังไม่ได้เข้าสู่ระบบควบคุม STF");
  } finally {
    if (!window.isDestroyed()) window.destroy();
    await partition.clearStorageData();
  }
}
module.exports = { loginStf };
