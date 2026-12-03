/* global window */
const { _electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");

async function check(executablePath) {
  assert.equal(process.platform, "darwin");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "box-window-profile-"));
  let application;
  try {
    const env = { ...process.env, BOX_PHONE_SIMULATOR: "2" };
    delete env.BOX_PHONE_OPERATOR_CONFIG;
    application = await _electron.launch({
      executablePath,
      args: ["--user-data-dir=" + dir],
      env,
    });
    const first = await application.firstWindow();
    const version = await application.evaluate(({ app, dialog }) => {
      globalThis.windowTestErrors = [];
      // Record the same main-process failure without leaving a modal open in an unattended test.
      process.on("uncaughtExceptionMonitor", (e) =>
        globalThis.windowTestErrors.push(e.message),
      );
      dialog.showErrorBox = (title, message) =>
        globalThis.windowTestErrors.push(title + " " + message);
      return app.getVersion();
    });
    let page = first;
    let cycles = 0;
    for (let i = 0; i < 3; i++) {
      await page.waitForFunction(() => !!window.boxPhone);
      const devices = await page.evaluate(
        async () => (await window.boxPhone.refresh()).devices.length,
      );
      assert.equal(devices, 2);
      await application.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].close(),
      );
      await new Promise((resolve) => setTimeout(resolve, i === 0 ? 5500 : 350));
      assert.equal(
        await application.evaluate(
          ({ BrowserWindow }) => BrowserWindow.getAllWindows().length,
        ),
        0,
      );
      if (await application.evaluate(() => globalThis.windowTestErrors.length))
        break;
      const reopened = application.waitForEvent("window");
      await application.evaluate(({ app }) => {
        app.emit("activate");
      });
      page = await reopened;
      await page.waitForFunction(() => !!window.boxPhone);
      await page.evaluate(() => {
        window.windowTestUpdated = false;
        window.boxPhone.onUpdate((s) => {
          window.windowTestUpdated = s.devices.length === 2;
        });
        return window.boxPhone.refresh();
      });
      await page.waitForFunction(() => window.windowTestUpdated, null, {
        timeout: 8000,
      });
      cycles++;
    }
    const errors = await application.evaluate(
      () => globalThis.windowTestErrors,
    );
    const report = {
      version,
      darwinKernel: os.release(),
      cycles,
      simulatedDevices: 2,
      errors: errors.map((e) => e.split("\n")[0]),
    };
    console.log(JSON.stringify(report));
    assert.deepEqual(errors, []);
    assert.equal(cycles, 3);
  } finally {
    try {
      await application?.close();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
}
check(process.argv[2]).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
