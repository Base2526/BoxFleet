// Existing Agent and Desktop installations may still use BOX_PHONE_* settings.
function env(name, source = process.env) {
  return source[`BOXFLEET_${name}`] ?? source[`BOX_PHONE_${name}`];
}

module.exports = { env };
