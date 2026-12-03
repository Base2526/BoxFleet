export function wheelSwipe(
  x: number,
  y: number,
  rotation: number,
  delta: number,
) {
  const shift = Math.sign(delta) * 0.25,
    clamp = (n: number) => Math.min(1, Math.max(0, n));
  return {
    type: "swipe",
    normalized: true,
    x,
    y,
    x2: clamp(x + (rotation === 90 ? -shift : rotation === 270 ? shift : 0)),
    y2: clamp(y + (rotation === 0 ? -shift : rotation === 180 ? shift : 0)),
    duration: 250,
  };
}
export function imageCoordinates(
  x: number,
  y: number,
  rect: { left: number; top: number; width: number; height: number },
  w: number,
  h: number,
  rotation: number,
) {
  if (w < 1 || h < 1 || rect.width <= 0 || rect.height <= 0) return null;
  const sideways = rotation % 180 !== 0;
  const displayW = sideways ? h : w,
    displayH = sideways ? w : h;
  const scale = Math.min(rect.width / displayW, rect.height / displayH);
  const u =
    (x - rect.left - (rect.width - displayW * scale) / 2) / (displayW * scale);
  const v =
    (y - rect.top - (rect.height - displayH * scale) / 2) / (displayH * scale);
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  const [a, b] =
    rotation === 90
      ? [v, 1 - u]
      : rotation === 180
        ? [1 - u, 1 - v]
        : rotation === 270
          ? [1 - v, u]
          : [u, v];
  return {
    x: Math.min(w - 1, Math.floor(a * w)),
    y: Math.min(h - 1, Math.floor(b * h)),
  };
}
