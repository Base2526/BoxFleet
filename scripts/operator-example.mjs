// NODE_EXTRA_CA_CERTS=/path/ca.crt BOX_URL=https://host:4780 BOX_TOKEN=... node scripts/operator-example.mjs
const headers = {
  authorization: "Bearer " + process.env.BOX_TOKEN,
  "content-type": "application/json",
};
const get = async (path, body) => {
  const response = await fetch(new URL(path, process.env.BOX_URL), {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw Error("HTTP " + response.status);
  return response.json();
};
const devices = await get("/v1/devices");
if (devices.length)
  console.log(
    await get("/v1/preview", {
      deviceIds: [devices[0].id],
      action: { type: "home" },
    }),
  );
