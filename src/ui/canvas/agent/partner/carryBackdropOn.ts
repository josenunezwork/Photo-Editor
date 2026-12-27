type Size = Readonly<{ width: number; height: number }>;
type Frame = Readonly<{ x: number; y: number; width: number; height: number }>;

/** One edge of the photo as a line of colors, a little into the photo and smoothed along the edge, so no grain or speck is drawn out. */
function edgeLine(rgba: Uint8Array, start: number, along: number, inward: number, length: number, depth: number, reach: number): Float32Array {
  const raw = new Float64Array((length + 1) * 3), line = new Float32Array(length * 3);
  for (let i = 0; i < length; i += 1) for (let c = 0; c < 3; c += 1) {
    let sum = 0;
    for (let d = 0; d < depth; d += 1) sum += rgba[(start + i * along + d * inward) * 4 + c]!;
    raw[(i + 1) * 3 + c] = raw[i * 3 + c]! + sum / depth;
  }
  for (let i = 0; i < length; i += 1) {
    const from = Math.max(0, i - reach), to = Math.min(length, i + reach + 1);
    for (let c = 0; c < 3; c += 1) line[i * 3 + c] = (raw[to * 3 + c]! - raw[from * 3 + c]!) / (to - from);
  }
  return line;
}

/**
 * The photo in a frame that reaches past it. Its own backdrop goes on outside, from the color at the nearest edge to the
 * backdrop's middle color, so a shadow that meets the edge fades out instead of ending. No pixel of the photo changes.
 */
export function carryBackdropOn(rgba: Uint8Array, { width, height }: Size, frame: Frame): Uint8Array {
  const out = new Uint8Array(frame.width * frame.height * 4), short = Math.min(width, height);
  const depth = Math.max(1, Math.round(short * 0.006)), reach = Math.max(1, Math.round(short * 0.02));
  // Where the frame ends sooner, the shadow has faded out by then.
  const margin = Math.max(-frame.x, -frame.y, frame.x + frame.width - width, frame.y + frame.height - height), fade = Math.max(1, Math.min(short * 0.14, Math.max(short * 0.05, margin * 0.8)));
  const top = edgeLine(rgba, 0, 1, width, width, depth, reach), bottom = edgeLine(rgba, (height - 1) * width, 1, -width, width, depth, reach);
  const left = edgeLine(rgba, 0, width, 1, height, depth, reach), right = edgeLine(rgba, width - 1, width, -1, height, depth, reach);
  const middle = [0, 1, 2].map(c => {
    const all = [top, bottom, left, right].flatMap(line => Array.from({ length: 64 }, (_, i) => line[Math.floor(i * (line.length / 3) / 64) * 3 + c]!)).sort((a, b) => a - b);
    return all[all.length >> 1]!;
  });
  for (let y = 0; y < frame.height; y += 1) {
    const py = frame.y + y, cy = Math.max(0, Math.min(height - 1, py)), row = y * frame.width * 4;
    const x0 = Math.max(0, -frame.x), x1 = Math.min(frame.width, width - frame.x);
    if (py === cy && x1 > x0) out.set(rgba.subarray((cy * width + frame.x + x0) * 4, (cy * width + frame.x + x1) * 4), row + x0 * 4);
    for (let x = 0; x < frame.width; x += 1) {
      if (py === cy && x >= x0 && x < x1) { x = x1 - 1; continue; }
      const px = frame.x + x, cx = Math.max(0, Math.min(width - 1, px));
      const side = px < 0 ? left : right, level = py < 0 ? top : bottom, dx = Math.abs(px - cx), dy = Math.abs(py - cy);
      const away = Math.min(1, Math.hypot(dx, dy) / fade), toMiddle = away * away * (3 - 2 * away), bySide = dx + dy ? dx / (dx + dy) : 0;
      // Half a step of scatter keeps the fade from showing as bands.
      const scatter = ((Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0) % 256 / 256, p = row + x * 4;
      for (let c = 0; c < 3; c += 1) {
        const edge = bySide * side[cy * 3 + c]! + (1 - bySide) * level[cx * 3 + c]!;
        out[p + c] = Math.min(255, Math.floor(edge + (middle[c]! - edge) * toMiddle + scatter));
      }
      out[p + 3] = 255;
    }
  }
  return out;
}
