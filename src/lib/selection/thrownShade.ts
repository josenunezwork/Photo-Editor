import { pieces, squareMost, toGrid } from './subjectAcrossSurfaces';

/**
 * A found thing without the shadow it throws. Color cannot tell the two apart: the shade on warm paper is warmer than the
 * paper, and a clay mug reddens the shade at its foot. How they end does. Shade goes over into the ground softly, and where
 * it meets the thing there is an edge; a sole, however dark, has its edge at the outside. So the ground and what is surely
 * thing each flow into the mark, over the smallest changes first, and meet along the strongest edge between them. What the
 * ground takes that way is shade if it is the ground, only darker, and if its outer line is much softer than its inner one.
 */

/** Longest side of the grid this is read on, and of the coarse one the ground is read on. */
const GRID = 960, COARSE = 120;
/** How far the ground is looked for from each place, along and up and down, as shares of the coarse grid; rounds in which darker places are left out; and by how much they are darker. */
const ALONG = 0.22, UPRIGHT = 0.05, ROUNDS = 4, DARKER = 0.045;
/** Shade takes light from every color: none may gain more than this. And how dark it gets at most. All as logarithms. */
const GAINS = 0.05, DARKEST = 1.9;
/** By how much the colors may differ in it: at all, for each step of darkness, and for each step more where the ground has that color itself. */
const TINT = 0.07, TINT_BY_DARK = 0.45, TINT_OF_GROUND = 0.5;
/** A ground is colored where a color lies so far off its mean; shade on it is no grayer than by so much, and so much more for each step of darkness, up to the darkness where the photo no longer tells. */
const COLORED = 0.12, GRAYER = 0.045, GRAYER_BY_DARK = 0.06, TELLS = 1.5;
/** Half the thickness of the thinnest shade taken off, and the least of it, in cells of the grid at its full size. */
const THIN = 1, LEAST = 150;
/** A cable in the shade: narrower than this many cells, of another tint by so much than what lies on both its sides, which is darker than the ground by so much, as logarithms; and the least of it in cells. */
const CABLE = 9, OTHER_TINT = 0.15, SHADED = 0.1, CABLE_LEAST = 600;
/** Least share of a patch that must read as shade, and how dark it is in the middle at least. */
const READS = 0.8, LEAST_DARK = 0.14;
/** Its outer line changes over four cells by no more than this share of how much darker than the ground it gets, and three quarters of it by no more than the next, and by so many levels at most, where a thing changes at once; and its inner one by so many levels, and so many times as much. */
const SOFT = 0.45, SOFT_MOSTLY = 0.55, HARD = 90, LEAST_SHARP = 10, SHARPER = 0.5;
/** How deep in a patch that cannot be shade a place is surely thing, in cells; how large such a patch is beside the largest, and all of them in the mark, at least; and how far off the mark the ground is sure, as a share of the photo. */
const DEEP = 8, SURE_PIECE = 0.15, LEAST_THING = 0.04, WELL_OFF = 0.03, THICK = 0.42, THICKER = 0.75;
/** A patch that may be shade or thing is worth a look by the person from this share of the mark on. */
const WORTH_A_LOOK = 0.03;
/** A piece that only shade held to the thing is smaller than this share of it. */
const CRUMB = 0.05;
/** Shade starts where the thing stands: a patch that ends higher than this share of the mark's height above its foot is none. */
const AT_FOOT = 0.3;
/** It lies flat: a strip that runs up the thing and is more than so many times as high as wide is the thing's own dark side. */
const UPRIGHT_STRIP = 6;
/** Shade lies beside a thing and has ground round it: a patch with less of that than this share of its line to the thing is a pale part of it. */
const GROUND_ROUND = 0.6;
/** How far from a patch the thin ends of it go too, and half the width of what is thin, in cells. */
const ENDS = 24, NARROW = 6;
/** Half the width of a thread of shade that is left along the line, in cells. */
const THREAD = 2;
/** Half the width of the widest bite that is looked for in the mark, as a share of the photo. */
const BITE = 0.045;
/** A patch that the redrawn edge brought in goes again where more than this share of it is shade. */
const SHADE_CAME = 0.3;
/** What a change that only darkens costs the ground, and one that lightens. */
const ONLY_DARKER = 0.15, LIGHTER = 1.5, RAMP = 0.55;
/** An edge that the ground does not cross at all, by that count. */
const NEVER = 16;

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
export interface WithoutShade { readonly alpha: Uint8Array; /** There may be more of it, or it may have been part of the thing. */ readonly doubtful: boolean }

const LINEAR = /* @__PURE__ */ Float32Array.from({ length: 256 }, (_, v) => Math.log(Math.max(0.0012, v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)));
const logOf = (level: number): number => LINEAR[Math.max(0, Math.min(255, Math.round(level)))]!;
const levelOf = (log: number): number => 255 * (1.055 * Math.exp(log / 2.4) - 0.055);
const quantile = (values: number[], share: number): number => values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))] ?? 0;

/** Mean over a box of the cells that `weight` counts, `rx` and `ry` to each side; `out` is NaN where there is none. */
function meanAround(plane: Float32Array, weight: Uint8Array, w: number, h: number, rx: number, ry: number): Float32Array {
  const sum = new Float64Array((w + 1) * (h + 1)), count = new Float64Array(sum.length), out = new Float32Array(plane.length), row = w + 1;
  for (let y = 0; y < h; y += 1) for (let x = 0, s = 0, k = 0; x < w; x += 1) {
    const i = y * w + x;
    if (weight[i]) { s += plane[i]!; k += 1; }
    sum[(y + 1) * row + x + 1] = sum[y * row + x + 1]! + s; count[(y + 1) * row + x + 1] = count[y * row + x + 1]! + k;
  }
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const l = Math.max(0, x - rx), r = Math.min(w, x + rx + 1), t = Math.max(0, y - ry) * row, f = Math.min(h, y + ry + 1) * row, k = count[f + r]! - count[t + r]! - count[f + l]! + count[t + l]!;
    out[y * w + x] = k > 0.5 ? (sum[f + r]! - sum[t + r]! - sum[f + l]! + sum[t + l]!) / k : NaN;
  }
  return out;
}

/** The logarithm of the ground's light at every cell of the grid, read from the lighter places round the mark; null where there is none. */
function groundUnder(rgb: Float32Array, mark: Uint8Array, w: number, h: number): ((i: number, c: number) => number) | null {
  const f = Math.max(1, Math.ceil(Math.max(w, h) / COARSE)), cw = Math.ceil(w / f), ch = Math.ceil(h / f), light = [0, 1, 2].map(() => new Float32Array(cw * ch)), held = new Uint16Array(cw * ch), count = new Uint16Array(cw * ch);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x, to = Math.floor(y / f) * cw + Math.floor(x / f);
    held[to]! += mark[i]!; count[to]! += 1;
    for (let c = 0; c < 3; c += 1) light[c]![to]! += rgb[i * 3 + c]!;
  }
  for (let i = 0; i < held.length; i += 1) for (let c = 0; c < 3; c += 1) light[c]![i] = logOf(light[c]![i]! / count[i]!);
  const free = Uint8Array.from(held, k => k ? 0 : 1), rx = Math.max(2, Math.round(Math.max(cw, ch) * ALONG)), ry = Math.max(1, Math.round(Math.max(cw, ch) * UPRIGHT));
  let ground: Float32Array[] = light;
  for (let round = 0; round <= ROUNDS; round += 1) {
    ground = light.map(plane => {
      // Where a wide thing leaves no ground beside it, that further off counts.
      let out: Float32Array = meanAround(plane, free, cw, ch, rx, ry);
      for (let more = 2; more <= 16 && out.some(Number.isNaN); more *= 2) { const wider = meanAround(plane, free, cw, ch, rx * more, ry * more); out = out.map((v, i) => Number.isNaN(v) ? wider[i]! : v); }
      return out;
    });
    if (ground.some(plane => plane.some(Number.isNaN))) return null;
    if (round < ROUNDS) for (let i = 0; i < free.length; i += 1) if (free[i] && light[1]![i]! < ground[1]![i]! - DARKER * (ROUNDS - round)) free[i] = 0;
  }
  return (i, c) => ground[c]![Math.floor(Math.floor(i / w) / f) * cw + Math.floor(i % w / f)]!;
}

/** The mean of three by three cells: grain is no edge. */
function calmed(rgb: Float32Array, w: number, h: number): Float32Array {
  const across = new Float32Array(rgb.length), out = new Float32Array(rgb.length), row = w * 3;
  for (let i = 0; i < rgb.length; i += 1) { const x = i % row; across[i] = (rgb[x < 3 ? i : i - 3]! + rgb[i]! + rgb[x >= row - 3 ? i : i + 3]!) / 3; }
  for (let i = 0; i < rgb.length; i += 1) out[i] = (across[i < row ? i : i - row]! + across[i]! + across[i >= row * (h - 1) ? i : i + row]!) / 3;
  return out;
}

/** Steps from each marked cell to the nearest one that is not, straight or slanting. */
function depthIn(mark: Uint8Array, w: number): Uint16Array {
  const depth = new Uint16Array(mark.length);
  for (let i = 0; i < mark.length; i += 1) { const x = i % w; if (mark[i]) depth[i] = i < w || !x || x === w - 1 ? 1 : 1 + Math.min(depth[i - 1]!, depth[i - w]!, depth[i - w - 1]!, depth[i - w + 1]!); }
  for (let i = mark.length - 1; i >= 0; i -= 1) { const x = i % w; if (depth[i]) depth[i] = i >= mark.length - w || !x || x === w - 1 ? 1 : Math.min(depth[i]!, 1 + Math.min(depth[i + 1]!, depth[i + w]!, depth[i + w + 1]!, depth[i + w - 1]!)); }
  return depth;
}

/** Null when there is none, so that what is right stays as it is, bit for bit. */
export function withoutThrownShade(alpha: Uint8Array, width: number, height: number, photo: Photo): WithoutShade | null {
  const { h, rgb: raw, w } = toGrid(photo, GRID), rgb = calmed(raw, w, h), n = w * h, cells = Math.max(w, h) / GRID, mark = new Uint8Array(n);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) mark[y * w + x] = alpha[Math.floor((y + 0.5) * height / h) * width + Math.floor((x + 0.5) * width / w)]! >= 128 ? 1 : 0;
  // Close by, the mark may lack a piece of the thing. Through such a bite the ground must not get in.
  const bite = Math.round(BITE * Math.max(w, h)), filled = squareMost(squareMost(mark, w, h, bite, 1), w, h, bite, 0), off = squareMost(mark, w, h, Math.max(4, Math.round(WELL_OFF * Math.max(w, h))), 1), readGround = groundUnder(rgb, off, w, h);
  if (!readGround) return null;
  // How the photo changes over four cells, and what in the mark may be shade.
  const step = new Uint8Array(n), shade = new Uint8Array(n), darker = new Uint8Array(n), closed = new Uint8Array(n), dark = new Float32Array(n);
  const away = Math.round(UPRIGHT * 2 * Math.max(w, h)) * w;
  let area = 0, top = h, foot = 0;
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) {
    const i = y * w + x;
    let across = 0, down = 0;
    for (let c = 0; c < 3; c += 1) {
      across += (rgb[(i + 2) * 3 + c]! + rgb[(i + 1) * 3 + c]! - rgb[(i - 1) * 3 + c]! - rgb[(i - 2) * 3 + c]!) ** 2;
      down += (rgb[(i + w * 2) * 3 + c]! + rgb[(i + w) * 3 + c]! - rgb[(i - w) * 3 + c]! - rgb[(i - w * 2) * 3 + c]!) ** 2;
    }
    step[i] = Math.min(255, Math.sqrt(across + down) / 2);
    if (!off[i]) continue;
    if (mark[i]) { area += 1; top = Math.min(top, y); foot = y; }
    const g = [readGround(i, 0), readGround(i, 1), readGround(i, 2)] as const, less = [logOf(rgb[i * 3]!) - g[0], logOf(rgb[i * 3 + 1]!) - g[1], logOf(rgb[i * 3 + 2]!) - g[2]] as const, mean = (less[0] + less[1] + less[2]) / 3, middle = (g[0] + g[1] + g[2]) / 3;
    dark[i] = -mean;
    // Where the table ends and the wall begins, both are read as one: lighter than the ground is what is lighter than either.
    darker[i] = Number(Math.max(...less) <= GAINS || [i - away, i + away].some(k => k >= 0 && k < n && [0, 1, 2].every(c => logOf(rgb[i * 3 + c]!) - readGround(k, c) <= GAINS)));
    let may = darker[i] === 1 && dark[i]! <= DARKEST;
    for (let c = 0; c < 3 && may; c += 1) {
      const more = less[c]! - mean, own = g[c]! - middle;
      may = Math.abs(more) <= TINT + dark[i]! * (TINT_BY_DARK + (more * own > 0 ? Math.min(1, Math.abs(own) * 2) * TINT_OF_GROUND : 0));
    }
    shade[i] = Number(may);
    // Shade is as colored as its ground or more so: what is grayer is thing, unless it is too dark to tell.
    let grayer = false;
    for (let c = 0; c < 3; c += 1) { const own = g[c]! - middle; grayer ||= Math.abs(own) > COLORED && (less[c]! - mean) * Math.sign(own) < -GRAYER - GRAYER_BY_DARK * Math.max(0, dark[i]!); }
    closed[i] = Number((mark[i] === 1 ? darker[i] === 0 : filled[i] === 1) || (grayer && dark[i]! < TELLS));
  }
  // A cable that runs through the shade may be as dark as it, but keeps its own tint.
  let cable: Uint8Array = new Uint8Array(n);
  const span = Math.max(3, Math.round(CABLE * cells)), tint = (i: number, c: number): number => logOf(rgb[i * 3 + c]!) - logOf(rgb[i * 3 + 1]!);
  const inShade = (i: number, d: number): boolean => dark[i - d]! > SHADED && dark[i + d]! > SHADED;
  const ownTint = (i: number, d: number): boolean => {
    for (let c = 0; c < 3; c += 2) { const here = tint(i, c), a = here - tint(i - d, c), b = here - tint(i + d, c); if (a * b > 0 && Math.min(Math.abs(a), Math.abs(b)) > OTHER_TINT) return true; }
    return false;
  };
  for (let y = span; y < h - span; y += 1) for (let x = span; x < w - span; x += 1) {
    const i = y * w + x;
    if (mark[i] && shade[i] && [span, span * w].some(d => inShade(i, d) && ownTint(i, d))) cable[i] = 1;
  }
  // Whole again where its tint is not to be told for a few cells. No cable is a speck.
  cable = squareMost(squareMost(cable, w, h, 4, 1), w, h, 3, 0);
  for (const piece of pieces(cable, w, h)) if (piece.length < CABLE_LEAST * cells * cells) for (const i of piece) cable[i] = 0;
  for (let i = 0; i < n; i += 1) if (cable[i] && mark[i]) closed[i] = 1;
  // Sure of the thing is only what lies deep in a patch that cannot be shade; sure of the ground what lies well off the mark.
  const deep = Math.max(3, Math.round(DEEP * cells)), sure = squareMost(mark.map((on, i) => on && !shade[i] ? 1 : 0), w, h, deep, 0);
  const thing = new Uint8Array(n), found = pieces(sure, w, h);
  for (const piece of found) if (piece.length >= found[0]!.length * SURE_PIECE) for (const i of piece) thing[i] = 1;
  // Shade lies flat, so what is half as thick as the thickest part is thing as well, and nearly as thick where it might be shade.
  const thick = depthIn(mark, w), most = thick.reduce((a, b) => Math.max(a, b), 0);
  for (let i = 0; i < n; i += 1) if (thick[i]! >= most * (shade[i] ? THICKER : THICK)) thing[i] = 1;
  if (thing.reduce((sum, on) => sum + on, 0) < area * LEAST_THING) return null;

  // 1 the ground, 2 the thing: both flow over the smallest changes first. To the ground a place that is only darker is near.
  const flows = new Uint8Array(n), queues: number[][] = Array.from({ length: 256 }, () => []);
  for (let i = 0; i < n; i += 1) { flows[i] = !off[i] ? 1 : thing[i] ? 2 : 0; if (flows[i]) queues[0]!.push(i); }
  const costOf = (j: number, d: number, side: number): number => {
    const from = j - d * 2, to = j + d * 2, back = j - d * 5, ahead = j + d * 5;
    if (from < 0 || to < 0 || from >= n || to >= n) return step[j]!;
    let both = 0, own = 0, all = 0, wide = 0, near = 0;
    for (let c = 0; c < 3; c += 1) {
      const p = (rgb[from * 3 + c]! + rgb[(j - d) * 3 + c]!) / 2, q = (rgb[to * 3 + c]! + rgb[(j + d) * 3 + c]!) / 2;
      both += p * q; own += p * p; all += q * q;
      const over = back >= 0 && ahead >= 0 && back < n && ahead < n ? rgb[back * 3 + c]! - rgb[ahead * 3 + c]! : 0;
      wide += p * over; near += (p - q) ** 2;
    }
    if (side === 2) return Math.sqrt(near);
    const long = Math.sqrt(Math.max(1, own)), less = long - both / long, other = Math.sqrt(Math.max(0, all - (both / long) ** 2));
    // On an even ramp three tenths of the change over ten cells fall on these three.
    return less > 0 ? Math.max(0, less - RAMP * wide / long) + less * ONLY_DARKER + other : other - less * LIGHTER;
  };
  const ways = [-1, 1, -w, w];
  for (let level = 0; level < 256; level += 1) for (const i of queues[level]!) {
    const x = i % w, side = flows[i]!;
    for (const d of ways) {
      const j = i + d;
      if (j < 0 || j >= n || flows[j] || (d === -1 && x < 3) || (d === 1 && x >= w - 3)) continue;
      const cost = costOf(j, d, side);
      if (side === 1 && (closed[j] || cost > NEVER)) continue;
      flows[j] = side;
      queues[Math.min(255, Math.max(level, Math.round(cost)))]!.push(j);
    }
  }
  // The rim of the mark lies a little outside of the thing anyway: thinner than this is no shade.
  const grounds = flows.map((side, i) => side === 1 && mark[i] ? 1 : 0), whole = squareMost(squareMost(grounds, w, h, THIN, 0), w, h, THIN + 1, 1).map((on, i) => on && grounds[i] ? 1 : 0);
  const gone = new Uint8Array(n), seen = new Uint8Array(n);
  let any = false, doubtful = false;
  for (let start = 0; start < n; start += 1) {
    if (!whole[start] || seen[start]) continue;
    const patch = [start], outer: number[] = [], inner: number[] = [];
    let reads = 0;
    seen[start] = 1;
    for (const i of patch) {
      const x = i % w;
      reads += darker[i]!;
      for (const [j, d] of [[x > 0 ? i - 1 : -1, -1], [x < w - 1 ? i + 1 : -1, 1], [i - w, -w], [i + w, w]] as const) {
        if (j < 0 || j >= n) continue;
        if (whole[j]) { if (!seen[j]) { seen[j] = 1; patch.push(j); } continue; }
        // The strongest change close by across the line: neither line lies on it to the cell.
        let most = 0;
        for (let k = -2; k <= 3; k += 1) { const at = i + d * k; if (at >= 0 && at < n && Math.abs(at % w - x) < 4) most = Math.max(most, step[at]!); }
        let k = 1;
        while (k < 4 && grounds[i + d * k]) k += 1;
        (mark[i + d * k] ? inner : outer).push(most);
      }
    }
    const soft = quantile(outer, 0.5), sharp = quantile(inner, 0.5), deepest = quantile(patch.map(i => Math.sqrt([0, 1, 2].reduce((sum, c) => sum + (levelOf(readGround(i, c)) - rgb[i * 3 + c]!) ** 2, 0))), 0.75);
    if (patch.length < LEAST * cells * cells || !outer.length || !inner.length || reads < patch.length * READS || quantile(patch.map(i => dark[i]!), 0.5) < LEAST_DARK) continue;
    const rows = patch.map(i => Math.floor(i / w)), low = rows.reduce((a, b) => Math.max(a, b), 0), high = low - rows.reduce((a, b) => Math.min(a, b), h) + 1;
    if (high * high > patch.length * UPRIGHT_STRIP) continue;
    if (soft > Math.min(HARD, deepest * SOFT) || quantile(outer, 0.75) > deepest * SOFT_MOSTLY || low < foot - (foot - top) * AT_FOOT) continue;
    if (sharp < Math.max(LEAST_SHARP, soft * SHARPER) || outer.length < inner.length * GROUND_ROUND) { doubtful ||= patch.length > area * WORTH_A_LOOK; continue; }
    any = true;
    for (const i of patch) gone[i] = 1;
  }
  if (!any) return doubtful ? { alpha, doubtful } : null;
  // What lies between the patch and the ground goes with it, and so does what hung on the thing by the shade alone.
  const near = squareMost(gone, w, h, 3, 1), ends = squareMost(gone, w, h, ENDS, 1), cables = squareMost(cable, w, h, NARROW, 1), wide = squareMost(squareMost(mark, w, h, NARROW, 0), w, h, NARROW, 1), cut = near.map((on, i) => (on || (ends[i] && !wide[i] && !cables[i])) && (flows[i] === 1 || !mark[i]) ? 1 : 0);
  // So does a thread of it along the line, but no cable.
  const beside = squareMost(gone, w, h, THREAD * 4, 1), rest = mark.map((on, i) => on && !cut[i] ? 1 : 0), firm = squareMost(squareMost(rest, w, h, THREAD, 0), w, h, THREAD, 1);
  for (let i = 0; i < n; i += 1) if (beside[i] && rest[i] && !firm[i] && !closed[i]) cut[i] = 1;
  const left = pieces(mark.map((on, i) => on && !cut[i] ? 1 : 0), w, h);
  for (const piece of left.slice(1)) if (piece.length < left[0]!.length * CRUMB && piece.some(i => near[i]) && !piece.some(i => thing[i])) for (const i of piece) cut[i] = 1;
  const out = alpha.slice();
  for (let y = 0; y < height; y += 1) { const row = Math.floor((y + 0.5) * h / height) * w; for (let x = 0; x < width; x += 1) if (cut[row + Math.floor((x + 0.5) * w / width)]) out[y * width + x] = 0; }
  return { alpha: out, doubtful };
}

/** The edge drawn anew from `was` may run out into the shade beside it: a patch that came in that way goes back to the line before. And a piece that mostly hung on the thing in `first`, by the shade that has gone since, goes with it. */
export function withoutShadeDrawnIn(drawn: Uint8Array, was: Uint8Array, first: Uint8Array, width: number, height: number, photo: Photo): Uint8Array {
  const k = Math.max(1, Math.max(width, height) / GRID), w = Math.floor(width / k), h = Math.floor(height / k);
  const on = (mask: Uint8Array): Uint8Array => Uint8Array.from({ length: w * h }, (_, i) => Number(mask[Math.floor((Math.floor(i / w) + 0.5) * height / h) * width + Math.floor((i % w + 0.5) * width / w)]! >= 128));
  const now = on(drawn), before = on(was), came = now.map((v, i) => v && !before[i] ? 1 : 0), core = squareMost(squareMost(came, w, h, THIN, 0), w, h, THIN + 1, 1), back = new Uint8Array(w * h), crumbs = new Uint8Array(w * h);
  const patches = pieces(core.map((v, i) => v && came[i] ? 1 : 0), w, h), stays = patches.length ? withoutThrownShade(now.map(v => v * 255), w, h, photo)?.alpha : null;
  if (stays) for (const patch of patches) if (patch.filter(i => !stays[i]).length > patch.length * SHADE_CAME) for (const i of patch) back[i] = 1;
  if (first !== was) {
    const had = on(first), hung = new Uint8Array(w * h), near = squareMost(had.map((v, i) => v && !before[i] ? 1 : 0), w, h, 3, 1), [thing, ...loose] = pieces(now, w, h);
    for (const i of pieces(had, w, h)[0] ?? []) hung[i] = 1;
    for (const piece of loose) if (piece.length < thing!.length * CRUMB && piece.some(i => near[i]) && piece.filter(i => hung[i]).length * 2 > piece.length) for (const i of piece) crumbs[i] = 1;
  }
  if (!back.includes(1) && !crumbs.includes(1)) return drawn;
  const goesBack = squareMost(back, w, h, THIN + 1, 1), goes = squareMost(crumbs, w, h, THIN + 1, 1);
  const out = drawn.slice();
  for (let at = 0; at < goes.length; at += 1) {
    const whole = goes[at] === 1 && (crumbs[at] === 1 || !now[at]), x = at % w, y = (at - x) / w;
    if (!whole && !goesBack[at]) continue;
    for (let v = Math.floor(y * height / h); v < Math.floor((y + 1) * height / h); v += 1) for (let i = v * width + Math.floor(x * width / w), end = v * width + Math.floor((x + 1) * width / w); i < end; i += 1) out[i] = whole ? 0 : Math.min(out[i]!, was[i]!);
  }
  return out;
}
