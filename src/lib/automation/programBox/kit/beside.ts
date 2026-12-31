/** How near each pixel lies to one that is sure. */

/** 1 within so many pixels of a sure one, 0 from twice as far on: elsewhere it is shade or a gleam that looks like a mixture. */
const BESIDE = 250;
/** The rim of a thing is wider: light runs round it. */
export const RIM = 90;
export function besideOf(isSure: Uint8Array, width: number, height: number, part = BESIDE): Float32Array {
  const reach = Math.max(2, Math.round(Math.max(width, height) / part)), far = new Uint16Array(isSure.length), out = new Float32Array(isSure.length);
  // From twice the reach on all is the same, so the steps are counted no farther.
  const most = Math.min(65_534, reach * 2), nearness = Float32Array.from({ length: most + 1 }, (_, steps) => Math.min(1, Math.max(0, 2 - steps / reach)));
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0, steps = most; x < width; x += 1, p += 1) {
    steps = isSure[p] ? 0 : steps < most ? steps + 1 : most;
    if (y > 0) { const above = far[p - width]! + 1; if (above < steps) steps = above; }
    far[p] = steps;
  }
  for (let y = height - 1, p = far.length - 1; y >= 0; y -= 1) for (let x = width - 1, steps = most; x >= 0; x -= 1, p -= 1) {
    const own = far[p]!;
    steps = steps + 1 < own ? steps + 1 : own;
    if (y < height - 1) { const below = far[p + width]! + 1; if (below < steps) steps = below; }
    far[p] = steps; out[p] = nearness[steps]!;
  }
  return out;
}
