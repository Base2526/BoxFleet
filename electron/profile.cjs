const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const LEGACY_PROFILES = ["box-phone-desktop", "Box Phone Desktop"];
const LEGACY_FILE = "box-phone-data.json";
const CURRENT_FILE = "boxfleet-data.json";

function removeTemporaryDirectory(parent, candidate) {
  const relative = path.relative(parent, candidate);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative))
    throw Error("Invalid profile migration path");
  fs.rmSync(candidate, { recursive: true, force: true });
}

function migrateProfile(userData) {
  const current = path.resolve(userData);
  if (path.basename(current).toLowerCase() !== "boxfleet") return false;
  const target = path.join(current, CURRENT_FILE);
  if (fs.existsSync(target)) return false;
  for (const legacyName of LEGACY_PROFILES) {
    const previous = path.join(path.dirname(current), legacyName);
    const source = path.join(previous, LEGACY_FILE);
    if (!fs.existsSync(source) || !fs.lstatSync(source).isFile()) continue;
    fs.mkdirSync(current, { recursive: true, mode: 0o700 });
    const previousStorage = path.join(previous, "Local Storage");
    const currentStorage = path.join(current, "Local Storage");
    if (fs.existsSync(previousStorage) && fs.lstatSync(previousStorage).isDirectory() &&
        !fs.existsSync(currentStorage)) {
      const temporary = path.join(current, `.local-storage-${crypto.randomUUID()}`);
      try {
        fs.cpSync(previousStorage, temporary, { recursive: true, filter: (entry) => {
          const info = fs.lstatSync(entry);
          return info.isFile() || info.isDirectory();
        } });
        fs.renameSync(temporary, currentStorage);
      } finally {
        if (fs.existsSync(temporary)) removeTemporaryDirectory(current, temporary);
      }
    }
    try {
      fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    } catch (error) {
      if (error.code === "EEXIST") return false;
      throw error;
    }
    const previousBackup = source + ".previous";
    if (fs.existsSync(previousBackup) && fs.lstatSync(previousBackup).isFile()) {
      try {
        fs.copyFileSync(previousBackup, target + ".previous", fs.constants.COPYFILE_EXCL);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
    }
    return true;
  }
  return false;
}

module.exports = { migrateProfile, CURRENT_FILE };
