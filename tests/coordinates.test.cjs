const test = require("node:test"),
  assert = require("node:assert/strict");
const { imageCoordinates } = require("../src/coordinates.ts");
test("all four corners and centre target source pixels through rotations and letterbox", () => {
  for (const [w, h] of [
    [100, 200],
    [200, 100],
  ])
    for (const rotation of [0, 90, 180, 270]) {
      const sideways = rotation % 180 !== 0,
        width = sideways ? h : w,
        height = sideways ? w : h;
      const rect = { left: 10, top: 20, width: width + 20, height };
      const point = (u, v) =>
        imageCoordinates(20 + u * width, 20 + v * height, rect, w, h, rotation);
      assert.equal(imageCoordinates(11, 22, rect, w, h, rotation), null);
      const corners = [
        [0, 0],
        [w - 1, 0],
        [w - 1, h - 1],
        [0, h - 1],
      ];
      for (const [i, uv] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ].entries()) {
        const [x, y] = corners[(i - rotation / 90 + 4) % 4];
        assert.deepEqual(point(...uv), { x, y });
      }
      assert.deepEqual(point(0.5, 0.5), { x: w / 2, y: h / 2 });
    }
});
