const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { JsonStore } = require("../backend/store.cjs");
const { env } = require("../backend/env.cjs");
const { migrateProfile, CURRENT_FILE } = require("../electron/profile.cjs");

function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "boxfleet-brand-test-"));
  return {
    root,
    cleanup() {
      assert.equal(path.dirname(root), os.tmpdir());
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test("legacy profile, navigation and previous backup migrate once without changing the original", () => {
  const { root, cleanup } = temporaryRoot();
  try {
    const oldDir = path.join(root, "box-phone-desktop");
    const newDir = path.join(root, "boxfleet");
    const oldFile = path.join(oldDir, "box-phone-data.json");
    const store = new JsonStore(oldFile);
    store.data.settings.theme = "light";
    store.data.groups.push({ id: "legacy-group", name: "QA" });
    store.save();
    fs.copyFileSync(oldFile, oldFile + ".previous");
    const storage = path.join(oldDir, "Local Storage", "leveldb");
    fs.mkdirSync(storage, { recursive: true });
    fs.writeFileSync(path.join(storage, "legacy-marker"), "box-nav=expanded");
    const original = fs.readFileSync(oldFile);

    assert.equal(migrateProfile(newDir), true);
    const migrated = new JsonStore(path.join(newDir, CURRENT_FILE));
    assert.equal(migrated.data.settings.theme, "light");
    assert.equal(migrated.data.groups[0].name, "QA");
    assert.equal(fs.readFileSync(path.join(newDir, "Local Storage", "leveldb", "legacy-marker"), "utf8"), "box-nav=expanded");
    assert.deepEqual(fs.readFileSync(path.join(newDir, CURRENT_FILE + ".previous")), original);
    assert.deepEqual(fs.readFileSync(oldFile), original);

    migrated.data.settings.theme = "dark";
    migrated.save();
    assert.equal(migrateProfile(newDir), false);
    assert.equal(new JsonStore(path.join(newDir, CURRENT_FILE)).data.settings.theme, "dark");
    assert.equal(new JsonStore(oldFile).data.settings.theme, "light");
  } finally { cleanup(); }
});

test("migration accepts the alternate old folder name and skips isolated QA profiles", () => {
  const { root, cleanup } = temporaryRoot();
  try {
    const oldFile = path.join(root, "Box Phone Desktop", "box-phone-data.json");
    const store = new JsonStore(oldFile);
    store.data.settings.thumbnailInterval = 7000;
    store.save();
    assert.equal(migrateProfile(path.join(root, "qa-profile")), false);
    assert.equal(migrateProfile(path.join(root, "boxfleet")), true);
    assert.equal(new JsonStore(path.join(root, "boxfleet", CURRENT_FILE)).data.settings.thumbnailInterval, 7000);
  } finally { cleanup(); }
});

test("migration keeps an existing recovery copy in the new profile", () => {
  const { root, cleanup } = temporaryRoot();
  try {
    const oldFile = path.join(root, "box-phone-desktop", "box-phone-data.json");
    new JsonStore(oldFile).save();
    fs.copyFileSync(oldFile, oldFile + ".previous");
    const newDir = path.join(root, "boxfleet");
    fs.mkdirSync(newDir);
    const recovery = path.join(newDir, CURRENT_FILE + ".previous");
    fs.writeFileSync(recovery, "existing recovery");
    assert.equal(migrateProfile(newDir), true);
    assert.equal(fs.readFileSync(recovery, "utf8"), "existing recovery");
  } finally { cleanup(); }
});

test("BoxFleet environment names take precedence while old Agent configuration remains readable", () => {
  assert.equal(env("SIMULATOR", { BOX_PHONE_SIMULATOR: "4" }), "4");
  assert.equal(env("SIMULATOR", { BOXFLEET_SIMULATOR: "6", BOX_PHONE_SIMULATOR: "4" }), "6");
  assert.equal(env("SIMULATOR", { BOXFLEET_SIMULATOR: "", BOX_PHONE_SIMULATOR: "4" }), "");
});

test("offline rows from the previous profile display the current Agent name", () => {
  const { root, cleanup } = temporaryRoot();
  let coordinator;
  try {
    const store = new JsonStore(path.join(root, "data.json"));
    store.data.devices.legacy = { hostId: "remote", serial: "OLD", source: "Box Phone Agent" };
    const { DeviceAgent, Coordinator } = require("../backend/core.cjs");
    const { SimProvider } = require("../backend/providers.cjs");
    coordinator = new Coordinator({ store, agent: new DeviceAgent({ provider: new SimProvider(0) }) });
    assert.equal(coordinator.devices()[0].source, "BoxFleet Agent");
    assert.equal(store.data.devices.legacy.source, "Box Phone Agent");
  } finally { coordinator?.close(); cleanup(); }
});

test("Windows installer keeps its upgrade identity while app metadata uses BoxFleet", () => {
  const pkg = require("../package.json");
  const { UUID } = require("builder-util-runtime");
  const oldGuid = UUID.v5("com.boxphone.desktop", UUID.parse("50e065bc-3134-11e6-9bab-38c9862bdaf3"));
  assert.equal(pkg.name, "boxfleet");
  assert.equal(pkg.build.productName, "BoxFleet");
  assert.equal(pkg.build.appId, "com.boxfleet.desktop");
  assert.equal(pkg.build.nsis.guid, oldGuid);
  assert.equal(pkg.build.win.icon, "assets/boxfleet-icon.ico");
  assert.ok(pkg.build.files.includes("assets/**/*"));
  const ico = fs.readFileSync(path.join(__dirname, "..", pkg.build.win.icon));
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 7);
  assert.equal(ico.readUInt8(6 + 6 * 16), 0); // 256px entry
  const png = fs.readFileSync(path.join(__dirname, "..", "assets", "boxfleet-icon.png"));
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
});
