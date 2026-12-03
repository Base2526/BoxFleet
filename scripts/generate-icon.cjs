const fs = require("node:fs");
const path = require("node:path");
const { Resvg } = require("@resvg/resvg-js");

const assets = path.join(__dirname, "..", "assets");
const source = fs.readFileSync(path.join(assets, "boxfleet-icon.svg"));
const png = (size) => new Resvg(source, {
  fitTo: { mode: "width", value: size },
}).render().asPng();

fs.writeFileSync(path.join(assets, "boxfleet-icon.png"), png(512));

const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = sizes.map(png);
const directory = Buffer.alloc(6 + sizes.length * 16);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(sizes.length, 4);
let offset = directory.length;
for (let i = 0; i < sizes.length; i++) {
  const entry = 6 + i * 16;
  directory.writeUInt8(sizes[i] === 256 ? 0 : sizes[i], entry);
  directory.writeUInt8(sizes[i] === 256 ? 0 : sizes[i], entry + 1);
  directory.writeUInt8(0, entry + 2);
  directory.writeUInt8(0, entry + 3);
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(images[i].length, entry + 8);
  directory.writeUInt32LE(offset, entry + 12);
  offset += images[i].length;
}
fs.writeFileSync(path.join(assets, "boxfleet-icon.ico"), Buffer.concat([directory, ...images]));
console.log("Generated BoxFleet PNG and Windows ICO from assets/boxfleet-icon.svg");
