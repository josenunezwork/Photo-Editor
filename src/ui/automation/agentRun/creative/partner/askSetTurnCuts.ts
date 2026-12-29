import { cropMapPoint } from '@/tools/cropOutput';

type Pixels = Readonly<{ width: number; height: number; data: Uint8Array }>;
type Box = Readonly<{ x: number; y: number; width: number; height: number }>;
type Frame = Readonly<{ x: number; y: number; width: number; height: number; angle?: number; tip?: number }>;

const EDGE = 160;
/** The most of the photo's border a thing may take up before it is ground, or a scene. */
const SHORT = 0.15;
/** How far a color must step to be an edge: a firm one, and a gentle one that parts a pale thing from pale ground. */
const FIRM = 26, GENTLE = 18;

const isBorder = (at: number, width: number, height: number) => at < width || at >= width * (height - 1) || at % width === 0 || at % width === width - 1;

/** A small copy with its light evened, so the edges of a dim photo count as much as those of a bright one. */
function smallCopy({ width, height, data }: Pixels): { readonly width: number; readonly height: number; readonly rgb: Float32Array } | null {
  const scale = Math.min(1, EDGE / Math.max(width, height));
  const w = Math.round(width * scale), h = Math.round(height * scale);
  if (Math.min(w, h) < 32 || data.length !== width * height * 4) return null;
  const rgb = new Float32Array(w * h * 3), light = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor(y * height / h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * height / h));
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor(x * width / w), x1 = Math.max(x0 + 1, Math.floor((x + 1) * width / w));
      const at = y * w + x, count = (y1 - y0) * (x1 - x0);
      for (let sy = y0; sy < y1; sy += 1) for (let sx = x0; sx < x1; sx += 1) {
        const p = (sy * width + sx) * 4;
        for (let c = 0; c < 3; c += 1) rgb[at * 3 + c]! += data[p + c]! / count;
      }
      light[at] = Math.max(rgb[at * 3]!, rgb[at * 3 + 1]!, rgb[at * 3 + 2]!);
    }
  }
  const bright = light.slice().sort()[Math.floor(light.length * 0.95)]!;
  if (bright < 16) return null;
  for (let i = 0; i < rgb.length; i += 1) rgb[i] = rgb[i]! * 255 / bright;
  return { width: w, height: h, rgb };
}

/**
 * The thing a photo shows, on a small copy: what is left once the ground is grown inward from the photo's border up to
 * the first firm edge. A short stretch of border between two alike stretches is a thing that runs out of the photo (a
 * handle, a finger), so no ground starts there. Null when nothing stands apart: a busy scene, a product as pale as its paper.
 */
export function standingThing(photo: Pixels, edge: number): { readonly width: number; readonly height: number; readonly mask: Uint8Array } | null {
  const small = smallCopy(photo);
  if (!small) return null;
  const { width: w, height: h, rgb } = small;
  const apart = (a: number, b: number) => Math.hypot(rgb[a * 3]! - rgb[b * 3]!, rgb[a * 3 + 1]! - rgb[b * 3 + 1]!, rgb[a * 3 + 2]! - rgb[b * 3 + 2]!);
  /** The same ground with less light on it: every channel darker by about the same share. */
  const isShade = (dark: number, lit: number) => {
    const share = [0, 1, 2].map(c => rgb[dark * 3 + c]! / Math.max(1, rgb[lit * 3 + c]!));
    return Math.max(...share) < 1 && Math.max(...share) - Math.min(...share) < 0.12;
  };
  const firm = new Uint8Array(w * h), steep = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const across = apart(y * w + Math.max(0, x - 1), y * w + Math.min(w - 1, x + 1));
    const down = apart(Math.max(0, y - 1) * w + x, Math.min(h - 1, y + 1) * w + x);
    steep[y * w + x] = Math.hypot(across, down);
    if (steep[y * w + x]! > edge) firm[y * w + x] = 1;
  }
  const ring: number[] = [];
  for (let x = 0; x < w; x += 1) ring.push(x);
  for (let y = 1; y < h; y += 1) ring.push(y * w + w - 1);
  for (let x = w - 2; x >= 0; x -= 1) ring.push((h - 1) * w + x);
  for (let y = h - 2; y > 0; y -= 1) ring.push(y * w);
  // Fur, wood, a room: with firm edges all along the photo's border there is no ground to tell the thing from.
  const band = Math.round(Math.min(w, h) * 0.08);
  let rim = 0, rough = 0;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    if (x >= band && y >= band && x < w - band && y < h - band) continue;
    rim += 1;
    if (steep[y * w + x]! > GENTLE) rough += 1;
  }
  if (rough > rim * 0.3) return null;
  const start = ring.findIndex(at => firm[at]);
  const runs: number[][] = [];
  if (start < 0) runs.push(ring);
  else for (let i = 0, run: number[] | null = null; i < ring.length; i += 1) {
    const at = ring[(start + i) % ring.length]!;
    if (firm[at]) run = null;
    else if (run) run.push(at);
    else runs.push(run = [at]);
  }
  const ground = runs.filter((run, i) => {
    if (runs.length < 2 || run.length > ring.length * SHORT) return true;
    const before = runs[(i + runs.length - 1) % runs.length]!, after = runs[(i + 1) % runs.length]!;
    const near = before[before.length - 1]!, far = after[0]!;
    const middle = run[run.length >> 1]!;
    return !(apart(near, far) < 60 && apart(middle, near) > edge && apart(middle, far) > edge) || isShade(middle, near) || isShade(middle, far);
  });
  const reached = new Uint8Array(w * h);
  const queue = ground.flat();
  for (const at of queue) reached[at] = 1;
  const flood = (seen: Uint8Array, line: number[], open: (at: number) => boolean) => {
    for (let head = 0; head < line.length; head += 1) {
      const at = line[head]!, x = at % w;
      for (const next of [x > 0 ? at - 1 : -1, x < w - 1 ? at + 1 : -1, at - w, at + w]) {
        if (next < 0 || next >= w * h || seen[next] || !open(next)) continue;
        seen[next] = 1;
        line.push(next);
      }
    }
    return line;
  };
  flood(reached, queue, at => !firm[at]);
  // A lone edge in the ground (a table's rim, a hard shadow) is a line two or three wide: only what has a body stays.
  const body = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let whole = true;
    for (let dy = -2; dy <= 2 && whole; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
      const px = x + dx, py = y + dy;
      if (px >= 0 && py >= 0 && px < w && py < h && reached[py * w + px]) { whole = false; break; }
    }
    if (whole) body[y * w + x] = 1;
  }
  const seen = new Uint8Array(w * h);
  let best: number[] = [];
  for (let at = 0; at < body.length; at += 1) {
    if (!body[at] || seen[at]) continue;
    seen[at] = 1;
    const part = flood(seen, [at], next => body[next] === 1);
    const middle = part.some(p => Math.abs(p % w - w / 2) < w * 0.2 && Math.abs(Math.floor(p / w) - h / 2) < h * 0.2);
    if (middle && part.length > best.length) best = part;
  }
  if (best.length < w * h * 0.01 || best.length > w * h * 0.75) return null;
  // The body lost two all round; one comes back, the other was the edge's own blur.
  const mask = new Uint8Array(w * h);
  for (const at of best) for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
    const x = at % w + dx, y = Math.floor(at / w) + dy;
    if (x >= 0 && y >= 0 && x < w && y < h) mask[y * w + x] = 1;
  }
  return ring.filter(at => mask[at]).length > ring.length * SHORT ? null : { width: w, height: h, mask };
}

/**
 * Whether a turned frame, given in `size`, leaves part of the photo's thing outside; null when no thing stands apart.
 * A product already found (`product`, its box in `size`) settles it where the box can: inside whole, or with one whole
 * side outside. Otherwise the thing is looked for at a firm edge, and at a gentler one that sees a pale thing on pale
 * ground: where both see one, both must see it cut, since the gentler takes a shadow for part of the thing.
 * `wholeOnly` is for a photo that may show anything: a thing that already runs out of the photo (a beach with the dog on
 * it) was not whole before the turn, so it gives no answer.
 */
export function turnCutsThing(photo: Pixels, size: Readonly<{ width: number; height: number }>, frame: Frame, product: Box | null = null, wholeOnly = false): boolean | null {
  // Edges read from a small copy are a pixel or two loose at full size.
  const slack = Math.max(size.width, size.height) / 200;
  const outside = (x: number, y: number) => {
    const point = cropMapPoint({ x, y }, size, frame.angle ?? 0, frame.tip ?? 0);
    return [frame.x - point.x > slack, frame.y - point.y > slack, point.x - frame.x - frame.width > slack, point.y - frame.y - frame.height > slack];
  };
  // A box from edge to edge has taken the line between wall and table for part of the product.
  if (product && product.width < size.width * 0.97 && product.height < size.height * 0.97) {
    const { x, y, width, height } = product;
    const corners = [outside(x, y), outside(x + width, y), outside(x + width, y + height), outside(x, y + height)];
    if (!corners.some(corner => corner.includes(true))) return false;
    if (corners.some((corner, i) => corner.some((out, edge) => out && corners[(i + 1) % 4]![edge]))) return true;
  }
  const answers = [FIRM, GENTLE].map(edge => {
    const thing = standingThing(photo, edge);
    if (!thing || wholeOnly && thing.mask.some((on, at) => on && isBorder(at, thing.width, thing.height))) return null;
    let all = 0, lost = 0;
    for (let at = 0; at < thing.mask.length; at += 1) {
      if (!thing.mask[at]) continue;
      all += 1;
      if (outside((at % thing.width + 0.5) * size.width / thing.width, (Math.floor(at / thing.width) + 0.5) * size.height / thing.height).includes(true)) lost += 1;
    }
    return lost > Math.max(3, all * 0.002);
  }).filter(answer => answer !== null);
  return answers.length > 0 ? answers.every(Boolean) : null;
}
