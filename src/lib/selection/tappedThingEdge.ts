import { srgbToLinear } from '@/lib/color/color';

/**
 * Full-photo outline refinement for a tapped thing. The object finder runs on a small copy (256-square logits), which
 * seals closed gaps between leaves or curls, smears horizon strips onto a head, drags a throw blanket along with a
 * sofa, clips thin parts (cables, handles, legs, stems, straps), and turns soft hair or blur into a hard halo.
 *
 * Working inside a padded box on the full-resolution photograph:
 * 1. Local colour and grain (texture) are measured on both sides of the outline, plus per-row horizontal background.
 * 2. Peripheral background lobes (horizon strips, rock crumbs) and draped foreign objects on a uniform non-person
 *    body (a throw on a sofa) are trimmed where a sharp interior edge separates them and the outer boundary is seamless.
 * 3. Enclosed background holes (wall between leaves, backdrop between curls, floor inside a strap or handle) are opened
 *    when both colour and grain match the outside background and a contrasting rim surrounds them.
 * 4. Thin parts leaving the body (cables, handles, legs, stems, straps) are followed outward along width-verified,
 *    high-contrast ridges so they never leak into a wide surface or shadow.
 * 5. An adaptive linear-light shared-sampling matte solves crisp edges tightly and preserves soft alpha on hair, fur,
 *    and out-of-focus blur.
 *
 * Pure and worker-safe.
 */

export interface FullEdgePhoto {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

/** Three linear-light channels, 0 to 1. */
export type LinearRgb = readonly [number, number, number];

export interface TappedThingEdgeOptions {
  /** True when the thing is a person or pet: never detach clothes/skin as foreign draped parts. */
  readonly isPerson?: boolean;
  /** Document pixel where the person tapped, if known: never punched out as a hole or foreign part. */
  readonly point?: Readonly<{ readonly x: number; readonly y: number }>;
  /** Colour that will stand behind the thing (Put Behind): trims rim alpha to match the thing over those letters. */
  readonly behindColor?: LinearRgb | null;
}

const LINEAR = Float32Array.from({ length: 256 }, (_, code) => srgbToLinear(code / 255));
const GROUND = 0, THING = 1, OPEN = 2;

/** Colour groups per side: 3 neutral brightness levels + 6 hue sectors. */
const GROUPS = 9;
const NEUTRAL_CHROMA = 22;
/** Per group: weight, sumR, sumG, sumB, sumSqRGB, sumGrain, sumSqGrain. */
const STRIDE = 7;
const PLANES = 2 * GROUPS * STRIDE;
const LEAST_GROUP_SHARE = 0.03;
const SPREAD_FLOOR = 0.022;
const RAYS = 4, TURNS = 9;

function colourGroup(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), chroma = max - min;
  if (chroma < NEUTRAL_CHROMA) {
    const level = (max + min) / 2;
    return level < 85 ? 0 : level < 170 ? 1 : 2;
  }
  const sector = max === r ? (g - b) / chroma : max === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma;
  return 3 + (Math.floor((sector + 6.5) % 6) % 6);
}

/** City-block distance to nearest pixel with `solid[i] === target`, capped at `most`. */
function stepsTo(solid: Uint8Array, target: 0 | 1, width: number, height: number, most: number): Uint8Array {
  const steps = new Uint8Array(solid.length);
  for (let i = 0; i < steps.length; i += 1) steps[i] = solid[i] === target ? 0 : most;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      let least = steps[i]!;
      if (least === 0) continue;
      if (y > 0) least = Math.min(least, steps[i - width]! + 1);
      if (x > 0) least = Math.min(least, steps[i - 1]! + 1);
      steps[i] = least;
    }
  }
  for (let y = height - 1; y >= 0; y -= 1) {
    const row = y * width;
    for (let x = width - 1; x >= 0; x -= 1) {
      const i = row + x;
      let least = steps[i]!;
      if (least === 0) continue;
      if (y + 1 < height) least = Math.min(least, steps[i + width]! + 1);
      if (x + 1 < width) least = Math.min(least, steps[i + 1]! + 1);
      steps[i] = least;
    }
  }
  return steps;
}

/** Separable box sum over coarse cells across all planes. */
function boxCells(source: Float32Array, gw: number, gh: number, reach: number, alongRows: boolean): Float32Array {
  const out = new Float32Array(source.length);
  const lines = alongRows ? gh : gw, length = alongRows ? gw : gh, step = alongRows ? 1 : gw;
  const running = new Float64Array(PLANES);
  for (let line = 0; line < lines; line += 1) {
    const origin = alongRows ? line * gw : line;
    running.fill(0);
    for (let k = 0; k < Math.min(length, reach); k += 1) {
      const at = (origin + k * step) * PLANES;
      for (let c = 0; c < PLANES; c += 1) running[c]! += source[at + c]!;
    }
    for (let k = 0; k < length; k += 1) {
      const enter = k + reach, leave = k - reach - 1;
      if (enter < length) { const at = (origin + enter * step) * PLANES; for (let c = 0; c < PLANES; c += 1) running[c]! += source[at + c]!; }
      if (leave >= 0) { const at = (origin + leave * step) * PLANES; for (let c = 0; c < PLANES; c += 1) running[c]! -= source[at + c]!; }
      const at = (origin + k * step) * PLANES;
      for (let c = 0; c < PLANES; c += 1) out[at + c] = running[c]!;
    }
  }
  return out;
}

/** Local gradient magnitude (sRGB luma step), 0..255: distinguishes smooth walls/sky from textured cloth/leaves/hair. */
function computeGrain(rgb: Uint8Array, width: number, height: number): Uint8Array {
  const grain = new Uint8Array(width * height);
  if (height < 3 || width < 3) return grain;
  let prev = new Uint8Array(width), curr = new Uint8Array(width), next = new Uint8Array(width);
  const fillRow = (y: number, dst: Uint8Array) => {
    const base = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const p = base + x * 4;
      dst[x] = Math.round(0.2126 * rgb[p]! + 0.7152 * rgb[p + 1]! + 0.0722 * rgb[p + 2]!);
    }
  };
  fillRow(0, prev);
  fillRow(1, curr);
  for (let y = 1; y < height - 1; y += 1) {
    fillRow(y + 1, next);
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const g = Math.abs(curr[x + 1]! - curr[x - 1]!) + Math.abs(next[x]! - prev[x]!);
      grain[row + x] = g > 255 ? 255 : g;
    }
    const tmp = prev; prev = curr; curr = next; next = tmp;
  }
  return grain;
}

interface SideModel {
  readonly blurred: Float32Array;
  readonly gw: number;
  readonly gh: number;
  readonly cell: number;
  /** Global side clusters (same `2 * GROUPS * STRIDE` layout) for fallback deep inside large objects or along far thin parts. */
  readonly global: Float32Array;
  /** Per coarse row band: left & right outside background linear RGB + spread + grain (count > 0 when valid). */
  readonly rowBg: Float32Array;
  readonly rowBand: number;
  readonly rowBands: number;
}

function buildSideModel(rgb: Uint8Array, grain: Uint8Array, solid: Uint8Array, width: number, height: number, margin: number): SideModel {
  const far = Math.min(255, margin * 8);
  const depthIn = stepsTo(solid, 0, width, height, far);
  const distOut = stepsTo(solid, 1, width, height, far);
  const cell = Math.max(8, Math.round(Math.max(width, height) / 96));
  const gw = Math.ceil(width / cell), gh = Math.ceil(height / cell);
  const sums = new Float32Array(gw * gh * PLANES);
  const global = new Float32Array(PLANES);
  const rowBand = Math.max(4, Math.round(height / 120));
  const rowBands = Math.ceil(height / rowBand);
  // Per band: [count, sumR, sumG, sumB, sumSq, sumGrain]
  const rowBg = new Float32Array(rowBands * 6);
  const reach = Math.max(2, Math.min(6, Math.round(Math.max(gw, gh) * 0.1)));

  // Pass 1: pure outside background (`side = 1`), so background chunks trapped inside a coarse blob (wall between
  // leaves, 5 px coarse overhang) can be recognised and kept out of the `THING` colour model in Pass 2.
  for (let y = 0; y < height; y += 2) {
    const gy = Math.floor(y / cell), rb = Math.floor(y / rowBand) * 6;
    for (let x = 0; x < width; x += 2) {
      const i = y * width + x;
      if (distOut[i]! <= margin || distOut[i]! >= far) continue;
      const p = i * 4;
      if (rgb[p + 3]! < 245) continue;
      const r = rgb[p]!, g = rgb[p + 1]!, b = rgb[p + 2]!;
      const lr = LINEAR[r]!, lg = LINEAR[g]!, lb = LINEAR[b]!, gr = grain[i]! / 255;
      const gOff = (GROUPS + colourGroup(r, g, b)) * STRIDE;
      const at = (gy * gw + Math.floor(x / cell)) * PLANES + gOff;
      sums[at]! += 1;
      sums[at + 1]! += lr; sums[at + 2]! += lg; sums[at + 3]! += lb;
      sums[at + 4]! += lr * lr + lg * lg + lb * lb;
      sums[at + 5]! += gr; sums[at + 6]! += gr * gr;
      global[gOff]! += 1;
      global[gOff + 1]! += lr; global[gOff + 2]! += lg; global[gOff + 3]! += lb;
      global[gOff + 4]! += lr * lr + lg * lg + lb * lb;
      global[gOff + 5]! += gr; global[gOff + 6]! += gr * gr;
      rowBg[rb]! += 1;
      rowBg[rb + 1]! += lr; rowBg[rb + 2]! += lg; rowBg[rb + 3]! += lb;
      rowBg[rb + 4]! += lr * lr + lg * lg + lb * lb;
      rowBg[rb + 5]! += gr;
    }
  }
  const bgBlurred = boxCells(boxCells(sums, gw, gh, reach, true), gw, gh, reach, false);
  for (let b = 0; b < rowBands; b += 1) {
    const o = b * 6, n = rowBg[o]!;
    if (n < 4) { rowBg[o] = 0; continue; }
    const mr = rowBg[o + 1]! / n, mg = rowBg[o + 2]! / n, mb = rowBg[o + 3]! / n;
    const spread = Math.max(SPREAD_FLOOR, Math.sqrt(Math.max(0, rowBg[o + 4]! / n - mr * mr - mg * mg - mb * mb)));
    rowBg[o + 1] = mr; rowBg[o + 2] = mg; rowBg[o + 3] = mb; rowBg[o + 4] = spread; rowBg[o + 5] = rowBg[o + 5]! / n;
  }
  const bgModel: SideModel = { blurred: bgBlurred, gw, gh, cell, global, rowBg, rowBand, rowBands };

  // Pass 2: interior `THING` (`side = 0`), deeper inside than the coarse margin so overhang never leaks in,
  // excluding trapped wall/backdrop pixels unless the thing itself shares the backdrop's colour.
  const deepMargin = Math.max(margin + 2, 7);
  let deepCount = 0;
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) if (depthIn[y * width + x]! > deepMargin) deepCount += 1;
  const inMargin = deepCount >= 40 ? deepMargin : margin;
  const fgPure = new Float32Array(gw * gh * PLANES);
  const fgAll = new Float32Array(gw * gh * PLANES);
  const globalFgPure = new Float32Array(PLANES);
  const globalFgAll = new Float32Array(PLANES);
  let pureTotal = 0, allTotal = 0;
  for (let y = 0; y < height; y += 2) {
    const gy = Math.floor(y / cell);
    for (let x = 0; x < width; x += 2) {
      const i = y * width + x;
      if (depthIn[i]! <= inMargin) continue;
      const p = i * 4;
      if (rgb[p + 3]! < 245) continue;
      const r = rgb[p]!, g = rgb[p + 1]!, b = rgb[p + 2]!;
      const lr = LINEAR[r]!, lg = LINEAR[g]!, lb = LINEAR[b]!, gr = grain[i]! / 255;
      const gOff = colourGroup(r, g, b) * STRIDE;
      const at = (gy * gw + Math.floor(x / cell)) * PLANES + gOff;
      fgAll[at]! += 1;
      fgAll[at + 1]! += lr; fgAll[at + 2]! += lg; fgAll[at + 3]! += lb;
      fgAll[at + 4]! += lr * lr + lg * lg + lb * lb;
      fgAll[at + 5]! += gr; fgAll[at + 6]! += gr * gr;
      globalFgAll[gOff]! += 1;
      globalFgAll[gOff + 1]! += lr; globalFgAll[gOff + 2]! += lg; globalFgAll[gOff + 3]! += lb;
      globalFgAll[gOff + 4]! += lr * lr + lg * lg + lb * lb;
      globalFgAll[gOff + 5]! += gr; globalFgAll[gOff + 6]! += gr * gr;
      allTotal += 1;
      const bg = nearestSideCluster(bgModel, x, y, 1, lr, lg, lb, gr);
      const looksBg = bg.valid
        && (bg.dist <= 2.1 * bg.spread + 0.032 || isShadedBg(lr, lg, lb, bg.mr, bg.mg, bg.mb, 0.50, 0.032))
        && bg.grainDiff <= 2.1 * bg.grainSpread + 0.05;
      if (looksBg) continue;
      fgPure[at]! += 1;
      fgPure[at + 1]! += lr; fgPure[at + 2]! += lg; fgPure[at + 3]! += lb;
      fgPure[at + 4]! += lr * lr + lg * lg + lb * lb;
      fgPure[at + 5]! += gr; fgPure[at + 6]! += gr * gr;
      globalFgPure[gOff]! += 1;
      globalFgPure[gOff + 1]! += lr; globalFgPure[gOff + 2]! += lg; globalFgPure[gOff + 3]! += lb;
      globalFgPure[gOff + 4]! += lr * lr + lg * lg + lb * lb;
      globalFgPure[gOff + 5]! += gr; globalFgPure[gOff + 6]! += gr * gr;
      pureTotal += 1;
    }
  }
  const usePure = pureTotal >= Math.max(12, allTotal * 0.18);
  const chosenFg = usePure ? fgPure : fgAll;
  const chosenGlobalFg = usePure ? globalFgPure : globalFgAll;
  for (let i = 0; i < sums.length; i += 1) sums[i]! += chosenFg[i]!;
  for (let i = 0; i < GROUPS * STRIDE; i += 1) global[i]! += chosenGlobalFg[i]!;
  const blurred = boxCells(boxCells(sums, gw, gh, reach, true), gw, gh, reach, false);
  return { blurred, gw, gh, cell, global, rowBg, rowBand, rowBands };
}

interface MatchResult {
  readonly dist: number;
  readonly spread: number;
  readonly grainDiff: number;
  readonly grainSpread: number;
  readonly mr: number;
  readonly mg: number;
  readonly mb: number;
  readonly valid: boolean;
}

function querySideTable(table: Float32Array, base: number, side: 0 | 1, lr: number, lg: number, lb: number, gr: number, minShare = LEAST_GROUP_SHARE): MatchResult {
  const first = side * GROUPS;
  let total = 0;
  for (let g = first; g < first + GROUPS; g += 1) total += table[base + g * STRIDE]!;
  if (total < 4) return { dist: Infinity, spread: 1, grainDiff: 1, grainSpread: 1, mr: 0, mg: 0, mb: 0, valid: false };
  let bestD = Infinity, bestAt = -1;
  for (let g = first; g < first + GROUPS; g += 1) {
    const at = base + g * STRIDE, w = table[at]!;
    if (w < 3 || w < total * minShare) continue;
    const mr = table[at + 1]! / w, mg = table[at + 2]! / w, mb = table[at + 3]! / w;
    const d = (lr - mr) ** 2 + (lg - mg) ** 2 + (lb - mb) ** 2;
    if (d < bestD) { bestD = d; bestAt = at; }
  }
  if (bestAt < 0) return { dist: Infinity, spread: 1, grainDiff: 1, grainSpread: 1, mr: 0, mg: 0, mb: 0, valid: false };
  const w = table[bestAt]!;
  const mr = table[bestAt + 1]! / w, mg = table[bestAt + 2]! / w, mb = table[bestAt + 3]! / w;
  const spread = Math.max(SPREAD_FLOOR, Math.sqrt(Math.max(0, table[bestAt + 4]! / w - mr * mr - mg * mg - mb * mb)));
  const mgra = table[bestAt + 5]! / w;
  const gSpread = Math.max(0.025, Math.sqrt(Math.max(0, table[bestAt + 6]! / w - mgra * mgra)));
  return { dist: Math.sqrt(bestD), spread, grainDiff: Math.abs(gr - mgra), grainSpread: gSpread, mr, mg, mb, valid: true };
}

function nearestSideCluster(model: SideModel, x: number, y: number, side: 0 | 1, lr: number, lg: number, lb: number, gr: number, minShare = LEAST_GROUP_SHARE): MatchResult {
  const cx = Math.min(model.gw - 1, Math.floor(x / model.cell));
  const cy = Math.min(model.gh - 1, Math.floor(y / model.cell));
  const local = querySideTable(model.blurred, (cy * model.gw + cx) * PLANES, side, lr, lg, lb, gr, minShare);
  return local.valid ? local : querySideTable(model.global, 0, side, lr, lg, lb, gr, minShare);
}

/** Whether linear colour `(r, g, b)` is a shaded version of `(br, bg, bb)` with nearly identical chromaticity. */
function isShadedBg(r: number, g: number, b: number, br: number, bg: number, bb: number, minScale = 0.45, maxHue = 0.032): boolean {
  const b2 = br * br + bg * bg + bb * bb;
  if (b2 < 1e-4) return false;
  const scale = (r * br + g * bg + b * bb) / b2;
  if (scale < minScale || scale > 1.08) return false;
  const sum = r + g + b + 1e-4, bsum = br + bg + bb + 1e-4;
  return Math.abs(r / sum - br / bsum) <= maxHue && Math.abs(g / sum - bg / bsum) <= maxHue && Math.abs(b / sum - bb / bsum) <= maxHue;
}

/**
 * Stage 1: trims peripheral horizon strips / background lobes stuck to the outer contour, and (for large non-person
 * bodies with one dominant fabric/material) detaches a sharply edged foreign draped object (a throw on a sofa).
 */
function trimAttachedClutter(
  solid: Uint8Array, rgb: Uint8Array, grain: Uint8Array, model: SideModel,
  width: number, height: number, tapIdx: number, isPerson: boolean,
): boolean {
  const n = width * height;
  let area = 0;
  for (let i = 0; i < n; i += 1) if (solid[i]) area += 1;
  if (area < 64) return false;
  let changed = false;
  const longSide = Math.max(width, height);
  const stripReach = Math.max(10, Math.min(48, Math.round(longSide * 0.03)));
  const depthIn = stepsTo(solid, 0, width, height, stripReach + 2);

  // 1A: peripheral background / horizon-strip lobes inside solid near the outer contour.
  const bgCand = new Uint8Array(n);
  const rowCand = new Uint8Array(n);
  for (let y = 1; y < height - 1; y += 1) {
    const rb = Math.min(model.rowBands - 1, Math.floor(y / model.rowBand)) * 6;
    const hasRow = model.rowBg[rb]! > 0;
    const rr = model.rowBg[rb + 1]!, rg = model.rowBg[rb + 2]!, rbl = model.rowBg[rb + 3]!, rs = model.rowBg[rb + 4]!, rgr = model.rowBg[rb + 5]!;
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      if (!solid[i] || depthIn[i]! > stripReach) continue;
      const p = i * 4, lr = LINEAR[rgb[p]!]!, lg = LINEAR[rgb[p + 1]!]!, lb = LINEAR[rgb[p + 2]!]!, gr = grain[i]! / 255;
      const bg = nearestSideCluster(model, x, y, 1, lr, lg, lb, gr);
      const fg = nearestSideCluster(model, x, y, 0, lr, lg, lb, gr);
      const localBgMatch = bg.valid && fg.valid
        && (bg.dist <= 2.1 * bg.spread + 0.03 || isShadedBg(lr, lg, lb, bg.mr, bg.mg, bg.mb, 0.55, 0.025))
        && bg.grainDiff <= 2.2 * bg.grainSpread + 0.04
        && fg.dist > Math.max(0.055, 1.9 * bg.dist);
      // Same-row horizontal match catches a strip of horizon/sea/sky sticking sideways onto a head or shoulder.
      const rowDist = hasRow ? Math.hypot(lr - rr, lg - rg, lb - rbl) : Infinity;
      const rowBgMatch = hasRow && fg.valid
        && rowDist <= 2.0 * rs + 0.028
        && Math.abs(gr - rgr) <= 0.06
        && fg.dist > Math.max(0.06, 2.0 * rowDist);
      if (localBgMatch || rowBgMatch) bgCand[i] = 1;
      if (rowBgMatch) rowCand[i] = 1;
    }
  }
  const seen = new Uint8Array(n);
  const stack: number[] = [];
  const rgbStep = (a: number, b: number) => Math.hypot(rgb[a * 4]! - rgb[b * 4]!, rgb[a * 4 + 1]! - rgb[b * 4 + 1]!, rgb[a * 4 + 2]! - rgb[b * 4 + 2]!);
  for (let start = 0; start < n; start += 1) {
    if (!bgCand[start] || seen[start]) continue;
    let outEdge = 0, outSeamless = 0, inEdge = 0, inSharp = 0, rowHits = 0, holdsTap = false;
    const comp: number[] = [];
    stack.length = 0;
    stack.push(start); seen[start] = 1;
    while (stack.length > 0) {
      const i = stack.pop()!;
      comp.push(i);
      if (rowCand[i]) rowHits += 1;
      if (i === tapIdx) holdsTap = true;
      const x = i % width, y = (i - x) / width;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (!solid[j]) {
          outEdge += 1;
          const ox = Math.max(0, Math.min(width - 1, nx + (nx - x) * 2)), oy = Math.max(0, Math.min(height - 1, ny + (ny - y) * 2));
          if (rgbStep(i, oy * width + ox) <= 22) outSeamless += 1;
        } else if (bgCand[j]) {
          if (!seen[j]) { seen[j] = 1; stack.push(j); }
        } else {
          inEdge += 1;
          const ix = Math.max(0, Math.min(width - 1, nx + (nx - x) * 2)), iy = Math.max(0, Math.min(height - 1, ny + (ny - y) * 2));
          if (rgbStep(i, iy * width + ix) >= 24) inSharp += 1;
        }
      }
    }
    if (holdsTap || outEdge === 0 || comp.length < 16 || comp.length > area * 0.25) continue;
    const seamlessShare = outSeamless / outEdge;
    const sharpInner = inEdge > 0 && inSharp / inEdge >= (isPerson ? 0.55 : 0.45);
    // A narrow horizon band (sea/sky) meets its own row band seamlessly on its outer end even when its top/bottom
    // edges sit on the horizon line itself.
    const horizonStrip = rowHits >= comp.length * 0.6 && outSeamless >= Math.max(4, outEdge * 0.18) && inEdge > 0 && inSharp / inEdge >= 0.65;
    if ((seamlessShare >= (isPerson ? 0.55 : 0.45) && sharpInner) || horizonStrip) {
      for (const i of comp) solid[i] = 0;
      changed = true;
    }
  }

  // 1B: Foreign draped object on a monolithic non-person body (e.g. a beige throw blanket draped over a green sofa).
  if (isPerson || area < 12_000) return changed;
  let bx0 = width, bx1 = -1, by0 = height, by1 = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (solid[y * width + x]) {
    if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
  }
  const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1;
  // Wide monolithic furniture/bodies (not tall lamps or narrow stems).
  if (bw < bh * 1.25 || area < bw * bh * 0.42) return changed;
  // Measure dominant interior colour of the body (in 12 hue bins + neutral).
  const binW = new Float64Array(13), binR = new Float64Array(13), binG = new Float64Array(13), binB = new Float64Array(13);
  let totalIn = 0;
  for (let y = by0; y <= by1; y += 2) for (let x = bx0; x <= bx1; x += 2) {
    const i = y * width + x;
    if (!solid[i] || depthIn[i]! < 4) continue;
    const p = i * 4, r = rgb[p]!, g = rgb[p + 1]!, b = rgb[p + 2]!;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), ch = max - min;
    const bin = ch < 12 ? 12 : Math.round((((max === r ? (g - b) / ch : max === g ? 2 + (b - r) / ch : 4 + (r - g) / ch) * 60 + 360) % 360) / 30) % 12;
    binW[bin]! += 1; binR[bin]! += LINEAR[r]!; binG[bin]! += LINEAR[g]!; binB[bin]! += LINEAR[b]!; totalIn += 1;
  }
  if (totalIn < 100) return changed;
  let domBin = 0, domWeight = 0;
  for (let b = 0; b < 12; b += 1) {
    const w = binW[b]! + binW[(b + 1) % 12]! + binW[(b + 11) % 12]!;
    if (w > domWeight) { domWeight = w; domBin = b; }
  }
  // Only when one chromatic material clearly dominates the body (>= 50% within +/- 1 hue bin).
  if (domWeight < totalIn * 0.50) return changed;
  const domBins = new Set([domBin, (domBin + 1) % 12, (domBin + 11) % 12]);
  let drSum = 0, dgSum = 0, dbSum = 0;
  for (const b of domBins) { drSum += binR[b]!; dgSum += binG[b]!; dbSum += binB[b]!; }
  const domR = drSum / domWeight, domG = dgSum / domWeight, domB = dbSum / domWeight;
  const domLuma = 0.2126 * domR + 0.7152 * domG + 0.0722 * domB;
  const foreign = new Uint8Array(n);
  for (let y = by0; y <= by1; y += 1) for (let x = bx0; x <= bx1; x += 1) {
    const i = y * width + x;
    if (!solid[i]) continue;
    const p = i * 4, r = rgb[p]!, g = rgb[p + 1]!, b = rgb[p + 2]!;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), ch = max - min;
    const lr = LINEAR[r]!, lg = LINEAR[g]!, lb = LINEAR[b]!;
    const dCol = Math.hypot(lr - domR, lg - domG, lb - domB);
    if (ch < 8) {
      // Bright neutral/off-white throw draped over a darker chromatic body (never detach dark creases).
      const pxLuma = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
      if (pxLuma > domLuma + 0.14 && dCol >= 0.12) foreign[i] = 1;
      continue;
    }
    const h = ((max === r ? (g - b) / ch : max === g ? 2 + (b - r) / ch : 4 + (r - g) / ch) * 60 + 360) % 360;
    const dHue = Math.abs(((h - domBin * 30 + 540) % 360) - 180);
    if (dHue >= 34 && dCol >= 0.07) foreign[i] = 1;
  }
  seen.fill(0);
  for (let start = 0; start < n; start += 1) {
    if (!foreign[start] || seen[start]) continue;
    let touchesOut = false, holdsTap = false, seam = 0, sharpSeam = 0;
    const comp: number[] = [];
    stack.length = 0;
    stack.push(start); seen[start] = 1;
    while (stack.length > 0) {
      const i = stack.pop()!;
      comp.push(i);
      if (i === tapIdx) holdsTap = true;
      const x = i % width, y = (i - x) / width;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (!solid[j]) touchesOut = true;
        else if (foreign[j]) { if (!seen[j]) { seen[j] = 1; stack.push(j); } }
        else { seam += 1; if (rgbStep(i, j) >= 18) sharpSeam += 1; }
      }
    }
    if (holdsTap || !touchesOut || comp.length < area * 0.025 || comp.length > area * 0.35) continue;
    if (seam > 0 && sharpSeam / seam >= 0.5) {
      for (const i of comp) solid[i] = 0;
      changed = true;
    }
  }
  return changed;
}

/**
 * Stage 2: opens enclosed background holes inside `solid` (wall between plant leaves, backdrop between hair curls,
 * floor inside a strap or handle) when colour AND grain match the surrounding outside background and a contrasting
 * rim surrounds the gap.
 *
 * Non-porous objects (backpacks, mugs, lamps) only open unshaded exact local background matches so dark interior
 * shadows (a backpack's zipper pocket, a lamp's metal joint, dark coffee) are never punched. Porous objects (foliage,
 * curly hair with >= 3 strict gaps) and smooth-wall outer bays also open lightly shaded wall pixels of the exact same
 * chromaticity.
 */
function openEnclosedHoles(
  solid: Uint8Array, rgb: Uint8Array, grain: Uint8Array, model: SideModel,
  width: number, height: number, tapIdx: number, isPerson: boolean,
): void {
  const n = width * height;
  let area = 0;
  for (let i = 0; i < n; i += 1) if (solid[i]) area += 1;
  if (area < 200) return;
  const longSide = Math.max(width, height);
  const rimReach = Math.min(84, Math.max(16, Math.round(longSide * 0.06)));
  const depthIn = stepsTo(solid, 0, width, height, rimReach + 1);

  const strictCand = new Uint8Array(n);
  const shadedCand = new Uint8Array(n);
  for (let y = 2; y < height - 2; y += 1) {
    for (let x = 2; x < width - 2; x += 1) {
      const i = y * width + x;
      if (!solid[i]) continue;
      const p = i * 4, lr = LINEAR[rgb[p]!]!, lg = LINEAR[rgb[p + 1]!]!, lb = LINEAR[rgb[p + 2]!]!, gr = grain[i]! / 255;
      const bg = nearestSideCluster(model, x, y, 1, lr, lg, lb, gr);
      const fg = nearestSideCluster(model, x, y, 0, lr, lg, lb, gr);
      if (!bg.valid || !fg.valid) continue;
      const pxLuma = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
      const bgLuma = 0.2126 * bg.mr + 0.7152 * bg.mg + 0.0722 * bg.mb;
      // Never punch a bright specular glint brighter than the surrounding backdrop.
      if (pxLuma > bgLuma * 1.15 + 0.03) continue;
      if (bg.grainDiff > 1.85 * bg.grainSpread + 0.042) continue;
      const strictDist = isPerson ? Math.min(0.055, 1.6 * bg.spread + 0.022) : Math.min(0.072, 1.8 * bg.spread + 0.024);
      if (bg.spread <= 0.13 && bg.dist <= strictDist && pxLuma >= bgLuma * 0.74 && fg.dist >= Math.max(0.085, 2.1 * bg.dist)) {
        strictCand[i] = 1;
      } else if (!isPerson && gr <= 0.055 && bg.grainDiff <= 0.045
        && isShadedBg(lr, lg, lb, bg.mr, bg.mg, bg.mb, 0.42, 0.020)
        && fg.dist >= Math.max(0.11, 2.0 * bg.dist)) {
        shadedCand[i] = 1;
      }
    }
  }

  const seen = new Uint8Array(n);
  const stack: number[] = [];
  const rgbStep = (a: number, b: number) => Math.hypot(rgb[a * 4]! - rgb[b * 4]!, rgb[a * 4 + 1]! - rgb[b * 4 + 1]!, rgb[a * 4 + 2]! - rgb[b * 4 + 2]!);

  const collect = (cand: Uint8Array, allowShaded: boolean) => {
    seen.fill(0);
    const found: { cells: number[]; nearOut: boolean; touchesOut: boolean; outSeamless: number; outEdge: number }[] = [];
    for (let start = 0; start < n; start += 1) {
      if (!cand[start] || !solid[start] || seen[start]) continue;
      let rim = 0, contrasted = 0, nearCount = 0, holdsTap = false, touchesOut = false, outEdge = 0, outSeamless = 0;
      const comp: number[] = [];
      stack.length = 0;
      stack.push(start); seen[start] = 1;
      while (stack.length > 0) {
        const i = stack.pop()!;
        comp.push(i);
        if (i === tapIdx) holdsTap = true;
        if (depthIn[i]! <= rimReach) nearCount += 1;
        const x = i % width, y = (i - x) / width;
        for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const j = ny * width + nx;
          if (!solid[j]) {
            touchesOut = true;
            outEdge += 1;
            const ox = Math.max(0, Math.min(width - 1, nx + (nx - x) * 2)), oy = Math.max(0, Math.min(height - 1, ny + (ny - y) * 2));
            if (rgbStep(i, oy * width + ox) <= 26) outSeamless += 1;
            continue;
          }
          if (cand[j]) { if (!seen[j]) { seen[j] = 1; stack.push(j); } continue; }
          rim += 1;
          let stepMax = rgbStep(i, j);
          for (let k = 1; k <= 3 && stepMax < 24; k += 1) {
            const ix = nx + (nx - x) * k, iy = ny + (ny - y) * k;
            if (ix < 0 || iy < 0 || ix >= width || iy >= height || !solid[iy * width + ix]) break;
            stepMax = Math.max(stepMax, rgbStep(i, iy * width + ix));
          }
          if (stepMax >= 24) contrasted += 1;
        }
      }
      const maxShare = isPerson ? 0.25 : 0.30;
      if (holdsTap || comp.length < 18 || comp.length > area * maxShare) continue;
      // Non-touching isolated interior holes require a crisp, high-contrast rim all around so folds/pockets stay closed.
      const minContrast = isPerson ? (touchesOut ? 0.68 : 0.78) : (touchesOut ? (allowShaded ? 0.45 : 0.50) : 0.70);
      if (rim === 0 || contrasted / rim < minContrast) continue;
      found.push({ cells: comp, nearOut: touchesOut || nearCount >= comp.length * 0.45, touchesOut, outSeamless, outEdge });
    }
    return found;
  };

  // Pass 1: strict unshaded background holes.
  const strictComps = collect(strictCand, false);
  const porous = strictComps.length >= 3;
  let openedStrict = 0;
  for (const { cells, nearOut } of strictComps) {
    if (!nearOut && !porous) continue;
    for (const i of cells) solid[i] = 0;
    openedStrict += 1;
  }

  // Pass 2: shaded smooth-wall bays (wall behind dense leaves on a porous plant, or a shaded wall bay seamlessly open
  // to the outside wall). Never runs on interior pockets of non-porous objects like a backpack zipper or mug coffee.
  const combined = new Uint8Array(n);
  let anyShaded = false;
  for (let i = 0; i < n; i += 1) {
    if (solid[i] && (strictCand[i] || shadedCand[i])) {
      combined[i] = 1;
      if (shadedCand[i]) anyShaded = true;
    }
  }
  if (!anyShaded) return;
  const shadedComps = collect(combined, true);
  for (const { cells, touchesOut, outSeamless, outEdge } of shadedComps) {
    const seamlessOuterBay = touchesOut && outEdge > 0 && outSeamless / outEdge >= 0.42;
    if (!porous && !seamlessOuterBay) continue;
    for (const i of cells) solid[i] = 0;
  }
  void openedStrict;
}

/**
 * Stage 3: follows thin parts (cables, handles, legs, stems, straps) outward from where they leave `solid`.
 * Every followed pixel must stand out sharply from local background on BOTH flanks of a narrow cross-section,
 * preventing any leak into wide walls, tables, floors, or cast shadows.
 */
function followThinParts(
  solid: Uint8Array, rgb: Uint8Array, grain: Uint8Array, model: SideModel,
  width: number, height: number, isPerson: boolean,
): Uint8Array | null {
  if (isPerson) return null;
  const n = width * height;
  let bodyArea = 0;
  for (let i = 0; i < n; i += 1) if (solid[i]) bodyArea += 1;
  if (bodyArea < 256) return null;
  const longSide = Math.max(width, height);
  const maxHalfW = Math.max(8, Math.min(28, Math.round(longSide * 0.012)));
  const maxBranchPx = Math.min(28_000, Math.round(bodyArea * 0.14));
  const maxSteps = Math.max(60, Math.round(longSide * 0.55));
  const distOut = stepsTo(solid, 1, width, height, 6);

  const rgbStep = (a: number, b: number) => Math.hypot(rgb[a * 4]! - rgb[b * 4]!, rgb[a * 4 + 1]! - rgb[b * 4 + 1]!, rgb[a * 4 + 2]! - rgb[b * 4 + 2]!);

  // Returns the local flank luminance (>= 0) when `(x, y)` lies on a narrow contrasting ridge whose two symmetric local
  // flanks (`±half` along one of 4 axes) belong to the SAME local background surface (`flankDiff <= 44`) and stand
  // cleanly apart from `(x, y)` (`>= 34`) with matching contrast polarity; otherwise -1.
  const DIRS: readonly (readonly [number, number])[] = [[1, 0], [0, 1], [1, 1], [1, -1]];
  const HALVES = [5, 8, 12, Math.max(16, maxHalfW)];
  const thinFlankLuma = (x: number, y: number): number => {
    const center = y * width + x, cp = center * 4;
    const cLuma = 0.2126 * rgb[cp]! + 0.7152 * rgb[cp + 1]! + 0.0722 * rgb[cp + 2]!;
    for (const [dx, dy] of DIRS) {
      const diag = dx !== 0 && dy !== 0;
      for (const h of HALVES) {
        const s = diag ? Math.max(4, Math.round(h * 0.72)) : h;
        const px = x + dx * s, py = y + dy * s;
        const nx = x - dx * s, ny = y - dy * s;
        if (px < 0 || py < 0 || px >= width || py >= height || nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const pj = py * width + px, nj = ny * width + nx;
        if (solid[pj] || solid[nj]) continue;
        if (rgbStep(pj, nj) > 44) continue;
        if (rgbStep(center, pj) < 34 || rgbStep(center, nj) < 34) continue;
        const pLuma = 0.2126 * rgb[pj * 4]! + 0.7152 * rgb[pj * 4 + 1]! + 0.0722 * rgb[pj * 4 + 2]!;
        const nLuma = 0.2126 * rgb[nj * 4]! + 0.7152 * rgb[nj * 4 + 1]! + 0.0722 * rgb[nj * 4 + 2]!;
        // Same-polarity ridge (both flanks brighter than a dark cord, or both darker than a bright cord) or strong chromatic ridge.
        if ((pLuma - cLuma) * (nLuma - cLuma) >= -64) {
          const pLin = 0.2126 * LINEAR[rgb[pj * 4]!]! + 0.7152 * LINEAR[rgb[pj * 4 + 1]!]! + 0.0722 * LINEAR[rgb[pj * 4 + 2]!]!;
          const nLin = 0.2126 * LINEAR[rgb[nj * 4]!]! + 0.7152 * LINEAR[rgb[nj * 4 + 1]!]! + 0.0722 * LINEAR[rgb[nj * 4 + 2]!]!;
          return 0.5 * (pLin + nLin);
        }
      }
    }
    return -1;
  };
  const isThinContrast = (x: number, y: number): boolean => thinFlankLuma(x, y) >= 0;

  // Nearest solid body pixel colour within 6px of an exit pixel.
  const nearBodyColor = (x: number, y: number): LinearRgb | null => {
    let sr = 0, sg = 0, sb = 0, c = 0;
    for (let dy = -6; dy <= 6; dy += 2) for (let dx = -6; dx <= 6; dx += 2) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const j = ny * width + nx;
      if (!solid[j]) continue;
      const p = j * 4;
      sr += LINEAR[rgb[p]!]!; sg += LINEAR[rgb[p + 1]!]!; sb += LINEAR[rgb[p + 2]!]!; c += 1;
    }
    return c ? [sr / c, sg / c, sb / c] : null;
  };

  const visited = new Uint8Array(n);
  const added = new Uint8Array(n);
  // Single reusable branch marker cleared in O(branch.length) so scanning contour exits allocates zero O(n) buffers.
  const inBranch = new Uint8Array(n);

  // Scan contour exits (2..4 px outside solid).
  for (let y = 4; y < height - 4; y += 2) {
    for (let x = 4; x < width - 4; x += 2) {
      const start = y * width + x;
      if (distOut[start] < 2 || distOut[start] > 4) continue;
      if (visited[start] || added[start]) continue;
      const flankLuma = thinFlankLuma(x, y);
      if (flankLuma < 0) continue;
      const p = start * 4, sr = LINEAR[rgb[p]!]!, sg = LINEAR[rgb[p + 1]!]!, sb = LINEAR[rgb[p + 2]!]!;
      const body = nearBodyColor(x, y);
      const bodyDist = body ? Math.hypot(sr - body[0], sg - body[1], sb - body[2]) : Infinity;
      const sameBodyHue = body !== null && isShadedBg(sr, sg, sb, body[0], body[1], body[2], 0.14, 0.06);
      const pxLuma = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
      // Either matches/shades the body's colour where it exits (yellow cord, wooden leg, tan strap, green stem)
      // or is a high-contrast dark cord leaving the body against its actual local flanks.
      const darkCord = pxLuma < flankLuma * 0.42 && pxLuma < 0.15;
      if (bodyDist > 0.22 && !sameBodyHue && !darkCord) continue;

      // Scan up to 3px ahead along thin ridges so a 1..2px specular highlight or shadow transition does not break a cord.
      const branch: number[] = [start];
      const branchDepth: number[] = [1];
      visited[start] = 1;
      let runR = sr, runG = sg, runB = sb;
      let head = 0;
      let minX = x, maxX = x, minY = y, maxY = y;
      while (head < branch.length && branch.length < maxBranchPx) {
        const i = branch[head]!, d = branchDepth[head]!;
        head += 1;
        const ix = i % width, iy = (i - ix) / width;
        if (d >= maxSteps) continue;
        const ip = i * 4;
        runR = runR * 0.75 + LINEAR[rgb[ip]!]! * 0.25;
        runG = runG * 0.75 + LINEAR[rgb[ip + 1]!]! * 0.25;
        runB = runB * 0.75 + LINEAR[rgb[ip + 2]!]! * 0.25;
        for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
          if (!dx && !dy) continue;
          const nx = ix + dx, ny = iy + dy;
          if (nx < 1 || ny < 1 || nx >= width - 1 || ny >= height - 1) continue;
          const j = ny * width + nx;
          if (solid[j] || visited[j] || added[j]) continue;
          const jp = j * 4, lr = LINEAR[rgb[jp]!]!, lg = LINEAR[rgb[jp + 1]!]!, lb = LINEAR[rgb[jp + 2]!]!;
          // Allow gradual brightness changes along the cord (shadow -> sunlight) as long as step-to-step shift is bounded.
          if (Math.hypot(lr - runR, lg - runG, lb - runB) > 0.34) continue;
          if (!isThinContrast(nx, ny)) continue;
          visited[j] = 1;
          branch.push(j);
          branchDepth.push(d + 1);
          if (nx < minX) minX = nx; if (nx > maxX) maxX = nx;
          if (ny < minY) minY = ny; if (ny > maxY) maxY = ny;
        }
      }
      if (branch.length < 28 || branch.length >= maxBranchPx) continue;
      // Verify elongated thin geometry + crisp flank edges so fuzzy shadows or broad background objects are never added.
      const span = Math.hypot(maxX - minX, maxY - minY);
      if (span < 20 || branch.length > span * maxHalfW * 1.25) continue;
      for (const i of branch) inBranch[i] = 1;
      let rim = 0, sharp = 0;
      for (const i of branch) {
        const ix = i % width, iy = (i - ix) / width;
        for (const [nx, ny] of [[ix - 1, iy], [ix + 1, iy], [ix, iy - 1], [ix, iy + 1]] as const) {
          const j = ny * width + nx;
          if (solid[j] || inBranch[j]) continue;
          rim += 1;
          const ox = Math.max(0, Math.min(width - 1, nx + (nx - ix) * 2)), oy = Math.max(0, Math.min(height - 1, ny + (ny - iy) * 2));
          if (rgbStep(i, oy * width + ox) >= 20) sharp += 1;
        }
      }
      for (const i of branch) inBranch[i] = 0;
      if (rim === 0 || sharp / rim < 0.55) continue;
      for (const i of branch) {
        added[i] = 1;
        // Bridge the 1..4px exit gap back to `solid` so thin cords stay connected through downstream matting.
        if (distOut[i]! <= 4) {
          let cur = i;
          for (let step = 0; step < 4 && distOut[cur]! > 0; step += 1) {
            const cx = cur % width, cy = (cur - cx) / width;
            let best = cur, bestD = distOut[cur]!;
            for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]] as const) {
              if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
              const j = ny * width + nx;
              if (distOut[j]! < bestD) { bestD = distOut[j]!; best = j; }
            }
            if (best === cur || bestD === 0) break;
            added[best] = 1;
            cur = best;
          }
        }
      }
    }
  }
  let anyAdded = false;
  for (let i = 0; i < n; i += 1) if (added[i]) { solid[i] = 1; anyAdded = true; }
  return anyAdded ? added : null;
}

/** Clears faint islands not joined to `THING`, using only a frontier queue over `OPEN` pixels. */
function dropLoose(covered: Float32Array, kind: Uint8Array, width: number, height: number): void {
  const joined = new Uint8Array(covered.length);
  const queue: number[] = [];
  for (let i = 0; i < kind.length; i += 1) {
    if (kind[i] !== THING) continue;
    joined[i] = 1;
    const x = i % width, y = (i - x) / width;
    // Only seed THING pixels bordering the OPEN band so interior pixels never bloat the queue.
    if ((x > 0 && kind[i - 1] !== THING) || (x + 1 < width && kind[i + 1] !== THING)
      || (y > 0 && kind[i - width] !== THING) || (y + 1 < height && kind[i + width] !== THING)) queue.push(i);
  }
  let head = 0;
  while (head < queue.length) {
    const i = queue[head++]!, x = i % width;
    for (let dy = -width; dy <= width; dy += width) for (let dx = -1; dx <= 1; dx += 1) {
      const p = i + dy + dx;
      if (p < 0 || p >= joined.length || x + dx < 0 || x + dx >= width || joined[p] || covered[p]! < 0.16) continue;
      joined[p] = 1; queue.push(p);
    }
  }
  for (let i = 0; i < covered.length; i += 1) {
    if (joined[i] || covered[i] === 0) continue;
    const x = i % width, y = (i - x) / width;
    let beside = false;
    for (let yy = Math.max(0, y - 2); yy <= Math.min(height - 1, y + 2) && !beside; yy += 1) {
      for (let xx = Math.max(0, x - 2); xx <= Math.min(width - 1, x + 2); xx += 1) {
        if (joined[yy * width + xx]) { beside = true; break; }
      }
    }
    if (!beside) covered[i] = 0;
  }
}

/** Cropped padded box ready to transfer to a worker without detaching the caller's full mask or photo. */
export interface TappedThingEdgeCrop {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly fullW: number;
  readonly fullH: number;
  readonly objShort: number;
  readonly solid: Uint8Array;
  readonly rgb: Uint8Array;
  readonly options: TappedThingEdgeOptions;
}

/** Extracts the padded crop around `mask >= 0.5`; null when the mask is empty or mismatched. */
export function cropTappedThingEdge(
  mask: Float32Array,
  photo: FullEdgePhoto,
  options: TappedThingEdgeOptions = {},
): TappedThingEdgeCrop | null {
  const { width: fullW, height: fullH, data: full } = photo;
  if (fullW < 4 || fullH < 4 || mask.length !== fullW * fullH || full.length < mask.length * 4) return null;
  let left = fullW, right = -1, top = fullH, foot = -1;
  for (let y = 0; y < fullH; y += 1) {
    const row = y * fullW;
    for (let x = 0; x < fullW; x += 1) if (mask[row + x]! >= 0.5) {
      if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; foot = y;
    }
  }
  if (right < 0) return null;
  const objW = right - left + 1, objH = foot - top + 1, objLong = Math.max(objW, objH), objShort = Math.min(objW, objH);
  const fullLong = Math.max(fullW, fullH);
  const padCap = fullLong > 3200 ? 320 : 480;
  const pad = Math.min(padCap, Math.max(85, Math.round(objLong * (options.isPerson ? 0.20 : 0.34))));
  left = Math.max(0, left - pad); top = Math.max(0, top - pad);
  right = Math.min(fullW - 1, right + pad); foot = Math.min(fullH - 1, foot + pad);
  const width = right - left + 1, height = foot - top + 1, n = width * height;
  const solid = new Uint8Array(n), rgb = new Uint8Array(n * 4);
  for (let y = 0; y < height; y += 1) {
    const from = (y + top) * fullW + left;
    rgb.set(full.subarray(from * 4, (from + width) * 4), y * width * 4);
    for (let x = 0; x < width; x += 1) if (mask[from + x]! >= 0.5) solid[y * width + x] = 1;
  }
  return { left, top, width, height, fullW, fullH, objShort, solid, rgb, options };
}

/** Scatters a refined crop back into a full document-sized mask. */
export function applyTappedThingCrop(crop: Pick<TappedThingEdgeCrop, 'left' | 'top' | 'width' | 'height' | 'fullW' | 'fullH'>, values: Float32Array): Float32Array {
  const { left, top, width, height, fullW, fullH } = crop;
  const out = new Float32Array(fullW * fullH);
  for (let y = 0; y < height; y += 1) {
    out.set(values.subarray(y * width, (y + 1) * width), (y + top) * fullW + left);
  }
  return out;
}

/** Runs Stages 1 & 2 on a bounded working grid when the crop exceeds ~4.5 MP so 24 MP photos stay fast and light. */
function runTopologyStages(
  solid: Uint8Array, rgb: Uint8Array, grain: Uint8Array, model: SideModel,
  width: number, height: number, tapIdx: number, isPerson: boolean, baseReach: number,
): void {
  const n = width * height;
  if (n <= 4_500_000) {
    trimAttachedClutter(solid, rgb, grain, model, width, height, tapIdx, isPerson);
    openEnclosedHoles(solid, rgb, grain, model, width, height, tapIdx, isPerson);
    return;
  }
  const ds = Math.max(2, Math.ceil(Math.sqrt(n / 2_400_000)));
  const sw = Math.max(4, Math.floor(width / ds)), sh = Math.max(4, Math.floor(height / ds));
  const sn = sw * sh;
  const sSolid = new Uint8Array(sn), sRgb = new Uint8Array(sn * 4);
  for (let sy = 0; sy < sh; sy += 1) {
    const y = sy * ds;
    for (let sx = 0; sx < sw; sx += 1) {
      const src = y * width + sx * ds, dst = sy * sw + sx;
      sSolid[dst] = solid[src]!;
      sRgb[dst * 4] = rgb[src * 4]!; sRgb[dst * 4 + 1] = rgb[src * 4 + 1]!;
      sRgb[dst * 4 + 2] = rgb[src * 4 + 2]!; sRgb[dst * 4 + 3] = rgb[src * 4 + 3]!;
    }
  }
  const sTap = tapIdx >= 0 ? Math.min(sh - 1, Math.floor(Math.floor(tapIdx / width) / ds)) * sw + Math.min(sw - 1, Math.floor((tapIdx % width) / ds)) : -1;
  const sGrain = computeGrain(sRgb, sw, sh);
  const sModel = buildSideModel(sRgb, sGrain, sSolid, sw, sh, Math.max(3, Math.round(baseReach / ds)));
  const before = sSolid.slice();
  trimAttachedClutter(sSolid, sRgb, sGrain, sModel, sw, sh, sTap, isPerson);
  openEnclosedHoles(sSolid, sRgb, sGrain, sModel, sw, sh, sTap, isPerson);
  // Map cleared downsampled pixels back to full-res `solid`; Stage 4 snaps the full-res boundary.
  for (let sy = 0; sy < sh; sy += 1) {
    for (let sx = 0; sx < sw; sx += 1) {
      const idx = sy * sw + sx;
      if (before[idx] && !sSolid[idx]) {
        const yEnd = Math.min(height, (sy + 1) * ds), xEnd = Math.min(width, (sx + 1) * ds);
        for (let y = sy * ds; y < yEnd; y += 1) {
          const row = y * width;
          for (let x = sx * ds; x < xEnd; x += 1) if (row + x !== tapIdx) solid[row + x] = 0;
        }
      }
    }
  }
}

const YIELD_OPEN_STEP = 25_000;
const breathe = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** Prepares Stages 1..4 trimap and open band on a crop; shared by sync (worker) and cooperative async (fallback) paths. */
function prepareMatteState(crop: TappedThingEdgeCrop) {
  const { left, top, width, height, fullW, fullH, objShort, solid, rgb, options } = crop;
  const n = width * height;
  const fullLong = Math.max(fullW, fullH);
  const tapIdx = options.point
    ? Math.max(0, Math.min(height - 1, Math.floor(options.point.y) - top)) * width + Math.max(0, Math.min(width - 1, Math.floor(options.point.x) - left))
    : -1;
  const isPerson = options.isPerson === true;
  const grain = computeGrain(rgb, width, height);
  const baseReach = Math.min(Math.max(5, Math.min(14, Math.round(fullLong * 0.0045))), Math.max(3, Math.floor(objShort * 0.16)));
  const model = buildSideModel(rgb, grain, solid, width, height, Math.max(4, baseReach));
  return { width, height, n, tapIdx, isPerson, grain, baseReach, model, solid, rgb, behind: options.behindColor ?? null };
}

function buildOpenTrimap(state: ReturnType<typeof prepareMatteState>, thinAdded: Uint8Array | null) {
  const { width, height, n, grain, baseReach, model, solid, rgb } = state;
  const maxBand = Math.min(24, Math.max(baseReach * 2, Math.round(baseReach * 3.2)));
  const depthIn = stepsTo(solid, 0, width, height, Math.min(255, maxBand + 2));
  const distOut = stepsTo(solid, 1, width, height, Math.min(255, maxBand + 2));
  const kind = new Uint8Array(n), unlike = new Uint8Array(n);
  // Quantized 1-byte hold/tells cut 192 MB of full-frame Float32Arrays to 48 MB on 24 MP crops.
  const holdU8 = new Uint8Array(n), tellsU8 = new Uint8Array(n);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, dIn = depthIn[i]!, dOut = distOut[i]!;
      // Followed thin parts (cables, stems, straps) are narrower than `baseReach`: keep their interior centerline
      // as THING so Stage 4 preserves them with their own crisp anti-aliased edge instead of dissolving them.
      if (thinAdded?.[i]) {
        kind[i] = dIn >= 2 ? THING : OPEN;
        holdU8[i] = Math.round(0.08 * 1000);
        tellsU8[i] = 255;
        continue;
      }
      if (solid[i] && dIn > maxBand) { kind[i] = THING; continue; }
      if (!solid[i] && dOut > maxBand) continue;
      const p = i * 4, lr = LINEAR[rgb[p]!]!, lg = LINEAR[rgb[p + 1]!]!, lb = LINEAR[rgb[p + 2]!]!, gr = grain[i]! / 255;
      const bg = nearestSideCluster(model, x, y, 1, lr, lg, lb, gr);
      const fg = nearestSideCluster(model, x, y, 0, lr, lg, lb, gr);
      const both = bg.valid && fg.valid;
      const between = both ? Math.hypot(fg.mr - bg.mr, fg.mg - bg.mg, fg.mb - bg.mb) : 0;
      const tellVal = both ? Math.max(0, Math.min(1, (between / (bg.spread + fg.spread + 0.025) - 0.45) / 0.45)) : 0;
      tellsU8[i] = Math.round(tellVal * 255);
      // Adapt band width: narrow on crisp smooth edges, wider on hairy/furry/blurry transitions.
      const localReach = Math.max(3, Math.min(baseReach + (gr > 0.08 ? 3 : 0), maxBand));
      const deep = Math.min(1, (solid[i] ? dIn : dOut) / Math.max(1, localReach));
      holdU8[i] = Math.min(255, Math.round((0.015 + 0.16 * deep * deep) * 1000));
      if (solid[i]) {
        const strip = both && bg.dist < 2.0 * bg.spread + 0.035 && fg.dist > 1.8 * bg.dist;
        kind[i] = dIn <= localReach || strip ? OPEN : THING;
        if (strip) holdU8[i] = 15;
      } else if (dOut <= localReach) {
        kind[i] = OPEN;
      } else if (both && bg.spread < 0.13 && bg.dist > 3.5 * bg.spread + 0.05 && fg.dist < bg.dist) {
        unlike[i] = 1;
      }
    }
  }

  // Hair & fur strands extending outside the coarse contour: thin, never broad background objects.
  const margin = 5;
  for (let y = margin; y < height - margin; y += 1) {
    for (let x = margin; x < width - margin; x += 1) {
      const i = y * width + x;
      if (!unlike[i]) continue;
      let near = 0;
      for (let k = -margin; k <= margin; k += 1) {
        near += unlike[i + k]! + unlike[i + k * width]! + unlike[i + k * (width + 1)]! + unlike[i + k * (width - 1)]!;
      }
      if (near > 28) continue;
      for (let yy = -1; yy <= 1; yy += 1) for (let xx = -1; xx <= 1; xx += 1) {
        const p = i + yy * width + xx;
        if (!solid[p]) { kind[p] = OPEN; holdU8[p] = 15; }
      }
    }
  }

  // Ensure every solid pixel can reach at least one THING seed when small/thin (e.g. distant walker or thin cable).
  let hasThing = false;
  for (let i = 0; i < n; i += 1) if (kind[i] === THING) { hasThing = true; break; }
  if (!hasThing) {
    let maxD = 0;
    for (let i = 0; i < n; i += 1) if (solid[i] && depthIn[i]! > maxD) maxD = depthIn[i]!;
    const core = Math.max(1, maxD - 1);
    for (let i = 0; i < n; i += 1) if (solid[i] && depthIn[i]! >= core) kind[i] = THING;
  }

  const open: number[] = [];
  for (let i = 0; i < n; i += 1) if (kind[i] === OPEN) open.push(i);
  const slot = new Int32Array(n).fill(-1);
  for (let at = 0; at < open.length; at += 1) slot[open[at]!] = at;
  return { kind, holdU8, tellsU8, open, slot };
}

/** Refines a cropped padded box synchronously (for worker execution and tests). */
export function refineTappedThingCrop(crop: TappedThingEdgeCrop): Float32Array {
  const state = prepareMatteState(crop);
  const { width, height, n, tapIdx, isPerson, grain, baseReach, model, solid, rgb, behind } = state;
  runTopologyStages(solid, rgb, grain, model, width, height, tapIdx, isPerson, baseReach);
  const thinAdded = followThinParts(solid, rgb, grain, model, width, height, isPerson);
  const { kind, holdU8, tellsU8, open, slot } = buildOpenTrimap(state, thinAdded);
  return finishMatteSync(width, height, n, solid, rgb, grain, model, baseReach, behind, kind, holdU8, tellsU8, open, slot);
}

/** Cooperative async refinement for main-thread fallback when no worker is available: yields regularly and honors `signal`. */
export async function refineTappedThingCropAsync(crop: TappedThingEdgeCrop, signal: AbortSignal): Promise<Float32Array> {
  signal.throwIfAborted();
  await breathe();
  signal.throwIfAborted();
  const state = prepareMatteState(crop);
  const { width, height, n, tapIdx, isPerson, grain, baseReach, model, solid, rgb, behind } = state;
  await breathe();
  signal.throwIfAborted();
  runTopologyStages(solid, rgb, grain, model, width, height, tapIdx, isPerson, baseReach);
  await breathe();
  signal.throwIfAborted();
  const thinAdded = followThinParts(solid, rgb, grain, model, width, height, isPerson);
  await breathe();
  signal.throwIfAborted();
  const { kind, holdU8, tellsU8, open, slot } = buildOpenTrimap(state, thinAdded);
  await breathe();
  signal.throwIfAborted();
  return finishMatteAsync(width, height, n, solid, rgb, grain, model, baseReach, behind, kind, holdU8, tellsU8, open, slot, signal);
}

function solveOpenRange(
  from: number, to: number, width: number, height: number,
  solid: Uint8Array, rgb: Uint8Array, grain: Uint8Array, model: SideModel,
  kind: Uint8Array, holdU8: Uint8Array, open: readonly number[], longest: number,
  pairs: Float32Array, share: Float32Array, trust: Float32Array,
): void {
  const found = new Float32Array(RAYS * 2 * 4);
  let pr = 0, pg = 0, pb = 0, mixed = 0;
  const misfit = (table: Float32Array, thing: number, ground: number): number => {
    const br = table[ground]!, bg = table[ground + 1]!, bb = table[ground + 2]!;
    const dr = table[thing]! - br, dg = table[thing + 1]! - bg, db = table[thing + 2]! - bb;
    const apart = dr * dr + dg * dg + db * db;
    mixed = apart < 1e-5 ? 0.5 : Math.max(0, Math.min(1, ((pr - br) * dr + (pg - bg) * dg + (pb - bb) * db) / apart));
    return Math.hypot(Math.sqrt(pr) - Math.sqrt(br + mixed * dr), Math.sqrt(pg) - Math.sqrt(bg + mixed * dg), Math.sqrt(pb) - Math.sqrt(bb + mixed * db));
  };
  const colorAt = (i: number, side: number, at: number, steps: number) => {
    let cnt = 0, sr = 0, sg = 0, sb = 0;
    const x = i % width, y = (i - x) / width;
    for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy += 1) {
      for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx += 1) {
        const p = yy * width + xx;
        if (kind[p] !== side) continue;
        cnt += 1; sr += LINEAR[rgb[p * 4]!]!; sg += LINEAR[rgb[p * 4 + 1]!]!; sb += LINEAR[rgb[p * 4 + 2]!]!;
      }
    }
    found[at] = sr / cnt; found[at + 1] = sg / cnt; found[at + 2] = sb / cnt; found[at + 3] = steps;
  };
  for (let at = from; at < to; at += 1) {
    const i = open[at]!, x = i % width, y = (i - x) / width;
    pr = LINEAR[rgb[i * 4]!]!; pg = LINEAR[rgb[i * 4 + 1]!]!; pb = LINEAR[rgb[i * 4 + 2]!]!;
    let things = 0, grounds = 0;
    const turn = ((x % 3) + (y % 3) * 3) / TURNS;
    for (let ray = 0; ray < RAYS; ray += 1) {
      const angle = (ray + turn) * (2 * Math.PI) / RAYS, dx = Math.cos(angle), dy = Math.sin(angle);
      let wantThing = true, wantGround = true;
      for (let step = 1; step <= longest && (wantThing || wantGround); step += 1) {
        const px = Math.round(x + dx * step), py = Math.round(y + dy * step);
        if (px < 0 || py < 0 || px >= width || py >= height) break;
        const p = py * width + px, side = kind[p]!;
        if (side === THING && wantThing) { wantThing = false; colorAt(p, THING, things * 4, step); things += 1; }
        else if (side === GROUND && wantGround) { wantGround = false; colorAt(p, GROUND, (RAYS + grounds) * 4, step); grounds += 1; }
      }
    }
    if (things === 0) {
      const fg = nearestSideCluster(model, x, y, 0, pr, pg, pb, grain[i]! / 255);
      if (fg.valid) { found[0] = fg.mr; found[1] = fg.mg; found[2] = fg.mb; found[3] = longest; things = 1; }
    }
    if (grounds === 0) {
      const bg = nearestSideCluster(model, x, y, 1, pr, pg, pb, grain[i]! / 255);
      if (bg.valid) { found[RAYS * 4] = bg.mr; found[RAYS * 4 + 1] = bg.mg; found[RAYS * 4 + 2] = bg.mb; found[RAYS * 4 + 3] = longest; grounds = 1; }
    }
    let best = Infinity;
    const held = solid[i]!, holdVal = holdU8[i]! / 1000;
    share[at] = held;
    for (let f = 0; f < things; f += 1) for (let k = 0; k < grounds; k += 1) {
      const thing = f * 4, ground = (RAYS + k) * 4;
      const cost = misfit(found, thing, ground) + 0.0012 * (found[thing + 3]! + found[ground + 3]!) + holdVal * Math.abs(mixed - held);
      if (cost >= best) continue;
      best = cost; share[at] = mixed;
      for (let c = 0; c < 3; c += 1) { pairs[at * 6 + c] = found[thing + c]!; pairs[at * 6 + 3 + c] = found[ground + c]!; }
    }
    if (best < Infinity) trust[at] = 1;
  }
}

function settleOpenRange(
  from: number, to: number, width: number, height: number,
  solid: Uint8Array, rgb: Uint8Array, holdU8: Uint8Array, tellsU8: Uint8Array,
  open: readonly number[], slot: Int32Array, pairs: Float32Array, share: Float32Array, trust: Float32Array,
  settled: Float32Array, sure: Float32Array, colors: Float32Array, near: readonly number[],
): void {
  const own = new Float32Array(6);
  let pr = 0, pg = 0, pb = 0, mixed = 0, apart = 0;
  const misfit = (table: Float32Array, thing: number, ground: number): number => {
    const br = table[ground]!, bg = table[ground + 1]!, bb = table[ground + 2]!;
    const dr = table[thing]! - br, dg = table[thing + 1]! - bg, db = table[thing + 2]! - bb;
    apart = dr * dr + dg * dg + db * db;
    mixed = apart < 1e-5 ? 0.5 : Math.max(0, Math.min(1, ((pr - br) * dr + (pg - bg) * dg + (pb - bb) * db) / apart));
    return Math.hypot(Math.sqrt(pr) - Math.sqrt(br + mixed * dr), Math.sqrt(pg) - Math.sqrt(bg + mixed * dg), Math.sqrt(pb) - Math.sqrt(bb + mixed * db));
  };
  for (let at = from; at < to; at += 1) {
    const i = open[at]!, x = i % width, y = (i - x) / width;
    pr = LINEAR[rgb[i * 4]!]!; pg = LINEAR[rgb[i * 4 + 1]!]!; pb = LINEAR[rgb[i * 4 + 2]!]!;
    const held = solid[i]!, holdVal = holdU8[i]! / 1000, tellVal = tellsU8[i]! / 255;
    let c0 = Infinity, c1 = Infinity, c2 = Infinity, a0 = -1, a1 = -1, a2 = -1;
    for (let k = 0; k < near.length; k += 2) {
      const px = x + near[k]!, py = y + near[k + 1]!;
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const other = slot[py * width + px]!;
      if (other < 0 || !trust[other]) continue;
      const cost = misfit(pairs, other * 6, other * 6 + 3) + 0.001 * (Math.abs(near[k]!) + Math.abs(near[k + 1]!)) + 0.03 * Math.abs(mixed - share[other]!) + holdVal * Math.abs(mixed - held);
      if (cost < c0) { c2 = c1; a2 = a1; c1 = c0; a1 = a0; c0 = cost; a0 = other; }
      else if (cost < c1) { c2 = c1; a2 = a1; c1 = cost; a1 = other; }
      else if (cost < c2) { c2 = cost; a2 = other; }
    }
    settled[at] = held;
    colors.set([pr, pg, pb], at * 3);
    if (a0 < 0) continue;
    own.fill(0);
    const fromIds = [a0, a1, a2].filter((other) => other >= 0);
    for (const other of fromIds) for (let c = 0; c < 6; c += 1) own[c]! += pairs[other * 6 + c]! / fromIds.length;
    const off = misfit(own, 0, 3);
    const told = tellVal * Math.exp(-((off / 0.09) ** 2)) * Math.min(1, Math.max(0, (Math.sqrt(apart) - 0.018) / 0.055));
    settled[at] = held + told * (mixed - held);
    sure[at] = 0.05 + told * Math.exp(-off * 14);
    if (told > 0.45 && mixed < 0.98) colors.set(own.subarray(0, 3), at * 3);
  }
}

function finalizeCropAlpha(
  width: number, height: number, n: number, rgb: Uint8Array, behind: LinearRgb | null,
  kind: Uint8Array, slot: Int32Array, settled: Float32Array, sure: Float32Array, colors: Float32Array,
): Float32Array {
  const covered = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const at = slot[i]!;
    if (at < 0) { covered[i] = kind[i]!; continue; }
    const x = i % width, y = (i - x) / width;
    let sum = 0, weights = 0;
    for (let yy = Math.max(0, y - 2); yy <= Math.min(height - 1, y + 2); yy += 1) {
      for (let xx = Math.max(0, x - 2); xx <= Math.min(width - 1, x + 2); xx += 1) {
        const p = yy * width + xx, other = slot[p]!;
        const change = Math.abs(rgb[p * 4]! - rgb[i * 4]!) + Math.abs(rgb[p * 4 + 1]! - rgb[i * 4 + 1]!) + Math.abs(rgb[p * 4 + 2]! - rgb[i * 4 + 2]!);
        const weight = (p === i ? 2 : 1) * (other < 0 ? 1 : sure[other]!) * Math.exp(-change / 22);
        sum += weight * (other < 0 ? kind[p]! : settled[other]!); weights += weight;
      }
    }
    const value = weights > 0 ? sum / weights : settled[at]!;
    covered[i] = value < 0.03 ? 0 : value > 0.97 ? 1 : value;
  }
  dropLoose(covered, kind, width, height);
  if (behind) {
    for (let i = 0; i < n; i += 1) {
      const value = covered[i]!;
      if (value === 0 || value === 1) continue;
      const at = slot[i]!;
      if (at < 0) continue;
      let along = 0, whole = 0;
      for (let c = 0; c < 3; c += 1) {
        const step = LINEAR[rgb[i * 4 + c]!]! - behind[c]!;
        along += (colors[at * 3 + c]! - behind[c]!) * step; whole += step * step;
      }
      if (whole > 0.002) covered[i] = Math.max(value * value, Math.min(Math.sqrt(value), value * along / whole));
    }
  }
  return covered;
}

const NEAR_OFFSETS = (() => {
  const near: number[] = [];
  for (const yy of [-5, -2, 0, 2, 5]) for (const xx of [-5, -2, 0, 2, 5]) near.push(xx, yy);
  return near;
})();

function finishMatteSync(
  width: number, height: number, n: number, solid: Uint8Array, rgb: Uint8Array, grain: Uint8Array, model: SideModel,
  baseReach: number, behind: LinearRgb | null, kind: Uint8Array, holdU8: Uint8Array, tellsU8: Uint8Array, open: readonly number[], slot: Int32Array,
): Float32Array {
  const pairs = new Float32Array(open.length * 6), share = new Float32Array(open.length), trust = new Float32Array(open.length);
  const longest = Math.max(24, baseReach * 6);
  solveOpenRange(0, open.length, width, height, solid, rgb, grain, model, kind, holdU8, open, longest, pairs, share, trust);
  const settled = new Float32Array(open.length), sure = new Float32Array(open.length), colors = new Float32Array(open.length * 3);
  settleOpenRange(0, open.length, width, height, solid, rgb, holdU8, tellsU8, open, slot, pairs, share, trust, settled, sure, colors, NEAR_OFFSETS);
  return finalizeCropAlpha(width, height, n, rgb, behind, kind, slot, settled, sure, colors);
}

async function finishMatteAsync(
  width: number, height: number, n: number, solid: Uint8Array, rgb: Uint8Array, grain: Uint8Array, model: SideModel,
  baseReach: number, behind: LinearRgb | null, kind: Uint8Array, holdU8: Uint8Array, tellsU8: Uint8Array, open: readonly number[], slot: Int32Array,
  signal: AbortSignal,
): Promise<Float32Array> {
  const pairs = new Float32Array(open.length * 6), share = new Float32Array(open.length), trust = new Float32Array(open.length);
  const longest = Math.max(24, baseReach * 6);
  for (let from = 0; from < open.length; from += YIELD_OPEN_STEP) {
    solveOpenRange(from, Math.min(open.length, from + YIELD_OPEN_STEP), width, height, solid, rgb, grain, model, kind, holdU8, open, longest, pairs, share, trust);
    await breathe();
    signal.throwIfAborted();
  }
  const settled = new Float32Array(open.length), sure = new Float32Array(open.length), colors = new Float32Array(open.length * 3);
  for (let from = 0; from < open.length; from += YIELD_OPEN_STEP) {
    settleOpenRange(from, Math.min(open.length, from + YIELD_OPEN_STEP), width, height, solid, rgb, holdU8, tellsU8, open, slot, pairs, share, trust, settled, sure, colors, NEAR_OFFSETS);
    await breathe();
    signal.throwIfAborted();
  }
  return finalizeCropAlpha(width, height, n, rgb, behind, kind, slot, settled, sure, colors);
}

/**
 * Full-photo refinement of `mask` (0..1, `photo.width` × `photo.height`): opens holes between leaves/curls, trims
 * attached horizon strips & draped throws, follows thin parts leaving the body, and solves soft edges in linear light.
 */
export function refineTappedThingOnFullPhoto(
  mask: Float32Array,
  photo: FullEdgePhoto,
  options: TappedThingEdgeOptions = {},
): Float32Array {
  const crop = cropTappedThingEdge(mask, photo, options);
  return crop ? applyTappedThingCrop(crop, refineTappedThingCrop(crop)) : mask;
}

/** Cooperative async variant used on the main thread when no worker is available; yields between stages and aborts mid-run. */
export async function refineTappedThingOnFullPhotoAsync(
  mask: Float32Array,
  photo: FullEdgePhoto,
  options: TappedThingEdgeOptions,
  signal: AbortSignal,
): Promise<Float32Array> {
  signal.throwIfAborted();
  const crop = cropTappedThingEdge(mask, photo, options);
  if (!crop) return mask;
  const refined = await refineTappedThingCropAsync(crop, signal);
  signal.throwIfAborted();
  return applyTappedThingCrop(crop, refined);
}
