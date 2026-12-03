const https = require("node:https"),
  fs = require("node:fs"),
  net = require("node:net"),
  { once } = require("node:events");
async function testPort() {
  const s = net.createServer();
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  const port = s.address().port;
  await new Promise((r) => s.close(r));
  return port;
}
function operatorRequest({ port, cert, token, servername }, route, input) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: "127.0.0.1",
        port,
        ca: fs.readFileSync(cert),
        servername,
        method: "POST",
        path: route,
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            body: JSON.parse(Buffer.concat(chunks)),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify(input));
  });
}
module.exports = { testPort, operatorRequest };
