/* global window, document */
const labLogin = require("./stf-qa-login.cjs");
const { execFileSync } = require("node:child_process");
const { _electron } = require("playwright-core"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict");
(async () => {
  const { token } = JSON.parse(await fs.readFile(process.env.BOX_STF_QA_FILE));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "box-mixed-")),
    exe = process.argv[2];
  let app;
  try {
    app = await _electron.launch({
      executablePath: exe,
      args: ["--user-data-dir=" + dir],
      env: { ...process.env, BOX_PHONE_SIMULATOR: "" },
    });
    for (const [serial, name] of [
      ["emulator-5584", "BoxStfQA"],
      ["emulator-5586", "BoxStfQB"],
    ]) {
      assert.equal(
        execFileSync("adb", ["-s", serial, "emu", "avd", "name"], {
          encoding: "utf8",
        }).split(/\r?\n/)[0],
        name,
      );
    }
    const w = await app.firstWindow();
    await w.evaluate(() => window.boxPhone.refresh());
    await w.evaluate(
      (token) =>
        window.boxPhone.addHost({
          kind: "stf",
          name: "STF QA",
          url: "http://127.0.0.1:17101",
          token,
        }),
      token,
    );
    const deadline = Date.now() + 45000;
    for (;;) {
      const status = await w.evaluate(async () => {
        const s = await window.boxPhone.snapshot();
        return {
          ios: s.devices.some(
            (d) => d.platform === "iOS" && d.state === "device",
          ),
          adb: s.devices.some(
            (d) => d.hostId === "local" && d.serial === "emulator-5584",
          ),
          stf: s.devices.some((d) => d.providerName === "box-lab-linux"),
          errors: s.tools.errors,
        };
      });
      if (status.ios && status.adb && status.stf) break;
      if (Date.now() > deadline) throw Error(JSON.stringify(status));
      await new Promise((r) => setTimeout(r, 700));
    }
    const result = await w.evaluate(async () => {
      const api = window.boxPhone,
        s = await api.snapshot(),
        ios = s.devices.find(
          (d) => d.platform === "iOS" && d.state === "device",
        ),
        stf = s.devices.find((d) => d.providerName === "box-lab-linux"),
        local = s.devices.find(
          (d) => d.hostId === "local" && d.serial === "emulator-5584",
        );
      if (!ios || !stf || !local)
        throw Error("ต้องมี iPhone ที่จับคู่และ AVD ทดสอบจาก ADB และ STF");
      const groups = await api.setGroup({ name: "QA mixed" });
      const group = groups.find((g) => g.name === "QA mixed");
      for (const d of [ios, stf, local])
        await api.setDevice({ id: d.id, groupId: group.id });
      await api.linkRoutes([local.id, stf.id], stf.id);
      const peek = await api.preview({
        deviceIds: [ios.id, local.id, stf.id],
        action: { type: "home" },
      });
      const snap = await api.snapshot();
      return {
        at: new Date(),
        packaged: true,
        registry: snap.devices.length,
        commandReady: snap.devices.filter(
          (d) =>
            d.state === "device" &&
            !d.identityPending &&
            (!d.capabilities || d.capabilities.includes("home")),
        ).length,
        liveScreens: 0,
        ios: {
          model: ios.model,
          version: ios.systemVersion,
          capabilities: ios.capabilities,
        },
        sources: [...new Set(s.devices.map((d) => d.source))],
        mixedTargets: peek.map((p) => ({
          source: snap.devices.find((d) => d.id === p.id).source,
          home: p.steps[0].supported,
        })),
        directAliasPaused: snap.devices.find((d) => d.id === local.id)
          .identityPending,
        groupSize: snap.devices.filter((d) => d.groupId === group.id).length,
      };
    });
    assert.equal(result.groupSize, 3);
    assert(result.directAliasPaused);
    await w.locator("nav button").filter({ hasText: "จอรวม" }).click();
    await w.getByLabel("ค้นหาเครื่อง").fill("QA mixed");
    await w.waitForFunction(
      () => document.querySelectorAll(".phone-card").length === 3,
    );
    await w.getByLabel("ค้นหาเครื่อง").fill("Apple บน Mac");
    await w.locator(".phone-card .screen-button").first().click();
    await w.getByRole("dialog").waitFor();
    result.iosDetailsOpened = true;
    await w.getByRole("button", { name: "กลับจอรวม" }).click();
    await w.locator("nav button").filter({ hasText: "โฮสต์" }).click();
    await labLogin(app, w);
    result.macro = await w.evaluate(async () => {
      const api = window.boxPhone;
      const s = await api.snapshot();
      const a = s.devices.find(
        (d) =>
          d.source === "DeviceFarmer STF" &&
          d.serial === "host.docker.internal:5585",
      );
      const b = s.devices.find(
        (d) => d.source === "ADB ในเครื่องนี้" && d.serial === "emulator-5586",
      );
      const apple = s.devices.find((d) => d.platform === "iOS");
      const iosId = apple.id;
      const macro = (
        await api.saveMacro({
          name: "QA mixed macro",
          steps: [{ type: "home" }],
        })
      ).find((m) => m.name === "QA mixed macro");
      if (a.stfOwner) throw Error("unexpected prior reservation");
      await api.preview({ macroId: macro.id, deviceIds: [a.id, b.id, iosId] });
      if ((await api.snapshot()).devices.find((d) => d.id === a.id).stfOwner)
        throw Error("dry run reserved the device");
      await api.reserve(a.id, 5);
      try {
        const preview = await api.preview({
          macroId: macro.id,
          deviceIds: [a.id, b.id, iosId],
        });
        const targets = [a.id, b.id];
        if (
          preview.find((p) => p.id === iosId).steps[0].supported ||
          !targets.every(
            (id) => preview.find((p) => p.id === id).steps[0].supported,
          )
        )
          throw Error("unexpected capabilities");
        const j = await api.runMacro({ macroId: macro.id, deviceIds: targets });
        for (let i = 0; i < 160; i++) {
          const job = (await api.snapshot()).jobs.find((x) => x.id === j.id);
          if (job && job.state !== "running")
            return {
              dryRunLeftOwnershipUnchanged: true,
              version: job.action.version,
              iosHomeAvailable: false,
              registry: s.devices.length,
              commandReady: 2,
              liveScreens: 0,
              targets: job.targets.map((t) => ({
                id: t.deviceId,
                source: t.source,
                correlationId: t.correlationId,
                state: t.state,
              })),
            };
          await new Promise((r) => setTimeout(r, 100));
        }
        throw Error("mixed macro timeout");
      } finally {
        await api.reserve(a.id, 0);
      }
    });
    assert.equal(
      result.macro.targets.filter((x) => x.state === "succeeded").length,
      2,
    );
    await fs.writeFile(
      path.join(process.env.BOX_STF_EVIDENCE, "stf-mixed.json"),
      JSON.stringify(result, null, 2),
    );
    console.log(JSON.stringify(result));
  } finally {
    await app?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e.stack);
  process.exitCode = 1;
});
