interface Photo { readonly width: number; readonly height: number; readonly rgba: Uint8Array | Uint8ClampedArray }

/** The longer side of the grids outlines are drawn on: the finder's, and the copy a person looks at. A cell is as large as the steps of an enlarged outline. */
export const FOUND_ON = 768, SHOWN_ON = 1536;
/** Points of an outline lie this many pixels apart, and places across it are read this far apart. */
const APART = 2, FINE = 0.5;
/** An outline this much smaller than the largest, or an opening, is not walked. */
const SMALL_PART = 0.02, SMALL_OPENING = 0.0008;
/** Share of the photo's rim that is white (every channel at least 245) on a white ground, where outlines are found by color at full size. */
const WHITE = 245, WHITE_RIM = 0.85;
/** What one half pixel to the side costs from point to point, against a clear edge's 1; two at once cost four times that, so the line has no nicks. */
const BEND = 0.2;
/** How far what speaks for a new line must outweigh what speaks against it for any of it to be taken: 0.6 to 1 on outlines with steps, 0.2 on one that ran beside its product. */
const SPEAKS_FOR = 0.5;
/** What half a pixel of plain ground taken in, or of plain product given up, costs against a clear edge's 1. */
const SIDES = 0.06;
/** The most of a thin part's width that one side of it gives up. */
const THIN = 0.06;
/** Points for each cell of the grid over which a stretch asks its surroundings whether it is hard: one shorter than about three cells is what they are. */
const AROUND = 6;
/** Difference in Lab over three pixels from which the photo has an edge of its own. */
const CLEAR = 7;
/** So near the old outline, in half pixels, a clear step of color says that the outline stood on an edge; and a color so far in Lab from the ground is no ground, and farther by so many times what the ground itself wavers: a rough cloth has specks of its own. */
const STOOD = 3, NO_GROUND = 12, WAVERS = 2.5;
/** A cut-out that fades over more than this many cells of its grid, and pixels more, is soft there by its own account and not because it was enlarged. */
const FADES = 1.3, FADES_MORE = 1;
/** A stretch the cut-out calls soft is drawn hard only where a hard line explains the photo's colors this much better than the cut-out does. */
const HARD_FITS = 0.7;
/** A cut-out that covers less than this well inside its edge lets the ground through there: glass, gauze. One that covers more than the rest of it as far outside as the line reaches fades on beyond it, and a line would leave a gap in it. */
const SOLID = 0.9;

/** A closed walk round one part or opening: x, y, x, y, along the sides of the pixels. `area` is negative for an opening. */
interface Ring { readonly points: Int32Array; readonly area: number }

/** The cover at a place, and none outside of the photo. */
const coverAt = (mask: Uint8Array, w: number, h: number, x: number, y: number): number => x < 0 || y < 0 || x >= w || y >= h ? 0 : mask[Math.floor(y) * w + Math.floor(x)]!;

/** Every ring round pixels of at least 128, with the inside on the right hand. */
function ringsOf(mask: Uint8Array, w: number, h: number): Ring[] {
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x]! >= 128;
  const seen = new Uint8Array(w * h), rings: Ring[] = [], words = mask.byteOffset % 4 ? null : new Uint32Array(mask.buffer, mask.byteOffset, mask.length >> 2);
  for (let sy = 0, p = 0; sy < h; sy++) for (let sx = 0; sx < w; sx++, p++) {
    // Four clear pixels at once: most of a photo is nothing.
    if (words && !(p & 3) && sx + 4 <= w && words[p >> 2] === 0) { sx += 3; p += 3; continue; }
    // Each ring has a topmost side that runs to the right along the upper side of an inside pixel, or to the left under a pixel above an opening.
    if (mask[p]! < 128 || (sy > 0 && mask[p - w]! >= 128) || seen[p]) continue;
    const points: number[] = [];
    let x = sx, y = sy, d = 0, twice = 0;
    do {
      if (d === 0) seen[y * w + x] = 1;
      points.push(x, y);
      const nx = x + (d === 0 ? 1 : d === 2 ? -1 : 0), ny = y + (d === 1 ? 1 : d === 3 ? -1 : 0);
      twice += x * ny - nx * y; x = nx; y = ny;
      // The two pixels ahead, left and right of the way.
      const left = d === 0 ? inside(x, y - 1) : d === 1 ? inside(x, y) : d === 2 ? inside(x - 1, y) : inside(x - 1, y - 1);
      const right = d === 0 ? inside(x, y) : d === 1 ? inside(x - 1, y) : d === 2 ? inside(x - 1, y - 1) : inside(x, y - 1);
      if (!right) d = (d + 1) % 4; else if (left) d = (d + 3) % 4;
    } while (x !== sx || y !== sy || d !== 0);
    rings.push({ points: Int32Array.from(points), area: twice / 2 });
  }
  return rings;
}

function smoothed(values: Float32Array, sigma: number): Float32Array {
  const n = values.length, r = Math.min(Math.ceil(sigma * 3), n - 1), out = new Float32Array(n), weight = Array.from({ length: r + 1 }, (_, k) => Math.exp(-k * k / (2 * sigma * sigma)));
  const all = weight.reduce((sum, v, k) => sum + (k ? 2 * v : v), 0);
  for (let i = 0; i < n; i++) {
    let sum = weight[0]! * values[i]!;
    for (let k = 1; k <= r; k++) sum += weight[k]! * (values[(i + k) % n]! + values[(i - k + n) % n]!);
    out[i] = sum / all;
  }
  return out;
}

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
/** As if every channel were darker by so many levels. */
const darkened = (by: number) => by ? LINEAR.map((_, v) => LINEAR[Math.max(0, v - by)]!) : LINEAR;
const root = (t: number) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;

/** Lab of the photo between its pixels. */
function readLab({ width: w, height: h, rgba }: Photo, linear: Float32Array, x: number, y: number, out: Float32Array, at: number): void {
  const u = Math.max(0, Math.min(w - 1.001, x - 0.5)), v = Math.max(0, Math.min(h - 1.001, y - 0.5)), x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0;
  const p = (y0 * w + x0) * 4, q = p + w * 4, k = (1 - fx) * (1 - fy), l = fx * (1 - fy), m = (1 - fx) * fy, n = fx * fy;
  const r = linear[rgba[p]!]! * k + linear[rgba[p + 4]!]! * l + linear[rgba[q]!]! * m + linear[rgba[q + 4]!]! * n;
  const g = linear[rgba[p + 1]!]! * k + linear[rgba[p + 5]!]! * l + linear[rgba[q + 1]!]! * m + linear[rgba[q + 5]!]! * n;
  const b = linear[rgba[p + 2]!]! * k + linear[rgba[p + 6]!]! * l + linear[rgba[q + 2]!]! * m + linear[rgba[q + 6]!]! * n;
  const X = root((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505), Y = root(0.2126 * r + 0.7152 * g + 0.0722 * b), Z = root((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089);
  out[at] = 116 * Y - 16; out[at + 1] = 500 * (X - Y); out[at + 2] = 200 * (Y - Z);
}

interface Line { readonly x: Float32Array; readonly y: Float32Array; /** How far the line counts, 0 to 1: not where the outline as it was is better, nor where the edge is a soft one. */ readonly counts: Float32Array }

/** The ring moved onto the photo's edge: each point at most `reach` along its normal, by the smoothest path along the strongest step of color. */
function onEdge(photo: Photo, linear: Float32Array, mask: Uint8Array, ring: Ring, reach: number, cell: number): Line {
  const { points } = ring, steps = points.length / 2, n = Math.max(24, Math.round(steps / APART)), px = new Float32Array(n), py = new Float32Array(n);
  for (let i = 0; i < n; i++) { const k = Math.floor(i * steps / n) * 2; px[i] = points[k]!; py[i] = points[k + 1]!; }
  // The steps of the coarse grid go; a corner this rounds is found again across the outline.
  const sigma = Math.min(n / 12, Math.max(3, cell * 1.6)), x = smoothed(px, sigma), y = smoothed(py, sigma);
  const nx = new Float32Array(n), ny = new Float32Array(n), m = Math.round(reach / FINE) * 2 + 1, mid = (m - 1) / 2;
  for (let i = 0; i < n; i++) {
    const a = (i + 3) % n, b = (i - 3 + n) % n, gx = x[a]! - x[b]!, gy = y[a]! - y[b]!, l = Math.hypot(gx, gy) || 1;
    nx[i] = gy / l; ny[i] = -gx / l;
  }
  // Read a little further than a point may move, for the colors on both sides of it.
  const deep = Math.round((4 + 3 * cell) / FINE), wide = m + 2 * deep, lab = new Float32Array(n * wide * 3);
  for (let i = 0; i < n; i++) for (let j = 0; j < wide; j++) readLab(photo, linear, x[i]! + nx[i]! * (j - mid - deep) * FINE, y[i]! + ny[i]! * (j - mid - deep) * FINE, lab, (i * wide + j) * 3);
  // The step of color over three pixels across (three half pixels to each side, of three numbers each), evened out with the two neighbors along the way.
  const step = new Float32Array(n * m);
  const across = (at: number) => lab[at + 9]! + lab[at + 6]! - lab[at - 9]! - lab[at - 6]!;
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    const a = ((i - 1 + n) % n * wide + deep + j) * 3, b = (i * wide + deep + j) * 3, d = ((i + 1) % n * wide + deep + j) * 3;
    let sum = 0;
    for (let c = 0; c < 3; c++) { const v = 0.25 * across(a + c) / 2 + 0.5 * across(b + c) / 2 + 0.25 * across(d + c) / 2; sum += v * v; }
    step[i * m + j] = Math.sqrt(sum);
  }
  const usual = Math.max(CLEAR, Float32Array.from(x, (_, i) => Math.max(...step.subarray(i * m, i * m + m))).sort()[Math.floor(n * 0.6)]!);
  // What a place of the line gives up must look like the ground beside the old outline, and what it takes like the product: the
  // strongest step can also be a stripe of the product's own, or the far side of a cable.
  const was = Int16Array.from(x, (_, i) => Math.max(0, Math.min(m - 1, Math.round(((px[i]! - x[i]!) * nx[i]! + (py[i]! - y[i]!) * ny[i]!) / FINE) + mid)));
  // How thick the thing is there, in half pixels: a slit no wider than a step of the grid does not end it.
  const thick = Float32Array.from(x, (_, i) => {
    let last = 0;
    for (let d = 2; d <= deep * 4 && d - last <= 2 * cell / FINE; d++) {
      if (coverAt(mask, photo.width, photo.height, px[i]! - nx[i]! * d * FINE, py[i]! - ny[i]! * d * FINE) >= 128) last = d;
    }
    return last;
  });
  const beside = (from: (i: number) => number, to: (i: number) => number) => [0, 1, 2].map(c => smoothed(Float32Array.from(x, (_, i) => {
    let sum = 0, count = 0;
    for (let j = Math.round(from(i)); j <= to(i); j++, count++) sum += lab[(i * wide + Math.max(0, Math.min(wide - 1, deep + was[i]! + j))) * 3 + c]!;
    return sum / Math.max(1, count);
  }), 4));
  // The product's color from deeper in than a strip of contact shadow that the old outline took along, and from the middle of a thin part.
  const product = beside(i => -Math.min(deep, thick[i]! * 0.65), i => -Math.min(deep * 0.6, thick[i]! * 0.35)), ground = beside(() => Math.round((1 + cell / 2) / FINE), () => Math.round((3 + cell) / FINE));
  const against = new Float32Array(n * m), votes = new Float32Array(n * m);
  for (let i = 0; i < n; i++) {
    const bright = Math.max(product[0]![i]!, ground[0]![i]!) + 5, dark = Math.min(product[0]![i]!, ground[0]![i]!) - 5;
    let wavers = 0, border = Infinity;
    const count = (to: number, from: number, way: 1 | -1) => {
      const at = (i * wide + deep + from) * 3, far = (side: Float32Array[]) => Math.hypot(lab[at]! - side[0]![i]!, lab[at + 1]! - side[1]![i]!, lab[at + 2]! - side[2]![i]!), a = far(product), b = far(ground);
      const like = Math.min(b > border ? -0.5 : 1, (a - b) / (a + b + 4));
      wavers += b;
      votes[i * m + to] = votes[i * m + from]! + way * like;
      // Lighter than both is a rim that catches light, and what is darker than both beyond the old outline is shadow.
      against[i * m + to] = against[i * m + from]! + way * (lab[at]! > bright ? Math.min(-0.5, like) : way > 0 && lab[at]! < dark ? Math.max(0.5, like) : like);
    };
    for (let j = was[i]! + 1; j < m; j++) count(j, j - 1, 1);
    // Where the outline already stands on a hard edge of the photo, what it gives up and is no ground is a border of the thing, however little it looks like the rest of it. How far the ground itself wavers was read on the way out.
    if (step.subarray(i * m, i * m + m).some((v, j) => v >= 2 * CLEAR && Math.abs(j - was[i]!) <= STOOD)) border = NO_GROUND + WAVERS * wavers / (m - was[i]!);
    for (let j = was[i]! - 1; j >= 0; j--) count(j, j + 1, -1);
  }
  // A step too faint to be an edge hardly counts: there the line runs smoothly along the old outline.
  const pull = (v: number) => v < CLEAR ? v * v / CLEAR : v;
  const cost = (i: number, j: number) => -Math.min(1.5, pull(step[i * m + j]!) / usual) + 0.1 * ((j - mid) / mid) ** 2 + SIDES * against[i * m + j]!
    + (thick[i]! < deep * 4 && was[i]! - j > thick[i]! * THIN ? 9 : 0);
  const costs = new Float64Array(n * m);
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) costs[i * m + j] = cost(i, j);
  // Walked twice round, so that the end meets the beginning.
  const came = new Int8Array(2 * n * m);
  let before = new Float32Array(m), now = new Float32Array(m);
  for (let j = 0; j < m; j++) before[j] = costs[j]!;
  for (let i = 1; i < 2 * n; i++) {
    for (let j = 0; j < m; j++) {
      let least = Infinity, from = 0;
      for (let k = -2; k <= 2; k++) { if (j + k < 0 || j + k >= m) continue; const v = before[j + k]! + BEND * k * k; if (v < least) { least = v; from = k; } }
      now[j] = least + costs[i % n * m + j]!; came[i * m + j] = from;
    }
    [before, now] = [now, before];
  }
  let j = before.indexOf(Math.min(...before));
  const off = new Float32Array(n), half = Math.floor(n / 2);
  for (let i = 2 * n - 1; i > 0; i--) {
    if (i >= half && i < half + n) off[i % n] = (j - mid) * FINE;
    j += came[i * m + j]!;
  }
  const even = smoothed(off, 1.5);
  // Hard or soft, stretch by stretch: hair, fur, blur and glass keep the cover they came with.
  const part = (v: number) => Math.max(0, Math.min(1, v)), cover = (i: number, j: number) => coverAt(mask, photo.width, photo.height, x[i]! + nx[i]! * (j - mid) * FINE, y[i]! + ny[i]! * (j - mid) * FINE) / 255;
  // `line` is below 0 where a hard line explains the photo's colors clearly better than the cut-out does.
  const [fade, line, within, beyond] = [0, 0, 0, 0].map(() => new Float32Array(n)) as [Float32Array, Float32Array, Float32Array, Float32Array];
  for (let i = 0; i < n; i++) {
    const [gl, ga, gb] = [ground[0]![i]!, ground[1]![i]!, ground[2]![i]!], [wl, wa, wb] = [product[0]![i]! - gl, product[1]![i]! - ga, product[2]![i]! - gb], long = wl * wl + wa * wa + wb * wb;
    for (let j = 0; j < m; j++) {
      const have = cover(i, j);
      fade[i] = fade[i]! + 4 * have * (1 - have) * FINE;
      // How much of the thing the photo's own color shows there. Where the two sides look alike it says nothing, and the cut-out is believed.
      if (long < CLEAR * CLEAR) continue;
      const at = (i * wide + deep + j) * 3, shows = part((wl * (lab[at]! - gl) + wa * (lab[at + 1]! - ga) + wb * (lab[at + 2]! - gb)) / long);
      line[i] = line[i]! + Math.abs(shows - part((mid - j) * FINE + even[i]! + 0.5)) - Math.abs(shows - have) * HARD_FITS;
    }
    within[i] = cover(i, Math.round(was[i]! - Math.min(m - 1 - mid + deep, thick[i]! * 0.5)));
    beyond[i] = (cover(i, m - 1) + cover(i, m - 1 + Math.round(cell / FINE))) / 2;
  }
  const [fades, hardFits, solid, left] = [fade, line, within, beyond].map(v => smoothed(v, 4)) as [Float32Array, Float32Array, Float32Array, Float32Array];
  const alone = fades.map((v, i) => v <= cell * FADES + FADES_MORE || solid[i]! >= SOLID && left[i]! <= 1 - SOLID && hardFits[i]! < 0 ? 1 : 0);
  const hard = smoothed(smoothed(alone, Math.min(n / 12, cell * AROUND)).map(v => v >= 0.5 ? 1 : 0), 4);
  // Where the colors still speak against the line the outline stays as it was, from one crossing of the two to the next.
  const is = off.map(v => Math.round(v / FINE) + mid), speaks = is.map((j, i) => -votes[i * m + j]!), said = smoothed(speaks, 4);
  // Only the hard stretches are asked: what lies across a soft one is neither side's color.
  let good = 0, all = 0;
  speaks.forEach((v, i) => { good += v * hard[i]!; all += Math.abs(v) * hard[i]!; });
  // Where the photo itself cuts the product off there is no edge to find.
  const cut = (i: number) => px[i]! < 1 || py[i]! < 1 || px[i]! > photo.width - 1 || py[i]! > photo.height - 1;
  const stays = Array.from(is, (_, i) => cut(i) || good < all * SPEAKS_FOR || said[i]! < 0), apart = (i: number) => Math.abs(is[i]! - was[i]!) > 1;
  for (const way of [1, n - 1]) for (let k = 0, i = 0; k < 2 * n; k++, i = (i + way) % n) if (stays[i] && apart(i) && apart((i + way) % n)) stays[(i + way) % n] = true;
  const counts = hard.map((v, i) => stays[i] ? 0 : v);
  for (let i = 0; i < n; i++) { x[i] = x[i]! + nx[i]! * even[i]!; y[i] = y[i]! + ny[i]! * even[i]!; }
  return { x, y, counts };
}

/** How much of each pixel lies inside the lines (0 to 255), openings taken out. */
function filled(lines: readonly { readonly x: Float32Array; readonly y: Float32Array }[], w: number, h: number): Uint8Array {
  const ROWS = 4, crossings: { at: number; way: number }[][] = Array.from({ length: h * ROWS }, () => []);
  for (const { x, y } of lines) for (let i = 0; i < x.length; i++) {
    const k = (i + 1) % x.length, down = y[k]! > y[i]!, [ax, ay, bx, by] = down ? [x[i]!, y[i]!, x[k]!, y[k]!] : [x[k]!, y[k]!, x[i]!, y[i]!];
    for (let r = Math.max(0, Math.ceil(ay * ROWS - 0.5)); r < h * ROWS && (r + 0.5) / ROWS < by; r++) crossings[r]!.push({ at: ax + (bx - ax) * ((r + 0.5) / ROWS - ay) / (by - ay), way: down ? 1 : -1 });
  }
  const out = new Uint8Array(w * h), row = new Float32Array(w), spans: number[][] = [[], [], [], []];
  for (let y = 0; y < h; y++) {
    let left = w, right = 0;
    for (let r = 0; r < ROWS; r++) {
      const line = crossings[y * ROWS + r]!.sort((a, b) => a.at - b.at), mine = spans[r]!;
      let turns = 0;
      mine.length = 0;
      for (let i = 0; i + 1 < line.length; i++) {
        turns += line[i]!.way;
        if (!turns) continue;
        const a = Math.max(0, line[i]!.at), b = Math.min(w, line[i + 1]!.at);
        if (a >= b) continue;
        mine.push(a, b); left = Math.min(left, Math.floor(a)); right = Math.max(right, Math.ceil(b));
      }
    }
    if (left >= right) continue;
    // What lies well inside of the thing in all four lines is full, and nobody need add it up.
    const full = new Map<number, number>();
    for (let i = 0; i < spans[0]!.length; i += 2) {
      let from = Math.ceil(spans[0]![i]!), end = Math.floor(spans[0]![i + 1]!);
      for (let r = 1; r < ROWS && from < end; r++) {
        const mine = spans[r]!, mid = (from + end) / 2;
        let k = 0;
        while (k < mine.length && !(mine[k]! <= mid && mine[k + 1]! >= mid)) k += 2;
        if (k < mine.length) { from = Math.max(from, Math.ceil(mine[k]!)); end = Math.min(end, Math.floor(mine[k + 1]!)); } else end = from;
      }
      if (end - from > 8) full.set(from, end);
    }
    row.fill(0, left, right);
    for (const mine of spans) for (let i = 0; i < mine.length; i += 2) {
      const a = mine[i]!, b = mine[i + 1]!;
      for (let x = Math.floor(a); x < b; x++) {
        const end = full.get(x);
        if (end) { x = end - 1; continue; }
        row[x] = row[x]! + Math.min(b, x + 1) - Math.max(a, x);
      }
    }
    for (let x = left; x < right; x++) {
      const end = full.get(x);
      if (end) { out.fill(255, y * w + x, y * w + end); x = end - 1; } else out[y * w + x] = Math.min(255, Math.round(row[x]! / ROWS * 255));
    }
  }
  return out;
}

/** Whether the photo's rim shows a ground to read: not a white one, and not the colors hidden under a photo's own clear pixels. */
function hasGround({ width: w, height: h, rgba }: Photo, darker: number): boolean {
  const rim = Math.max(3, Math.round(Math.min(w, h) * 0.03));
  let all = 0, white = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    if (Math.min(x, y, w - 1 - x, h - 1 - y) >= rim) { x = Math.max(x, w - rim - 2 & ~1); continue; }
    const p = (y * w + x) * 4;
    if (rgba[p + 3]! < 128) return false;
    all++; white += +(Math.min(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!) - darker >= WHITE);
  }
  return white < all * WHITE_RIM;
}

/**
 * The same outline drawn on the photo's own edge at full size, or null on a white ground and for a cut-out with its own transparency. Outlines are found on a small
 * grid, and enlarged they have steps, crumbs and bites. Which parts belong to the product does not change. Where the photo
 * shows no edge of its own the line only loses its steps, and where the colors on both sides speak against it, it stays.
 * Comes after `checkedOutlineAnswer`: a line that wavers where nothing shows an edge is a guess, and drawn evenly it would no
 * longer say so. `darker`: the photo is read as if it were so many levels darker, which draws the line beside a white ground too.
 */
export function outlineAtFullSize(photo: Photo, mask: Uint8Array, grid = FOUND_ON, darker = 0): Uint8Array | null {
  const { width: w, height: h } = photo;
  if (!hasGround(photo, darker)) return null;
  const cell = Math.max(1, Math.max(w, h) / grid), reach = Math.round(Math.max(5, Math.min(18, cell * 1.7 + 2))), rings = ringsOf(mask, w, h), linear = darkened(darker);
  const largest = rings.reduce((most, { area }) => Math.max(most, area), 0);
  const lines = rings.filter(({ area }) => area > 0 ? area >= largest * SMALL_PART : -area >= largest * SMALL_OPENING).map(ring => onEdge(photo, linear, mask, ring, reach, cell));
  if (!lines.length) return null;
  // Only pixels near a line are touched: `close` is 255 less how far the nearest point of all lines lies, and 0 where none is near.
  const drawn = filled(lines, w, h), trust = new Float32Array(w * h), close = new Uint8Array(w * h), near = reach + Math.ceil(cell), out = mask.slice(), touched: number[] = [];
  for (const { x, y, counts } of lines) for (let i = 0; i < x.length; i++) {
    const px = x[i]!, py = y[i]!, count = counts[i]!;
    for (let v = Math.max(0, Math.floor(py - near)); v <= Math.min(h - 1, py + near); v++) for (let u = Math.max(0, Math.floor(px - near)), k = v * w + u; u <= Math.min(w - 1, px + near); u++, k++) {
      // The nearest point of all lines speaks for a pixel.
      const a = u + 0.5 - px, b = v + 0.5 - py, was = 255 - close[k]!;
      let d = Math.sqrt(a * a + b * b) / near * 254;
      if (d > 254.001 || d > was + 0.001) continue;
      // Close to a whole number the last bit decides.
      if (Math.abs(d - Math.round(d)) < 1e-6) d = Math.hypot(a, b) / near * 254;
      if (d > 254 || d >= was) continue;
      if (was === 255) touched.push(k);
      close[k] = 255 - Math.floor(d); trust[k] = count;
    }
  }
  for (const k of touched) if (trust[k]) { const v = mask[k]!; out[k] = Math.round(v + (drawn[k]! - v) * trust[k]!); }
  return out;
}
