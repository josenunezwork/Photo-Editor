// The outline of a product that was found on a coarse grid, laid on the photo's own edge. Where product and backdrop have
// nearly the same tone (a sand-coloured vase before a beige wall) the edge is faint, and a pixel-by-pixel fit keeps the
// grid's steps there. So the outline is moved as one line: at each point it may shift a little in or out, it is drawn to
// the strongest change across it, and it costs to jump from one point to the next.

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** Distance between two points of the line, in pixels, and how far one may move in or out, in cells of the grid. */
const STEP = 2, REACH = 2.4;
/** Colour change that counts half as much as the strongest edge; a faint edge still beats none. */
const HALF_EDGE = 14;
/** Cost of one pixel of difference between neighbours, and of lying at the end of the reach. */
const JUMP = 0.12, FAR = 0.18;

/** The closed lines around `field` at 0.5, in grid coordinates, product on the right-hand side. */
function contours(field: Float32Array, w: number, h: number): number[][] {
  // Each crossing lies on a grid edge: edge 2i runs from cell i to the right, 2i + 1 down.
  const next = new Map<number, number>();
  for (let y = 0; y < h - 1; y += 1) for (let x = 0; x < w - 1; x += 1) {
    const i = y * w + x, a = field[i]! >= 0.5, b = field[i + 1]! >= 0.5, c = field[i + w + 1]! >= 0.5, d = field[i + w]! >= 0.5;
    const top = i * 2, right = (i + 1) * 2 + 1, bottom = (i + w) * 2, left = i * 2 + 1;
    // Walking round the square, product to nothing starts a piece and nothing to product ends it.
    const starts: number[] = [], ends: number[] = [];
    for (const [from, to, edge] of [[a, b, top], [b, c, right], [c, d, bottom], [d, a, left]] as const) if (from !== to) (from ? starts : ends).push(edge);
    if (starts.length === 2 && starts[0] === top) ends.reverse();
    starts.forEach((edge, k) => next.set(edge, ends[k]!));
  }
  const lines: number[][] = [];
  for (const first of [...next.keys()]) {
    if (!next.has(first)) continue;
    const line: number[] = [];
    for (let edge: number | undefined = first; edge !== undefined && next.has(edge);) {
      const i = edge >> 1, j = edge & 1 ? i + w : i + 1, t = (0.5 - field[i]!) / (field[j]! - field[i]!), x = i % w, y = (i - x) / w;
      line.push(x + (edge & 1 ? 0 : t), y + (edge & 1 ? t : 0));
      const to: number = next.get(edge)!;
      next.delete(edge);
      edge = to;
    }
    if (line.length >= 16) lines.push(line);
  }
  return lines;
}

/** `line` in points `step` apart. */
function evenly(line: readonly number[], step: number): Float64Array {
  const n = line.length / 2, along = new Float64Array(n + 1);
  for (let k = 0; k < n; k += 1) along[k + 1] = along[k]! + Math.hypot(line[(k + 1) % n * 2]! - line[k * 2]!, line[(k + 1) % n * 2 + 1]! - line[k * 2 + 1]!);
  const count = Math.max(8, Math.round(along[n]! / step)), out = new Float64Array(count * 2);
  for (let i = 0, k = 0; i < count; i += 1) {
    const at = i / count * along[n]!;
    while (along[k + 1]! < at) k += 1;
    const t = (at - along[k]!) / Math.max(1e-9, along[k + 1]! - along[k]!), a = k * 2, b = (k + 1) % n * 2;
    out[i * 2] = line[a]! * (1 - t) + line[b]! * t; out[i * 2 + 1] = line[a + 1]! * (1 - t) + line[b + 1]! * t;
  }
  return out;
}

/** The best shift of each of `count` points on a closed line, given the cost of every shift at every point. */
function bestShifts(cost: Float32Array, count: number, shifts: number): Int32Array {
  // Twice round, and the second half of it is read: by then the start no longer matters.
  const rounds = count * 2, from = new Int8Array(rounds * shifts);
  let sum = new Float32Array(shifts), last = new Float32Array(shifts);
  for (let k = 0; k < rounds; k += 1) {
    [last, sum] = [sum, last];
    for (let s = 0; s < shifts; s += 1) {
      let best = last[s]!, move = 0;
      for (let d = -2; d <= 2; d += 1) if (d && s + d >= 0 && s + d < shifts && last[s + d]! + Math.abs(d) * JUMP < best) { best = last[s + d]! + Math.abs(d) * JUMP; move = d; }
      sum[s] = best + cost[k % count * shifts + s]!; from[k * shifts + s] = move;
    }
  }
  const out = new Int32Array(count);
  let s = sum.indexOf(Math.min(...sum));
  for (let k = rounds - 1; k >= 0; k -= 1) { if (k < count + (count >> 1) && k >= count >> 1) out[k % count] = s; s += from[k * shifts + s]!; }
  return out;
}

/** Cells the grid is carried on past the photo where the product runs off it, so that its line closes out there. */
const BEYOND = 5;

/** `seed` with its outermost cells repeated around it, and nothing beyond those. */
function carriedOn(seed: Uint8Array, w: number, h: number): Uint8Array {
  const W = w + BEYOND * 2, H = h + BEYOND * 2, out = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y += 1) for (let x = 1; x < W - 1; x += 1) out[y * W + x] = seed[Math.max(0, Math.min(h - 1, y - BEYOND)) * w + Math.max(0, Math.min(w - 1, x - BEYOND))]!;
  return out;
}

/** `seed` (0 or 255, on a grid of `w` by `h`) at `photo`'s size, 0 to 255, its outline on the photo's edges; `halfEdge` is lower where only faint ones are to be had. */
export function fitSubjectOutline(seed: Uint8Array, gridWidth: number, gridHeight: number, { width, height, data }: Photo, halfEdge = HALF_EDGE): Uint8Array {
  const sx = width / gridWidth, sy = height / gridHeight;
  const runsOff = seed.some((v, i) => v > 0 && (i < gridWidth || i >= seed.length - gridWidth || i % gridWidth === 0 || i % gridWidth === gridWidth - 1)), beyond = runsOff ? BEYOND : 0;
  const w = gridWidth + beyond * 2, h = gridHeight + beyond * 2, field = Float32Array.from(runsOff ? carriedOn(seed, gridWidth, gridHeight) : seed, v => v / 255), cell = Math.max(sx, sy);
  for (let round = 0; round < 2; round += 1) {
    const from = field.slice();
    for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
      let sum = 0;
      for (let dy = -w; dy <= w; dy += w) for (let dx = -1; dx <= 1; dx += 1) sum += from[y * w + x + dy + dx]!;
      field[y * w + x] = sum / 9;
    }
  }
  const reach = Math.max(2, Math.round(cell * REACH)), shifts = reach * 2 + 1;
  // Mean colour of three by three pixels.
  const colour = (x: number, y: number, c: number): number => {
    const px = Math.max(1, Math.min(width - 2, Math.round(x))), py = Math.max(1, Math.min(height - 2, Math.round(y)));
    let sum = 0;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) sum += data[((py + dy) * width + px + dx) * 4 + c]!;
    return sum / 9;
  };
  const crossings: number[][] = Array.from({ length: height * 4 }, () => []);
  for (const line of contours(field, w, h)) {
    for (let k = 0; k < line.length; k += 2) { line[k] = (line[k]! - beyond + 0.5) * sx - 0.5; line[k + 1] = (line[k + 1]! - beyond + 0.5) * sy - 0.5; }
    const at = evenly(line, STEP), count = at.length / 2, normal = new Float64Array(count * 2), cost = new Float32Array(count * shifts), profile = new Float32Array((shifts + 4) * 3 * count);
    const wide = Math.max(2, Math.round(cell / STEP));
    for (let k = 0; k < count; k += 1) {
      const a = (k + count - wide % count) % count * 2, b = (k + wide) % count * 2, dx = at[b]! - at[a]!, dy = at[b + 1]! - at[a + 1]!, length = Math.max(1e-6, Math.hypot(dx, dy));
      normal[k * 2] = dy / length; normal[k * 2 + 1] = -dx / length;
      for (let s = 0; s < shifts + 4; s += 1) for (let c = 0; c < 3; c += 1) profile[(k * (shifts + 4) + s) * 3 + c] = colour(at[k * 2]! + normal[k * 2]! * (s - reach - 2), at[k * 2 + 1]! + normal[k * 2 + 1]! * (s - reach - 2), c);
    }
    for (let k = 0; k < count; k += 1) for (let s = 0; s < shifts; s += 1) {
      // The change across the line, read over five of its points: grain cancels out, an edge does not.
      let wide = 0, close = 0;
      for (let c = 0; c < 3; c += 1) {
        let sum = 0, inner = 0;
        for (let d = -2; d <= 2; d += 1) { const p = ((k + d + count) % count * (shifts + 4) + s) * 3 + c; sum += profile[p + 12]! - profile[p]!; inner += profile[p + 9]! - profile[p + 3]!; }
        wide += (sum / 5) ** 2; close += (inner / 5) ** 2;
      }
      // The closer pair alone would miss a soft edge, the wider one alone does not tell its middle.
      const change = (Math.sqrt(wide) + Math.sqrt(close)) / 2;
      cost[k * shifts + s] = FAR * ((s - reach) / reach) ** 2 - change / (change + halfEdge);
    }
    const best = bestShifts(cost, count, shifts), moved = new Float64Array(count * 2);
    for (let k = 0; k < count; k += 1) {
      let shift = 0;
      for (let d = -1; d <= 1; d += 1) shift += best[(k + d + count) % count]! - reach;
      moved[k * 2] = at[k * 2]! + normal[k * 2]! * shift / 3; moved[k * 2 + 1] = at[k * 2 + 1]! + normal[k * 2 + 1]! * shift / 3;
    }
    // Where it crosses each quarter row, for the filling below.
    for (let k = 0; k < count; k += 1) {
      const n = (k + 1) % count, xa = moved[k * 2]! + 0.5, ya = (moved[k * 2 + 1]! + 0.5) * 4, xb = moved[n * 2]! + 0.5, yb = (moved[n * 2 + 1]! + 0.5) * 4;
      for (let row = Math.max(0, Math.ceil(Math.min(ya, yb) - 0.5)); row + 0.5 < Math.max(ya, yb) && row < crossings.length; row += 1) crossings[row]!.push(xa + (xb - xa) * (row + 0.5 - ya) / (yb - ya));
    }
  }
  const sum = new Float32Array(width * height);
  crossings.forEach((row, r) => {
    row.sort((a, b) => a - b);
    for (let k = 0; k + 1 < row.length; k += 2) {
      const from = Math.max(0, row[k]!), to = Math.min(width, row[k + 1]!), base = (r >> 2) * width;
      for (let x = Math.floor(from); x < to; x += 1) sum[base + x]! += Math.min(x + 1, to) - Math.max(x, from);
    }
  });
  return Uint8Array.from(sum, v => Math.round(Math.min(1, v / 4) * 255));
}
