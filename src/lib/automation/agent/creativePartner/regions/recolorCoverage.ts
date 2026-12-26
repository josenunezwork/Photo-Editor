import { SRGB8_TO_LINEAR, srgbLuma709 } from '@/lib/marketplace/color';
import { labelComponents, siteBounds } from '@/lib/marketplace/morphology';

/**
 * Where the new paint goes on a thing the person marked and named a colour for.
 *
 * A mark is close to the thing's outline, not on it: a piping, a flap or the last few pixels stay outside, and
 * painted through such a mark they keep the old colour as a sliver or a rim. The old colour itself says where the
 * thing ends. Along the edge every pixel is read against the finish and the backdrop as they look close by, and is
 * painted by the share of its light that comes off the finish: whole on the thing, partly on its soft edge, not at all
 * on the backdrop. Pieces of the thing that touch the mark are taken along, and so is a rim that catches the light: it
 * may be as pale as the backdrop, but it is brighter than either side. Where the two sides look too alike to tell apart,
 * the mark decides.
 *
 * Inside the mark, light on the surface (a glint, a window in the glaze) has no colour of its own. Small spots of it
 * fade out of the paint with their brightness, so a dull reflection takes the new colour and a glint stays light; a
 * large neutral part (a white sole, the coffee in a mug) is another material and is left alone.
 */

export interface CoveragePhoto { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** How far past the mark a piece of the thing may reach, as a share of the mark's size (the root of its area). */
const REACH_SHARE = 0.035;
const MIN_REACH = 6;
const MAX_REACH = 64;
/** A piece of fewer pixels than this many times the reach is a crumb of the backdrop, not a flap. */
const CRUMB = 4;
/** The band along the edge where the photo decides instead of the mark, in pixels each way. */
const EDGE_BAND = 3;
/** Cells the colours beside the edge are measured in; every other pixel each way is plenty for a mean and a spread. */
const CELL = 8;
/** Below the first share of the finish's own strength of colour a pixel is neutral, above the second it is the finish. */
const FAINT = 0.05, PLAIN = 0.35;
/**
 * In the dark a colour share is read off a step or two of the channels: up to the second tone (sRGB luma) a pixel whose
 * channels differ by less than DULL counts as neutral, above the first less and less so.
 */
const DULL = 8, DARK_FROM = 40, DARK_TO = 80;
/** Degrees off the finish's hue: the same colour, another one, and the most a patch within the finish may stray (a glaze does). */
const SAME_HUE = 32, OTHER_HUE = 45, KIN_HUE = 65;
/** Only pixels this strong in the finish's colour, and drifting less than this from its hue, can belong to the thing. */
const OWN_STRENGTH = 0.25, OWN_DRIFT = 0.5;
/** How much of its strength of colour a finish may lose to each doubling of the light on it. */
const PALER_PER_STOP = 0.3;
/** Squared distance from the backdrop, in its own spreads, from which a pixel past the mark can be the thing when it also lies this many times nearer the finish. */
const APART = 6, NEARER = 1.5;
/** A rim that catches the light: this many stops brighter than the backdrop, no wider than this past the outline, and with this much of the finish's strength of colour when its tint is plain. */
const RIM_STOPS = 0.8, RIM_WIDTH = 5, RIM_STRENGTH = 0.1;
/** Nearly white, such a rim is sunlit cloth and not a glint when its channels differ: from the first a little, from the second surely. */
const TINT_FROM = 16, TINT_TO = 32;
/** The least spread a side is given: two of colour share, one of brightness (in stops). */
const COLOUR_SPREAD = 0.025, LIGHT_SPREAD = 0.25;
/** A neutral spot above this share of the mark is a part of its own, not light on the finish. */
const SMALL_SPOT_SHARE = 0.03;
/** From this tone (sRGB luma) a neutral spot is light and takes no paint at all; a tinted one takes less and less, down to none at WHITE. */
const LIGHT = 242, WHITE = 250;
/** The core of a glint is brighter than this; four pixels near LIGHT make one. */
const CORE = 226;
/** A glint has the finish on this much of its border; the shine on a mug's coffee has the coffee along one side. */
const GLINT_WITHIN = 0.85;

/** In place of the steps from the mark: a pixel of a neighbour in the same colour. */
const NEIGHBOUR = -2;

/** Per side and cell: a count, then the sums and squared sums of red share, blue share and brightness. */
const SIDE = 7, PLANES = 2 * SIDE;

const step = (from: number, to: number, value: number): number => {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/**
 * Paint coverage (0..255, photo-sized) for `mark` (0..255). `hueOffset(r, g, b)` says how many degrees a pixel's hue is
 * off the finish's (0 for a neutral); `finishLuma` and `litLuma` are the finish's mean and lit tones (sRGB luma). Null
 * when the mark holds no finish to measure.
 */
export function markedPaintCoverage(
  photo: CoveragePhoto,
  mark: Uint8Array,
  hueOffset: (r: number, g: number, b: number) => number,
  finishLuma: number,
  litLuma: number,
): Uint8Array | null {
  const { width, height, data } = photo;
  let area = 0;
  for (let i = 0; i < mark.length; i++) if (mark[i]! >= 128) area++;
  const reach = Math.max(MIN_REACH, Math.min(MAX_REACH, Math.round(Math.sqrt(area) * REACH_SHARE)));
  const box = siteBounds(mark, width, height, reach + 3 * CELL);
  if (!box) return null;
  const w = box.width, h = box.height, size = w * h;

  // Colour without brightness: red's and blue's share of the pixel's light, 0 for a neutral. Mixing light mixes them.
  const red = new Float32Array(size), blue = new Float32Array(size), light = new Float32Array(size), inside = new Uint8Array(size);
  const hue = new Uint8Array(size), hueOff = new Uint8Array(size), kin = new Uint8Array(size), dull = new Uint8Array(size), luma = new Uint8Array(size);
  let finishRed = 0, finishBlue = 0, weight = 0;
  for (let y = 0, i = 0; y < h; y++) {
    let p = ((box.y + y) * width + box.x) * 4;
    for (let x = 0; x < w; x++, i++, p += 4) {
      const r8 = data[p]!, g8 = data[p + 1]!, b8 = data[p + 2]!;
      const r = SRGB8_TO_LINEAR[r8]!, g = SRGB8_TO_LINEAR[g8]!, b = SRGB8_TO_LINEAR[b8]!, sum = r + g + b + 0.006;
      red[i] = (r + 0.002) / sum - 1 / 3;
      blue[i] = (b + 0.002) / sum - 1 / 3;
      light[i] = Math.log2(0.2126 * r + 0.7152 * g + 0.0722 * b + 0.002);
      luma[i] = Math.round(srgbLuma709(r8, g8, b8));
      inside[i] = data[p + 3] === 0 ? 0 : mark[p >> 2]!;
      const off = hueOffset(r8, g8, b8);
      hueOff[i] = Math.min(255, Math.round(off));
      hue[i] = Math.round(255 * Math.max(0, Math.min(1, (OTHER_HUE - off) / (OTHER_HUE - SAME_HUE))));
      if (off < KIN_HUE) kin[i] = 1;
      dull[i] = Math.max(r8, g8, b8) - Math.min(r8, g8, b8);
      if (inside[i]! >= 250 && hue[i]! >= 230) { finishRed += red[i]!; finishBlue += blue[i]!; weight++; }
    }
  }
  if (weight < 4) return null;
  finishRed /= weight; finishBlue /= weight;
  const strength = finishRed * finishRed + finishBlue * finishBlue;
  if (strength < 1e-5) return null;
  /** How strong the finish's colour is in a pixel: 0 for a neutral, 1 for the finish itself. */
  const along = (r: number, b: number): number => (r * finishRed + b * finishBlue) / strength;
  const finishLike = (i: number): boolean => {
    const a = along(red[i]!, blue[i]!);
    return a >= OWN_STRENGTH && Math.abs(red[i]! * finishBlue - blue[i]! * finishRed) <= OWN_DRIFT * a * strength;
  };

  // What the finish and the backdrop look like near each spot of the edge. Outside the mark, whatever has the finish's
  // full colour is left out of the backdrop: a flap the mark missed must not count as its own surroundings.
  const cols = Math.ceil(w / CELL), rows = Math.ceil(h / CELL), near = Math.ceil((reach + 2 * CELL) / CELL);
  const sums = new Float32Array(cols * rows * PLANES);
  for (let y = 0; y < h; y += 2) {
    const row = Math.floor(y / CELL) * cols;
    for (let x = 0; x < w; x += 2) {
      const i = y * w + x, m = inside[i]!;
      if (m > 5 && m < 250) continue;
      const r = red[i]!, b = blue[i]!, l = light[i]!, own = m >= 250;
      if (own ? hue[i]! < 128 || !finishLike(i) : along(r, b) > 0.75 && finishLike(i)) continue;
      const c = (row + Math.floor(x / CELL)) * PLANES + (own ? 0 : SIDE);
      sums[c]! += 1; sums[c + 1]! += r; sums[c + 2]! += b; sums[c + 3]! += l; sums[c + 4]! += r * r; sums[c + 5]! += b * b; sums[c + 6]! += l * l;
    }
  }
  const beside = boxCells(boxCells(sums, cols, rows, near, true), cols, rows, near, false);
  const here = new Float64Array(PLANES);
  /** `share` of the pixel's light comes off the finish, as `sure` as that is; `own` when it is finish, not backdrop; `lit` when it is brighter than both, `rim` when plainly so. */
  const read = { share: 0, sure: 0, own: false, lit: false, rim: false };
  const readAt = (i: number): void => {
    // Between the four nearest cells, so the edge does not step where one cell ends.
    const gx = Math.max(0, Math.min(cols - 1, (i % w + 0.5) / CELL - 0.5)), gy = Math.max(0, Math.min(rows - 1, (Math.floor(i / w) + 0.5) / CELL - 0.5));
    const cx = Math.floor(gx), cy = Math.floor(gy), fx = gx - cx, fy = gy - cy;
    const right = cx < cols - 1 ? PLANES : 0, down = cy < rows - 1 ? cols * PLANES : 0, c = (cy * cols + cx) * PLANES;
    for (let k = 0; k < PLANES; k++) {
      here[k] = (beside[c + k]! * (1 - fx) + beside[c + right + k]! * fx) * (1 - fy) + (beside[c + down + k]! * (1 - fx) + beside[c + down + right + k]! * fx) * fy;
    }
    read.share = 0; read.sure = 0; read.own = false; read.lit = false; read.rim = false;
    const mine = here[0]!, other = here[SIDE]!;
    if (other < 4 || mine < 4) return;
    const mean = (k: number, n: number): number => here[k]! / n;
    const spread = (k: number, n: number, floor: number): number => Math.max(0, here[k + 3]! / n - (here[k]! / n) ** 2) + floor * floor;
    const fr = mean(1, mine), fb = mean(2, mine), br = mean(SIDE + 1, other), bb = mean(SIDE + 2, other);
    const fVar = spread(1, mine, COLOUR_SPREAD) + spread(2, mine, COLOUR_SPREAD), bVar = spread(SIDE + 1, other, COLOUR_SPREAD) + spread(SIDE + 2, other, COLOUR_SPREAD);
    const dr = fr - br, db = fb - bb, apart = dr * dr + db * db, pr = red[i]! - br, pb = blue[i]! - bb;
    read.share = Math.max(0, Math.min(1, (pr * dr + pb * db) / Math.max(1e-6, apart)));
    // Colours a few of their spreads apart can be told from each other; near black there is no colour to read.
    read.sure = step(3, 10, apart / (fVar + bVar)) * step(-8, -6.5, light[i]!);
    const fromBackdrop = 2 * (pr * pr + pb * pb) / bVar + (light[i]! - mean(SIDE + 3, other)) ** 2 / spread(SIDE + 3, other, LIGHT_SPREAD);
    // Off the finish are a drift in hue, a weaker colour and more light. A shade or a stronger colour is still the
    // finish, and a lit rim is too: the more light on it, the paler it may be.
    const root = Math.sqrt(strength), er = red[i]! - fr, eb = blue[i]! - fb, lighter = Math.max(0, light[i]! - mean(3, mine));
    const drift = (er * finishBlue - eb * finishRed) / root;
    const weaker = Math.min(0, (er * finishRed + eb * finishBlue) / root + PALER_PER_STOP * root * lighter);
    const fromFinish = 2 * (drift * drift + weaker * weaker) / fVar + lighter * lighter / spread(3, mine, LIGHT_SPREAD);
    read.lit = light[i]! > Math.max(mean(3, mine), mean(SIDE + 3, other));
    read.rim = read.lit && hue[i]! >= 230 && (finishLike(i) || dull[i]! >= TINT_FROM && along(red[i]!, blue[i]!) >= RIM_STRENGTH)
      && light[i]! > mean(SIDE + 3, other) + RIM_STOPS && fromBackdrop > APART / 2;
    // Inside the mark the finder has said so already; outside it the photo has to be plain.
    read.own = finishLike(i) && (inside[i]! >= 128 ? fromFinish < fromBackdrop : fromBackdrop > APART && NEARER * fromFinish < fromBackdrop);
  };

  // Pieces of the thing the mark missed: its own colour, touching the mark. A piece that runs on past `reach` is a
  // neighbour of the same colour (the next cushion, a table of the same wood) and stays as it is.
  const steps = new Int16Array(size).fill(-1);
  let queue: number[] = [];
  for (let i = 0; i < size; i++) {
    if (inside[i]! < 128) continue;
    steps[i] = 0;
    const x = i % w;
    if (x > 0 && inside[i - 1]! < 128 || x < w - 1 && inside[i + 1]! < 128 || i >= w && inside[i - w]! < 128 || i + w < size && inside[i + w]! < 128) queue.push(i);
  }
  const spreadFrom = (from: readonly number[], take: (i: number) => boolean): number[] => {
    const next: number[] = [];
    for (const i of from) {
      const x = i % w;
      if (x > 0 && take(i - 1)) next.push(i - 1);
      if (x < w - 1 && take(i + 1)) next.push(i + 1);
      if (i >= w && take(i - w)) next.push(i - w);
      if (i + w < size && take(i + w)) next.push(i + w);
    }
    return next;
  };
  for (let d = 1; d <= reach + 1 && queue.length > 0; d++) {
    queue = spreadFrom(queue, (i) => {
      if (steps[i]! >= 0) return false;
      readAt(i);
      if (!read.own) return false;
      steps[i] = d;
      return true;
    });
  }
  // Back from every far end: whatever leads there goes with it.
  for (const i of queue) steps[i] = NEIGHBOUR;
  for (let d = 0; d <= reach + EDGE_BAND && queue.length > 0; d++) {
    queue = spreadFrom(queue, (i) => {
      if (steps[i]! <= 0) return false;
      steps[i] = NEIGHBOUR;
      return true;
    });
  }

  // A piece is as solid as the thing: single pixels and teeth that only look like it are the backdrop's grain.
  const touching = (i: number): number => {
    let solid = 0;
    for (const j of [i - w - 1, i - w, i - w + 1, i - 1, i + 1, i + w - 1, i + w, i + w + 1]) if (steps[j]! >= 0) solid++;
    return solid;
  };
  for (let pass = 0; pass < 3; pass++) {
    const loose: number[] = [];
    for (let i = w; i < size - w; i++) if (steps[i]! > 0 && touching(i) < 5) loose.push(i);
    for (const i of loose) steps[i] = -1;
  }
  const grown = new Uint8Array(size);
  for (let i = 0; i < size; i++) if (steps[i]! > 0) grown[i] = 1;
  const pieces = labelComponents(grown, w, h);
  for (let i = 0; i < size; i++) if (pieces.labels[i]! > 0 && pieces.components[pieces.labels[i]! - 1]!.pixels < CRUMB * reach) steps[i] = -1;

  /** What lies behind an edge pixel, away from the thing: it may lean toward the finish itself (skin beside a red coat), and be as light as a rim. */
  const behind = { share: 0, light: 0 };
  const lookBehind = (i: number, near: number, far: number): void => {
    const x = i % w, y = Math.floor(i / w);
    let dx = 0, dy = 0;
    for (let v = -3; v <= 3; v++) for (let u = -3; u <= 3; u++) {
      if (x + u >= 0 && x + u < w && y + v >= 0 && y + v < h && steps[i + v * w + u]! >= 0) { dx -= u; dy -= v; }
    }
    const length = Math.hypot(dx, dy);
    behind.share = length === 0 ? 0 : 1;
    behind.light = length === 0 ? Infinity : -Infinity;
    if (length === 0) return;
    for (const away of [near, far]) {
      const u = Math.max(0, Math.min(w - 1, x + Math.round(dx / length * away))), v = Math.max(0, Math.min(h - 1, y + Math.round(dy / length * away)));
      readAt(v * w + u);
      behind.share = Math.min(behind.share, read.share);
      behind.light = Math.max(behind.light, light[v * w + u]!);
    }
  };

  /** How far a pixel's light lies from what is behind it (0) to the brightest of the thing right beside it (1); 0 as well where the two hardly differ. */
  const rimShare = (i: number, near: number, far: number, ofThing: (j: number) => boolean): number => {
    const x = i % w, y = Math.floor(i / w);
    let brightest = -Infinity;
    for (let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v++) for (let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u++) {
      if (ofThing(v * w + u)) brightest = Math.max(brightest, light[v * w + u]!);
    }
    if (brightest === -Infinity) return 0;
    lookBehind(i, near, far);
    const back = 2 ** behind.light;
    return step(RIM_STOPS / 2, RIM_STOPS, brightest - behind.light) * Math.min(1, Math.max(0, (2 ** light[i]! - back) / Math.max(1e-6, 2 ** brightest - back)));
  };

  // Past the outline, the rim that catches the light: a ridge along the thing, brighter than what lies right behind it too.
  queue = [];
  for (let i = 0; i < size; i++) if (steps[i]! >= 0 && (steps[i - 1]! < 0 || steps[i + 1]! < 0 || steps[i - w]! < 0 || steps[i + w]! < 0)) queue.push(i);
  for (let d = 1; d <= RIM_WIDTH && queue.length > 0; d++) {
    queue = spreadFrom(queue, (i) => {
      if (steps[i] !== -1 || touching(i) < 3) return false;
      readAt(i);
      if (!read.rim || rimShare(i, RIM_WIDTH, RIM_WIDTH + 2, (j) => j === i || steps[j]! >= 0) < 0.5) return false;
      steps[i] = d;
      return true;
    });
  }

  // Inside: the finish by hue and strength of colour, read over 3 by 3 pixels so a photo's grain does not show.
  const cover = new Float32Array(size), glints = new Uint8Array(size), shades = new Uint8Array(size), pale = new Uint8Array(size), patches = new Uint8Array(size);
  for (let y = 0, i = 0; y < h; y++) {
    const up = y > 0 ? w : 0, down = y < h - 1 ? w : 0;
    for (let x = 0; x < w; x++, i++) {
      if (hue[i] === 0 && inside[i]! < 128) continue;
      const l = x > 0 ? 1 : 0, r = x < w - 1 ? 1 : 0;
      const sr = (red[i - up - l]! + red[i - up]! + red[i - up + r]! + red[i - l]! + red[i]! + red[i + r]! + red[i + down - l]! + red[i + down]! + red[i + down + r]!) / 9;
      const sb = (blue[i - up - l]! + blue[i - up]! + blue[i - up + r]! + blue[i - l]! + blue[i]! + blue[i + r]! + blue[i + down - l]! + blue[i + down]! + blue[i + down + r]!) / 9;
      // Nearly readable and nearly the hue are full paint: a share less, pixel by pixel, is pepper in the shade of a cloth.
      const readable = Math.min(1, 1.25 * Math.max(step(DARK_FROM, DARK_TO, luma[i]!), step(DULL, 2.5 * DULL, dull[i]!)));
      cover[i] = step(FAINT, PLAIN, along(sr, sb)) * readable * (1 - step(LIGHT, WHITE, luma[i]!)) * Math.min(1, hue[i]! / 128);
      const weak = sr * sr + sb * sb < 0.25 * strength || readable < 1;
      if (inside[i]! < 128 || !kin[i] || !weak && hue[i]! >= 128) continue;
      if (!weak) patches[i] = 1;
      else if (luma[i]! < finishLuma) shades[i] = 1;
      else { pale[i] = 1; if (cover[i]! < 0.95) glints[i] = 1; }
    }
  }
  // Separate material lying on or beside the finish:
  // (a) a large off-hue chromatic region (a beige throw on a green sofa),
  // (b) a large much paler or shifted lower-saturation surface beside a vivid finish (warm skin beside a vivid red dress), or
  // (c) a large richer, off-hue substance inside a muted finish (warm orange-brown coffee inside a sage ceramic mug).
  // Measure the finish's own core only from pixels closely matching its mode hue (`hueOff < 10`) so neither skin nor
  // coffee can bias the finish baseline.
  const foreignMask = new Uint8Array(size);
  let bodyStrength = strength;
  {
    const chromaHist = new Uint32Array(256);
    let chromaN = 0;
    for (let i = 0; i < size; i++) if (inside[i]! >= 250 && hueOff[i]! < 10 && dull[i]! >= 10) { chromaHist[dull[i]!]! += 1; chromaN += 1; }
    let p75Chroma = 0, p50Chroma = 0, seen = 0;
    for (let c = 0; c < 256; c++) {
      seen += chromaHist[c]!;
      if (!p50Chroma && seen >= chromaN * 0.5) p50Chroma = c;
      if (seen >= chromaN * 0.75) { p75Chroma = c; break; }
    }
    let coreR = 0, coreB = 0, coreN = 0;
    for (let i = 0; i < size; i++) {
      if (inside[i]! >= 250 && hueOff[i]! < 10 && dull[i]! >= p75Chroma) { coreR += red[i]!; coreB += blue[i]!; coreN += 1; }
    }
    if (coreN >= 4) { coreR /= coreN; coreB /= coreN; }
    const coreStrength = coreR * coreR + coreB * coreB;
    if (p50Chroma > 0 && p50Chroma <= 45) {
      let br = 0, bb = 0, bn = 0;
      for (let i = 0; i < size; i++) {
        if (inside[i]! >= 250 && hueOff[i]! < 12 && dull[i]! >= 12 && dull[i]! <= p50Chroma + 10) { br += red[i]!; bb += blue[i]!; bn += 1; }
      }
      if (bn >= 16) { br /= bn; bb /= bn; bodyStrength = br * br + bb * bb; }
    }
    const cand = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      if (inside[i]! < 128) continue;
      const distinctHue = hueOff[i]! >= 24 && dull[i]! >= 24;
      const coreAlong = coreStrength > 1e-5 ? (red[i]! * coreR + blue[i]! * coreB) / coreStrength : 1;
      // Vivid finish (e.g. red dress, coreStrength ~ 0.35): exclude much paler areas and warm skin shifted >= 9 deg off the dress hue.
      const muchPaler = coreStrength > 0.09 && cover[i]! > 0
        && (coreAlong < 0.42 || (hueOff[i]! >= 9 && dull[i]! >= 18 && coreAlong < 0.78));
      // Muted finish (e.g. sage mug, bodyStrength ~ 0.03): exclude a much richer, off-hue foreign substance (warm coffee).
      const pxStrength = red[i]! * red[i]! + blue[i]! * blue[i]!;
      const muchRicher = bodyStrength < 0.055 && hueOff[i]! >= 10 && dull[i]! >= Math.max(46, p50Chroma + 16)
        && pxStrength > bodyStrength * 1.85;
      if (distinctHue || muchPaler || muchRicher) cand[i] = 1;
    }
    const { labels, components } = labelComponents(cand, w, h);
    // Keep foreign parts as small as 0.25% of the mark (e.g. a face, hand, neck, or coffee pool) while ignoring tiny speckles/dots.
    const foreignMin = Math.max(40, area * 0.0025);
    for (let i = 0; i < size; i++) {
      const label = labels[i]!;
      if (label > 0 && components[label - 1]!.pixels >= foreignMin) { cover[i] = 0; foreignMask[i] = 1; }
    }
  }
  // A muted low-chroma surface (such as sage ceramic or matte olive cloth) washes pale on its sunlit side while
  // keeping a faint trace of the finish's own tint; a neutral white label has neither chroma nor tint and stays untouched.
  if (bodyStrength < 0.055) {
    for (let i = 0; i < size; i++) {
      if (inside[i]! < 128 || foreignMask[i] || hueOff[i]! >= 22 || dull[i]! < 10 || luma[i]! >= LIGHT) continue;
      const a = along(red[i]!, blue[i]!);
      if (a < 0.08) continue;
      const litFace = step(0.08, 0.22, a) * step(60, 120, luma[i]!);
      if (litFace > cover[i]!) cover[i] = litFace;
    }
  }
  // Light on the finish lies within it. A pale spot beside another part (the shine on the coffee) belongs to that part.
  const small = Math.max(12, area * SMALL_SPOT_SHARE);
  const spots = (set: Uint8Array, judge: (i: number, within: number, pixels: number, core: number) => void): void => {
    const { labels, components } = labelComponents(set, w, h);
    const around = new Int32Array(components.length + 1), within = new Int32Array(components.length + 1), core = new Float32Array(components.length + 1);
    for (let i = w; i < size - w; i++) {
      const label = labels[i]!;
      if (label === 0) continue;
      core[label]! += step(CORE, LIGHT, luma[i]!);
      for (const j of [i - 1, i + 1, i - w, i + w]) if (labels[j] === 0 && inside[j]! >= 128) { around[label]! += 1; if (cover[j]! >= 0.5) within[label]! += 1; }
    }
    for (let i = 0; i < size; i++) {
      const label = labels[i]!;
      if (label > 0) judge(i, within[label]! / Math.max(1, around[label]!), components[label - 1]!.pixels, core[label]!);
    }
  };
  spots(patches, (i, within, pixels) => { if (!foreignMask[i] && within >= GLINT_WITHIN && pixels <= small) cover[i] = 1; });
  spots(shades, (i, within, pixels) => { if (!foreignMask[i] && within >= 0.7 && pixels <= small) cover[i] = 1; });
  spots(pale, (i, within, pixels) => { if (within < 0.7 && pixels <= small) cover[i] = 0; });
  // A glint has a bright core and fades out from it; a pale fleck of a pale cloth has none and takes the paint.
  spots(glints, (i, within, pixels, core) => {
    if (foreignMask[i] || within < GLINT_WITHIN || pixels > small) return;
    const from = CORE + (litLuma * 1.1 - CORE) * Math.min(1, core / 4);
    cover[i] = Math.max(cover[i]!, 1 - step(from, LIGHT, luma[i]!));
  });

  // The edge: a band along the outline of the mark and the pieces it missed, judged by the photo.
  const band = new Uint8Array(size);
  queue = [];
  for (let i = 0; i < size; i++) {
    const x = i % w, solid = steps[i]! >= 0;
    if (inside[i]! > 5 && inside[i]! < 250 || steps[i]! > 0 || x < w - 1 && (steps[i + 1]! >= 0) !== solid || i + w < size && (steps[i + w]! >= 0) !== solid) { band[i] = 1; queue.push(i); }
  }
  for (let d = 1; d < EDGE_BAND; d++) queue = spreadFrom(queue, (i) => { if (band[i]) return false; band[i] = 1; return true; });
  const edge = new Float32Array(size), told = new Float32Array(size), rim = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    if (!band[i]) { edge[i] = steps[i]! < 0 ? 0 : 1; continue; }
    const marked = steps[i]! > 0 ? 1 : inside[i]! / 255;
    if (steps[i] === NEIGHBOUR) { edge[i] = marked; continue; }
    readAt(i);
    // A pixel between the two sides is their mixture and goes by its share; a rim that catches the light is the thing.
    const x = i % w, solid = steps[i]! >= 0;
    const outermost = solid && (x > 0 && steps[i - 1]! < 0 || x < w - 1 && steps[i + 1]! < 0 || i >= w && steps[i - w]! < 0 || i + w < size && steps[i + w]! < 0);
    const own = solid && (read.rim || read.own && (!outermost || read.lit || read.share > 0.75)), sure = read.sure;
    let share = read.share;
    if (own && read.lit) rim[i] = 1;
    if (own && read.rim) cover[i] = Math.max(cover[i]!, step(TINT_FROM, TINT_TO, dull[i]!));
    if (!solid && share > 0) {
      lookBehind(i, 3, 5);
      share = Math.max(0, (share - behind.share) / Math.max(0.05, 1 - behind.share));
    }
    // A little more than the share itself: old colour left in half a pixel shows as a rim, half a pixel more paint does not.
    edge[i] = own ? 1 : marked + sure * (step(0.06, 0.5, share) - marked);
    told[i] = own ? 1 : sure;
  }
  // Just outside a rim that catches the light, its light says how much of a pixel is still the rim. A rim ends within a
  // pixel or two, so the next pixel outward is what lies behind; a glow in the backdrop falls off slowly and stays.
  for (let i = 0; i < size; i++) {
    if (band[i] && steps[i] === -1 && touching(i) > 0) edge[i] = Math.max(edge[i]!, hue[i]! / 255 * step(0.06, 0.5, rimShare(i, 1, 3, (j) => rim[j] === 1)));
  }
  const out = new Uint8Array(mark.length);
  for (let y = 0, i = 0; y < h; y++) {
    const up = y > 0 ? w : 0, down = y < h - 1 ? w : 0;
    for (let x = 0; x < w; x++, i++) {
      let paint = cover[i]!;
      if (paint <= 0 || !band[i] && edge[i] === 0) continue;
      if (band[i]) {
        // Read with its neighbours, so a lone pixel of the backdrop that happens to match does not show as a dot; where
        // the two sides cannot be told apart the mark stays as sharp as it is.
        const l = x > 0 ? 1 : 0, r = x < w - 1 ? 1 : 0, raw = edge[i]!;
        const around = (edge[i - up - l]! + edge[i - up]! + edge[i - up + r]! + edge[i - l]! + 2 * raw + edge[i + r]! + edge[i + down - l]! + edge[i + down]! + edge[i + down + r]!) / 10;
        const to = around > raw ? raw + (around - raw) * step(0.3, 0.7, around) : Math.min(raw, 1.6 * around);
        paint = Math.min(paint, raw + told[i]! * (to - raw));
      }
      const p = (box.y + y) * width + box.x + x;
      if (data[p * 4 + 3] !== 0) out[p] = Math.round(255 * paint);
    }
  }
  return out;
}

/** A box of `reach` cells along rows (`alongRows`) or columns, over every plane of a cell. */
function boxCells(source: Float32Array, cols: number, rows: number, reach: number, alongRows: boolean): Float32Array {
  const out = new Float32Array(source.length), running = new Float64Array(PLANES);
  const lines = alongRows ? rows : cols, length = alongRows ? cols : rows, stride = alongRows ? 1 : cols;
  for (let line = 0; line < lines; line++) {
    const origin = alongRows ? line * cols : line;
    running.fill(0);
    for (let k = -reach; k < length; k++) {
      const enter = k + reach, leave = k - reach - 1;
      for (let c = 0; c < PLANES; c++) {
        if (enter < length) running[c]! += source[(origin + enter * stride) * PLANES + c]!;
        if (leave >= 0) running[c]! -= source[(origin + leave * stride) * PLANES + c]!;
        if (k >= 0) out[(origin + k * stride) * PLANES + c] = running[c]!;
      }
    }
  }
  return out;
}
