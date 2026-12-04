// Capability declarations are conservative until each app is exercised on an authorized real device.
// No platform-specific selector or coordinate is trusted by this release.
const names = ["facebook", "instagram", "tiktok", "shopee"];
const adapters = Object.freeze(Object.fromEntries(names.map((platform) => [platform, Object.freeze({
  automaticOpen: false,
  automaticTargetVerification: false,
  automaticPlaybackVerification: false,
  automaticCompletion: false,
  operatorObservation: true,
  frameChangeSample: true,
  reason: "ยังไม่มีหลักฐานตรวจรับหน้าจอแอปนี้บนเครื่องจริง",
})])));
module.exports = { adapters };
