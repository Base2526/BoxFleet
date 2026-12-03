function fields(row, keys) {
  return Object.fromEntries(
    keys.filter((key) => Object.hasOwn(row, key)).map((key) => [key, row[key]]),
  );
}
function diagnostics(snapshot) {
  return {
    generatedAt: new Date().toISOString(),
    hosts: snapshot.hosts.map((h) =>
      fields(h, ["id", "name", "state", "lastSeen"]),
    ),
    devices: snapshot.devices.map((d) =>
      fields(d, [
        "id",
        "serial",
        "hostId",
        "platform",
        "systemVersion",
        "state",
        "readAt",
        "lastSeen",
        "usbPath",
        "battery",
        "resolution",
        "storageFreeMb",
        "model",
      ]),
    ),
    jobs: snapshot.jobs.map((j) => ({
      id: j.id,
      state: j.state,
      type: j.action.type,
      targets: j.targets.map((t) =>
        fields(t, [
          "deviceId",
          "state",
          "correlationId",
          "sentAt",
          "finishedAt",
          "queueMs",
          "step",
        ]),
      ),
    })),
    events: snapshot.events.map((e) =>
      fields(e, ["id", "deviceId", "serial", "hostId", "from", "to", "at"]),
    ),
    audit: snapshot.audit.map((e) =>
      fields(e, [
        "actor",
        "at",
        "finishedAt",
        "type",
        "deviceId",
        "hostId",
        "correlationId",
        "state",
      ]),
    ),
    metrics: snapshot.metrics,
  };
}
module.exports = { diagnostics };
