/* global window */
// Uses an isolated simulator profile and runtime-only TLS credentials.
const assert = require("node:assert/strict");
const { _electron } = require("playwright-core");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "boxfleet-auth-ui-"));
  let app;
  try {
    const key = path.join(root, "tls.key");
    const cert = path.join(root, "tls.crt");
    const config = path.join(root, "operator.json");
    const output = path.join(root, "admin-export.json");
    const viewerToken = crypto.randomBytes(32).toString("hex");
    const adminToken = crypto.randomBytes(32).toString("hex");
    await promisify(execFile)(process.env.OPENSSL_PATH || "openssl", ["req", "-x509", "-nodes",
      "-newkey", "rsa:2048", "-keyout", key, "-out", cert, "-subj", "/CN=localhost", "-days", "1"],
    { windowsHide: true });
    const expires = new Date(Date.now() + 3600000).toISOString();
    await fs.writeFile(config, JSON.stringify({ bind: "127.0.0.1", port: 0, cert, key,
      accounts: [{ id: "viewer-fixture", role: "viewer", token: viewerToken, expires },
        { id: "admin-fixture", role: "admin", token: adminToken, expires }] }), { mode: 0o600 });
    const packaged = process.argv[2];
    app = await _electron.launch({ executablePath: packaged || require("electron"),
      args: [...(packaged ? [] : ["."]), "--user-data-dir=" + path.join(root, "profile")],
      env: { ...process.env, BOXFLEET_OPERATOR_CONFIG: config, BOXFLEET_SIMULATOR: "1",
        BOXFLEET_ALL_READY: "1" } });
    const page = await app.firstWindow();
    await page.getByRole("heading", { name: "เข้าสู่ BoxFleet" }).waitFor();
    await page.getByLabel("Token ของผู้ใช้").fill(viewerToken);
    await page.getByRole("button", { name: "เข้าสู่ระบบ" }).click();
    await page.getByRole("textbox", { name: "ค้นหาเครื่อง" }).fill("fixture-private-search");
    await page.getByRole("button", { name: "ตั้งค่า", exact: true }).click();
    await page.getByRole("tab", { name: "ข้อมูลและการสำรอง" }).click();
    const exportButton = page.getByRole("button", { name: "ส่งออก log วินิจฉัย" });
    await exportButton.waitFor();
    assert.equal(await exportButton.isDisabled(), true);
    assert.match(await exportButton.getAttribute("title"), /admin/);
    const denied = await page.evaluate(async () => {
      try { await window.boxFleet.exportDiagnosticLog(24); return "unexpected success"; }
      catch (error) { return String(error); }
    });
    assert.match(denied, /ไม่มีสิทธิ์/);
    assert.equal(await fs.stat(output).then(() => true, () => false), false);
    await page.getByRole("button", { name: "ออกจากระบบ" }).click({ noWaitAfter: true });
    await page.getByRole("heading", { name: "เข้าสู่ BoxFleet" }).waitFor();
    await page.getByLabel("Token ของผู้ใช้").fill(adminToken);
    await page.getByRole("button", { name: "เข้าสู่ระบบ" }).click();
    assert.equal(await page.getByRole("textbox", { name: "ค้นหาเครื่อง" }).inputValue(), "");
    await page.getByRole("button", { name: "ตั้งค่า", exact: true }).click();
    await page.getByRole("tab", { name: "ข้อมูลและการสำรอง" }).click();
    const adminExport = page.getByRole("button", { name: "ส่งออก log วินิจฉัย" });
    assert.equal(await adminExport.isEnabled(), true);
    await app.evaluate(({ dialog }, destination) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });
    }, output);
    await adminExport.click();
    await page.locator(".notice").getByText("ส่งออก log วินิจฉัยแล้ว").waitFor();
    const bundle = JSON.parse(await fs.readFile(output, "utf8"));
    assert.equal(bundle.schemaVersion, 1);
    assert(!JSON.stringify(bundle).includes(viewerToken));
    assert(!JSON.stringify(bundle).includes(adminToken));
    console.log("Electron simulator UI: viewer diagnostic export denied; admin export passed");
  } finally {
    if (app) await app.close().catch(() => {});
    const resolvedRoot = await fs.realpath(root);
    const resolvedTemp = await fs.realpath(os.tmpdir());
    if (path.dirname(resolvedRoot) === resolvedTemp && path.basename(resolvedRoot).startsWith("boxfleet-auth-ui-"))
      await fs.rm(resolvedRoot, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
