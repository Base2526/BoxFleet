const test = require("node:test");
const assert = require("node:assert/strict");
const { DeviceAgent } = require("../backend/core.cjs");
const { SimProvider } = require("../backend/providers.cjs");
const { videoFilter } = require("../backend/media.cjs");

test("60 fps stays unavailable until a live connection has measured proof", async () => {
  assert.equal(videoFilter(60, 360), "scale=360:-2");
  assert.equal(videoFilter(20, 360), "fps=20,scale=360:-2");
  const agent = new DeviceAgent({ provider: new SimProvider(1) });
  try {
    await agent.refresh();
    const device = agent.devices[0];
    assert.equal(agent.media.supports60(device), false);
    assert.throws(() => agent.media.open(device.serial, { fps: 60 }, device.connectionId, device.transportId), /ยังไม่พิสูจน์/);
    await assert.rejects(agent.media.probe60(device.serial, device.connectionId, device.transportId), /Android จริง/);
    agent.media.proven60.set(device.serial, { connection: device.connectionId, transport: device.transportId, until: Date.now() + 1000 });
    assert.equal(agent.media.supports60(device), true);
    assert.equal(agent.media.supports60({ ...device, connectionId: "changed" }), false);
    assert.equal(agent.media.supports60({ ...device, transportId: "changed" }), false);
  } finally { agent.close(); }
});
