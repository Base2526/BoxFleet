/* global window */
const { _electron } = require("playwright-core");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { once } = require("node:events");
const assert = require("node:assert/strict");

async function main() {
  const executablePath = process.argv[2];
  if (!executablePath) throw Error("ระบุพาธ executable ภายในแพ็กเกจ");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "box-access-"));
  const cert = path.join(dir, "tls.pem"),
    key = path.join(dir, "tls.key"),
    cfg = path.join(dir, "operator.json");
  const agentsToken = crypto.randomBytes(32).toString("hex");
  const accounts = ["viewer", "operator", "admin"].map((role) => ({
    id: "qa-" + role,
    role,
    token: crypto.randomBytes(32).toString("hex"),
    expires: new Date(Date.now() + 300000).toISOString(),
  }));
  let child, app;
  try {
    const conf = path.join(dir, "openssl.cnf");
    await fs.writeFile(
      conf,
      "[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=127.0.0.1\n[ext]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:true\n",
    );
    await promisify(execFile)("openssl", [
      "req",
      "-x509",
      "-nodes",
      "-newkey",
      "rsa:2048",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "1",
      "-config",
      conf,
    ]);
    const port = await require("./qa-operator.cjs").testPort();
    await fs.writeFile(
      cfg,
      JSON.stringify({ bind: "127.0.0.1", port, cert, key, accounts }),
      { mode: 0o600 },
    );
    child = spawn(process.execPath, ["backend/agent-server.cjs"], {
      env: {
        ...process.env,
        BOX_PHONE_AGENT_TOKEN: agentsToken,
        BOX_PHONE_AGENT_BIND: "127.0.0.1",
        BOX_PHONE_AGENT_PORT: "0",
        BOX_PHONE_TLS_CERT: cert,
        BOX_PHONE_TLS_KEY: key,
        BOX_PHONE_SIMULATOR: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const [line] = await once(child.stdout, "data");
    const url = String(line).match(/https:\/\/127\.0\.0\.1:\d+/)[0];
    app = await _electron.launch({
      executablePath,
      args: ["--user-data-dir=" + dir],
      env: {
        ...process.env,
        BOX_PHONE_OPERATOR_CONFIG: cfg,
        BOX_PHONE_SIMULATOR: "1",
        NODE_EXTRA_CA_CERTS: cert,
      },
    });
    const w = await app.firstWindow();
    await w.getByRole("heading", { name: "เข้าสู่ Box Phone" }).waitFor();
    const login = (role) =>
      w.evaluate(
        (token) => window.boxPhone.login(token),
        accounts.find((a) => a.role === role).token,
      );
    await assert.rejects(
      w.evaluate(() => window.boxPhone.snapshot()),
      /เข้าสู่ระบบ/,
    );
    await login("admin");
    await w.evaluate((v) => window.boxPhone.addHost(v), {
      name: "agent-tls",
      url,
      token: agentsToken,
    });
    const target = await w.evaluate(
      async () =>
        (await window.boxPhone.snapshot()).devices.find(
          (d) => d.hostId !== "local",
        ).id,
    );
    const macros = await w.evaluate(() =>
      window.boxPhone.saveMacro({ name: "QA", steps: [{ type: "home" }] }),
    );
    await login("viewer");
    for (const op of [
      "action",
      "batch",
      "runMacro",
      "reserve",
      "helperInstall",
      "setSettings",
    ]) {
      await assert.rejects(
        w.evaluate(
          ({ op, target, id }) => {
            const api = window.boxPhone;
            if (op === "action")
              return api.action({ deviceId: target, action: { type: "home" } });
            if (op === "batch")
              return api.batch({
                deviceIds: [target],
                action: { type: "home" },
              });
            if (op === "runMacro")
              return api.runMacro({ macroId: id, deviceIds: [target] });
            if (op === "reserve") return api.reserve(target, 1);
            if (op === "helperInstall") return api.helperInstall(target);
            return api.setSettings({ theme: "light" });
          },
          { op, target, id: macros[0].id },
        ),
        /ไม่มีสิทธิ์/,
      );
    }
    await login("operator");
    await w.evaluate((id) => window.boxPhone.reserve(id, 5), target);
    await w.evaluate(
      (id) =>
        window.boxPhone.action({ deviceId: id, action: { type: "home" } }),
      target,
    );
    const independent = {
      port,
      cert,
      token: accounts.find((a) => a.role === "admin").token,
    };
    const viewerPreview = await require("./qa-operator.cjs").operatorRequest(
      { ...independent, token: accounts[0].token },
      "/v1/preview",
      { deviceIds: [target], action: { type: "home" } },
    );
    assert.equal(viewerPreview.status, 200);
    assert.equal(viewerPreview.body[0].steps[0].supported, false);
    const res = await require("./qa-operator.cjs").operatorRequest(
      independent,
      "/v1/reserve",
      { deviceId: target, minutes: 1 },
    );
    assert.equal(res.status, 403);
    assert.match(res.body.error, /จอง/);
    await login("admin");
    await w.evaluate(
      (id) =>
        window.boxPhone.action({ deviceId: id, action: { type: "home" } }),
      target,
    );
    const audit = await w.evaluate(
      async () => (await window.boxPhone.snapshot()).audit,
    );
    assert.equal(
      audit.filter((a) => a.state === "succeeded" && a.actor === "qa-operator")
        .length,
      1,
    );
    const result = {
      at: new Date(),
      packaged: true,
      agentTransport: "HTTPS",
      noSessionDenied: true,
      viewerDenied: [
        "action",
        "batch",
        "runMacro",
        "reserve",
        "helperInstall",
        "setSettings",
      ],
      operatorRemoteHome: true,
      reservationBlockedOtherAdmin: true,
      logoutReleasedRemoteLease: true,
      viewerPreviewDeniedInput: true,
    };
    await fs.writeFile(
      process.env.BOX_ROLE_EVIDENCE || "docs/access-results.json",
      JSON.stringify(result, null, 2),
    );
    console.log("ผ่านการตรวจสิทธิ์จากแพ็กเกจและ Agent HTTPS");
  } finally {
    await app?.close();
    child?.kill();
    await fs.rm(dir, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
