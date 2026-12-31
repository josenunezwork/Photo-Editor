/**
 * The thing in a box, told from what lies around it by color and edges alone (GrabCut, Rother et al. 2004): the ring
 * outside the box says what the ground looks like, the inside is sorted in rounds into ground and thing, and each round
 * cuts where the picture has its strongest edges. No model and no download. Meant for a small picture (`BOX_EDGE`).
 */
export interface SmallPicture { readonly width: number; readonly height: number; readonly data: Uint8Array }
export interface PixelBox { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** The long side of the picture it works at: enough for a handle, and a round takes a moment and no more. */
export const BOX_EDGE = 144;
/** The long side for the second look along the outline, and how many points of the small picture it may move it. */
export const OUTLINE_EDGE = 576;
const REACH = 2;
const ROUNDS = 4, KINDS_OF_COLOR = 5;
/** How much a cut through an even area costs; from the paper. */
const SMOOTH = 50;
/** Right, down-left, down, down-right; the arc back is 7 minus this one. */
const DX = [1, -1, 0, 1, -1, 0, 1, -1], DY = [0, 1, 1, 1, -1, -1, -1, 0];

interface Colors { readonly weight: number[]; readonly mean: Float64Array[]; readonly inverse: Float64Array[]; readonly norm: number[] }

/** Several clouds of color, by means that move to the points nearest to them. */
function learnColors(data: Uint8Array, points: readonly number[]): Colors {
  const color = (at: number, c: number) => data[at * 4 + c]!;
  const step = Math.max(1, Math.floor(points.length / KINDS_OF_COLOR)), sorted = [...points].sort((a, b) => color(a, 0) + 2 * color(a, 1) + color(a, 2) - color(b, 0) - 2 * color(b, 1) - color(b, 2));
  const centers = Array.from({ length: KINDS_OF_COLOR }, (_, k) => { const at = sorted[Math.min(sorted.length - 1, Math.floor((k + 0.5) * step))]!; return [color(at, 0), color(at, 1), color(at, 2)]; });
  const own = new Uint8Array(points.length);
  for (let round = 0; round < 6; round += 1) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    points.forEach((at, i) => {
      let best = 0, least = Infinity;
      centers.forEach((center, k) => { const far = (color(at, 0) - center[0]!) ** 2 + (color(at, 1) - center[1]!) ** 2 + (color(at, 2) - center[2]!) ** 2; if (far < least) { least = far; best = k; } });
      own[i] = best; const sum = sums[best]!; for (let c = 0; c < 3; c += 1) sum[c]! += color(at, c); sum[3]! += 1;
    });
    sums.forEach((sum, k) => { if (sum[3]! > 0) centers[k] = [sum[0]! / sum[3]!, sum[1]! / sum[3]!, sum[2]! / sum[3]!]; });
  }
  const result: { weight: number[]; mean: Float64Array[]; inverse: Float64Array[]; norm: number[] } = { weight: [], mean: [], inverse: [], norm: [] };
  centers.forEach((center, k) => {
    const s = new Float64Array(6); let n = 0;
    points.forEach((at, i) => {
      if (own[i] !== k) return;
      const [r, g, b] = [color(at, 0) - center[0]!, color(at, 1) - center[1]!, color(at, 2) - center[2]!];
      s[0]! += r * r; s[1]! += r * g; s[2]! += r * b; s[3]! += g * g; s[4]! += g * b; s[5]! += b * b; n += 1;
    });
    if (n < 4) return;
    // A little added to each spread, or an even wall would have none at all.
    const [a, d, e, f, g, h] = [s[0]! / n + 6, s[1]! / n, s[2]! / n, s[3]! / n + 6, s[4]! / n, s[5]! / n + 6];
    const det = a * (f * h - g * g) - d * (d * h - g * e) + e * (d * g - f * e);
    result.weight.push(n / points.length); result.mean.push(Float64Array.from(center)); result.norm.push(Math.log(n / points.length) - 0.5 * Math.log(Math.max(det, 1e-6)));
    result.inverse.push(Float64Array.of((f * h - g * g) / det, (e * g - d * h) / det, (d * g - e * f) / det, (a * h - e * e) / det, (d * e - a * g) / det, (a * f - d * d) / det));
  });
  return result;
}

/** How badly a color fits the clouds; small is good. */
function misfit(data: Uint8Array, at: number, { inverse, mean, norm }: Colors): number {
  let best = Infinity;
  for (let k = 0; k < mean.length; k += 1) {
    const m = mean[k]!, i = inverse[k]!, r = data[at * 4]! - m[0]!, g = data[at * 4 + 1]! - m[1]!, b = data[at * 4 + 2]! - m[2]!;
    best = Math.min(best, 0.5 * (r * r * i[0]! + 2 * r * g * i[1]! + 2 * r * b * i[2]! + g * g * i[3]! + 2 * g * b * i[4]! + b * b * i[5]!) - norm[k]!);
  }
  return best;
}

/** Least cut of the grid (Dinic): 1 for the points left on the side of the thing. `pull` is above 0 toward the thing. Both arrays are used up. */
function cut(width: number, height: number, pull: Float64Array, arcs: Float64Array): Uint8Array {
  const n = width * height, level = new Int32Array(n), next = new Uint8Array(n), queue = new Int32Array(n), path = new Int32Array(n), via = new Uint8Array(n);
  const step = DX.map((dx, d) => dx + DY[d]! * width), pulled: number[] = [];
  // Every other point only passes on.
  for (let at = 0; at < n; at += 1) if (pull[at]! > 1e-9) pulled.push(at);
  for (;;) {
    level.fill(-1);
    let head = 0, tail = 0, reaches = false;
    for (const at of pulled) if (pull[at]! > 1e-9) { level[at] = 0; queue[tail++] = at; }
    while (head < tail) {
      const at = queue[head++]!;
      if (pull[at]! < -1e-9) { reaches = true; continue; }
      for (let d = 0; d < 8; d += 1) if (arcs[at * 8 + d]! > 1e-9) { const to = at + step[d]!; if (level[to] === -1) { level[to] = level[at]! + 1; queue[tail++] = to; } }
    }
    if (!reaches) return Uint8Array.from(level, (value) => (value >= 0 ? 1 : 0));
    next.fill(0);
    for (const from of pulled) {
      while (level[from] === 0 && pull[from]! > 1e-9) {
        let at = from, depth = 0;
        while (pull[at]! >= -1e-9) {
          let went = false;
          for (; next[at]! < 8; next[at]! += 1) {
            const d = next[at]!, to = at + step[d]!;
            if (arcs[at * 8 + d]! > 1e-9 && level[to] === level[at]! + 1) { path[depth] = at; via[depth++] = d; at = to; went = true; break; }
          }
          if (went) continue;
          if (depth === 0) break;
          depth -= 1; at = path[depth]!; next[at]! += 1;
        }
        if (pull[at]! >= -1e-9) break;
        let flow = Math.min(pull[from]!, -pull[at]!);
        for (let i = 0; i < depth; i += 1) flow = Math.min(flow, arcs[path[i]! * 8 + via[i]!]!);
        for (let i = 0; i < depth; i += 1) { const a = path[i]!, d = via[i]!; arcs[a * 8 + d]! -= flow; arcs[(a + step[d]!) * 8 + 7 - d]! += flow; }
        pull[from]! -= flow; pull[at]! += flow;
      }
    }
  }
}

/** How strongly neighbors hold together, little where the picture has an edge; made anew for each cut, which uses it up. With `has` only pairs that touch such a point. */
function tie({ data, height, width }: SmallPicture, has?: (at: number) => boolean): () => Float64Array {
  const between = (a: number, b: number) => (data[a * 4]! - data[b * 4]!) ** 2 + (data[a * 4 + 1]! - data[b * 4 + 1]!) ** 2 + (data[a * 4 + 2]! - data[b * 4 + 2]!) ** 2;
  const eachPair = (visit: (at: number, to: number, d: number) => void) => {
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) for (let d = 0; d < 4; d += 1) {
      const tx = x + DX[d]!, ty = y + DY[d]!, at = y * width + x, to = ty * width + tx;
      if (tx >= 0 && tx < width && ty < height && (!has || has(at) || has(to))) visit(at, to, d);
    }
  };
  let sum = 0, pairs = 0;
  eachPair((at, to) => { sum += between(at, to); pairs += 1; });
  const sharpness = 1 / Math.max(1e-6, (2 * sum) / Math.max(1, pairs));
  return () => {
    const arcs = new Float64Array(width * height * 8);
    eachPair((at, to, d) => { const strength = (SMOOTH * Math.exp(-sharpness * between(at, to))) / Math.hypot(DX[d]!, DY[d]!); arcs[at * 8 + d] = strength; arcs[to * 8 + 7 - d] = strength; });
    return arcs;
  };
}

/** 1 where the thing is. `pause` lets a window draw between two rounds; the box in which programs run has no clock and gives none. Null when the box holds nothing that differs from the ground around it, or leaves no ground to compare with. */
export async function cutOutInBox(picture: SmallPicture, box: PixelBox, pause?: () => Promise<void>): Promise<Uint8Array | null> {
  const { data, height, width } = picture, n = width * height, inside = new Uint8Array(n);
  for (let y = Math.max(0, box.y); y < Math.min(height, box.y + box.height); y += 1) for (let x = Math.max(0, box.x); x < Math.min(width, box.x + box.width); x += 1) inside[y * width + x] = 1;
  const held = inside.reduce((sum, value) => sum + value, 0);
  if (held < 64 || n - held < 64) return null;
  const arcs = tie(picture);
  let thing: Uint8Array = inside;
  for (let round = 0; round < ROUNDS; round += 1) {
    const points: [number[], number[]] = [[], []];
    for (let at = 0; at < n; at += 1) points[thing[at] ? 1 : 0].push(at);
    if (points[1].length < 32) return null;
    const ground = learnColors(data, points[0]), own = learnColors(data, points[1]), pull = new Float64Array(n);
    for (let at = 0; at < n; at += 1) pull[at] = inside[at] ? misfit(data, at, ground) - misfit(data, at, own) : -1e6;
    const after = cut(width, height, pull, arcs()), isSame = after.every((value, at) => value === thing[at]);
    thing = after;
    await pause?.();
    if (isSame) break;
  }
  const found = thing.reduce((total, value) => total + value, 0);
  return found < held * 0.03 ? null : thing;
}

/** The same cut on a larger picture of the same view, made anew only along the outline: the steps of the small one go. */
export function sharpenCut(picture: SmallPicture, small: Uint8Array, smallWidth: number, smallHeight: number): Uint8Array {
  const { data, height, width } = picture, n = width * height, open = new Uint8Array(n), before = new Uint8Array(n), points: [number[], number[]] = [[], []];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = y * width + x, sx = Math.min(smallWidth - 1, Math.floor(((x + 0.5) * smallWidth) / width)), sy = Math.min(smallHeight - 1, Math.floor(((y + 0.5) * smallHeight) / height)), own = small[sy * smallWidth + sx]!;
    before[at] = own;
    for (let dy = -REACH; dy <= REACH && !open[at]; dy += 1) for (let dx = -REACH; dx <= REACH; dx += 1) {
      const nx = sx + dx, ny = sy + dy;
      if (nx >= 0 && nx < smallWidth && ny >= 0 && ny < smallHeight && small[ny * smallWidth + nx] !== own) { open[at] = 1; break; }
    }
    if (at % 3 === 0) points[own ? 1 : 0].push(at);
  }
  if (points[0].length < 32 || points[1].length < 32) return before;
  const ground = learnColors(data, points[0]), own = learnColors(data, points[1]), pull = new Float64Array(n);
  // What is certain only holds the ends of the outline: points without an open neighbor take no part.
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = y * width + x;
    if (open[at]) pull[at] = misfit(data, at, ground) - misfit(data, at, own);
    else if (DX.some((dx, d) => { const tx = x + dx, ty = y + DY[d]!; return tx >= 0 && tx < width && ty >= 0 && ty < height && open[ty * width + tx]; })) pull[at] = before[at] ? 1e6 : -1e6;
  }
  const after = cut(width, height, pull, tie(picture, (at) => open[at] === 1)());
  return before.map((value, at) => (open[at] ? after[at]! : value));
}
