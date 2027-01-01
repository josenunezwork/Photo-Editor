import { hasRowOfLetters, type LogoRaster } from './methodLocalLettering';

/** The least step that counts as an edge, in levels. */
const EDGE = 6;
/** A round badge: its radius, and the share of its rim that must be there. On a product seen at a slant a round part is an ellipse. */
const ROUND_LEAST = 13, ROUND_MOST = 120, ROUND_MET = 0.8, TURNS = 48;
/** A label or square badge: one side this long, and both sides beside it at least so long. Corners may be rounded by this much. */
const SIDE_LEAST = 24, SIDE_MOST = 420, ARM = 13, ROUNDED = 16;
/** A badge of any other shape is a patch of one color: its colors lie this close, it is this large, and this thick (its pixels for each pixel of rim). */
const PATCH_EVEN = 5, PATCH_LEAST = 900, PATCH_MOST = 0.05, PATCH_THICK = 6;
/** So much of its rim is a hard edge, which rises within a few pixels. A thicker patch may have a little less of a stronger one. */
const RIM_REACH = 5, RIM_STEP = 8, RIM_HARD = 0.9, THICKER = 8, STRONGER_STEP = 14, STRONGER_HARD = 0.85;
/** Outside the product a patch this close to the ground's own color is the ground. */
const GROUND_EVEN = 8;

interface Edges { readonly w: number; readonly h: number; readonly across: Float32Array; readonly down: Float32Array; readonly on: Uint8Array }

/** Every edge of the photo, one pixel thin, with its direction. */
function edgesOf({ width: w, height: h, data }: LogoRaster): Edges {
  const across = new Float32Array(w * h), down = new Float32Array(w * h), on = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    for (let c = 0; c < 3; c++) {
      const at = (dx: number, dy: number) => data[(i + dy * w + dx) * 4 + c]!;
      const a = (2 * (at(1, 0) - at(-1, 0)) + at(1, -1) - at(-1, -1) + at(1, 1) - at(-1, 1)) / 4;
      const d = (2 * (at(0, 1) - at(0, -1)) + at(-1, 1) - at(-1, -1) + at(1, 1) - at(1, -1)) / 4;
      if (a * a + d * d > across[i]! ** 2 + down[i]! ** 2) { across[i] = a; down[i] = d; }
    }
  }
  const size = (i: number) => Math.hypot(across[i]!, down[i]!);
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x, v = size(i);
    if (v < EDGE) continue;
    const a = Math.abs(across[i]!), d = Math.abs(down[i]!), over = a > d * 2 ? 1 : d > a * 2 ? w : across[i]! * down[i]! > 0 ? w + 1 : w - 1;
    if (v >= size(i - over) && v >= size(i + over)) on[i] = 1;
  }
  return { w, h, across, down, on };
}

/** The share of a circle's rim that is an edge pointing to or from its middle. */
function roundness({ w, h, across, down, on }: Edges, cx: number, cy: number, r: number): number {
  let met = 0;
  for (let k = 0; k < TURNS; k++) {
    const turn = k * 2 * Math.PI / TURNS, ux = Math.cos(turn), uy = Math.sin(turn);
    if ([0, -1, 1].some(out => {
      const x = Math.round(cx + (r + out) * ux), y = Math.round(cy + (r + out) * uy), i = y * w + x;
      return x >= 0 && y >= 0 && x < w && y < h && on[i] && Math.abs(across[i]! * ux + down[i]! * uy) >= 0.9 * Math.hypot(across[i]!, down[i]!);
    })) met++;
  }
  return met / TURNS;
}

/** A true circle: every edge votes for the middles it would have, and where enough agree the rim is read. */
function hasRoundBadge(edges: Edges): boolean {
  const { w, h, across, down, on } = edges, cell = 3, cw = Math.ceil(w / cell), ch = Math.ceil(h / cell), rim: number[] = [];
  for (let i = 0; i < on.length; i++) if (on[i]) rim.push(i);
  for (let r = ROUND_LEAST; r <= ROUND_MOST; r = Math.ceil(r * 1.05)) {
    const votes = new Uint16Array(cw * ch);
    for (const i of rim) {
      const x = i % w, y = (i - x) / w, size = Math.hypot(across[i]!, down[i]!);
      for (const out of [-r, r]) {
        const cx = Math.floor((x + across[i]! / size * out) / cell), cy = Math.floor((y + down[i]! / size * out) / cell);
        if (cx >= 0 && cy >= 0 && cx < cw && cy < ch) votes[cy * cw + cx]!++;
      }
    }
    for (let c = 0; c < votes.length; c++) {
      if (votes[c]! < r * 1.2) continue;
      const x = (c % cw + 0.5) * cell, y = (Math.floor(c / cw) + 0.5) * cell;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) for (const dr of [0, -1, 1]) if (roundness(edges, x + dx, y + dy, r + dr) >= ROUND_MET) return true;
    }
  }
  return false;
}

/** Three sides of a box that lies level: a straight edge that turns off at a right angle at both its ends, to the same side. Products have such edges, but seen at a slant or with softer corners. */
function hasLevelBox({ w, h, across, down, on }: Edges): boolean {
  for (const upright of [false, true]) {
    const length = upright ? h : w, lines = upright ? w : h, at = (along: number, line: number) => upright ? along * w + line : line * w + along;
    const [toward, beside] = upright ? [across, down] : [down, across];
    const runs = (i: number) => on[i] && Math.abs(toward[i]!) > 5 * Math.abs(beside[i]!), turns = (i: number) => on[i] && Math.abs(beside[i]!) > 5 * Math.abs(toward[i]!);
    const arm = (along: number, line: number, side: number): number => {
      let long = 0;
      for (let k = 0; k < ARM + 3 && k - long <= 2; k++) {
        const there = line + side * k;
        if (there >= 0 && there < lines && [0, -1, 1].some(o => along + o >= 0 && along + o < length && turns(at(along + o, there)))) long = k + 1;
      }
      return long;
    };
    const turnsOff = (end: number, out: number, line: number, side: number): boolean => {
      for (const o of [-2, -1, 0, 1]) for (const rise of [1, 2, 3]) if (arm(end + o, line + side * rise, side) >= ARM) return true;
      for (let o = 1; o <= ROUNDED; o++) for (const rise of [Math.max(1, o - 3), o, o + 3]) if (arm(end + out * o, line + side * rise, side) >= ARM) return true;
      return false;
    };
    for (let line = 2; line < lines - 2; line++) for (let along = 2, from = -1, last = 0; along <= length - 2; along++) {
      if (along < length - 2 && runs(at(along, line))) { if (from < 0) from = along; last = along; continue; }
      if (from < 0 || along - last <= 3) continue;
      const start = from;
      from = -1;
      if (last - start >= SIDE_LEAST && last - start <= SIDE_MOST && [-1, 1].some(side => turnsOff(start, -1, line, side) && turnsOff(last, 1, line, side))) return true;
    }
  }
  return false;
}

/** The photo with each color the mean of its nine neighbors, so that grain does not break a patch up. */
function smoothed({ width: w, height: h, data }: LogoRaster): Float32Array {
  const out = new Float32Array(w * h * 3);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) for (let c = 0; c < 3; c++) {
    let sum = 0;
    for (let dy = -w; dy <= w; dy += w) for (let dx = -1; dx <= 1; dx++) sum += data[(y * w + x + dy + dx) * 4 + c]!;
    out[(y * w + x) * 3 + c] = sum / 9;
  }
  return out;
}

/** A patch of one color with a hard edge nearly all the way around, whatever its shape. */
function hasEvenPatch(raster: LogoRaster, inside: ArrayLike<number>): boolean {
  const { width: w, height: h } = raster, color = smoothed(raster), owner = new Int32Array(w * h);
  const apart = (i: number, j: number) => Math.max(Math.abs(color[i * 3]! - color[j * 3]!), Math.abs(color[i * 3 + 1]! - color[j * 3 + 1]!), Math.abs(color[i * 3 + 2]! - color[j * 3 + 2]!));
  const within = (x: number, y: number) => x >= 2 && y >= 2 && x < w - 2 && y < h - 2;
  const ground = [0, 1, 2].map(c => {
    const values: number[] = [];
    for (let y = 2; y < h - 2; y += 3) for (let x = 2; x < w - 2; x += 3) if (!inside[y * w + x]) values.push(color[(y * w + x) * 3 + c]!);
    return values.sort((a, b) => a - b)[values.length >> 1] ?? 0;
  });
  const ring = Array.from({ length: 16 }, (_, k) => [Math.round(RIM_REACH * Math.cos(k * Math.PI / 8)), Math.round(RIM_REACH * Math.sin(k * Math.PI / 8))] as const);
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const seed = y * w + x;
    if (owner[seed] || [1, -1, w, -w].some(o => apart(seed, seed + o) > 1.5)) continue;
    const patch = [seed], rim: number[] = [];
    let covered = 0;
    owner[seed] = seed;
    for (let k = 0; k < patch.length; k++) {
      const i = patch[k]!, px = i % w, py = (i - px) / w;
      if (inside[i]) covered++;
      let last = false;
      for (const o of [1, -1, w, -w]) {
        const j = i + o;
        if (owner[j] === seed) continue;
        if (!within(px, py) || owner[j] || apart(j, seed) > PATCH_EVEN) { last = true; continue; }
        owner[j] = seed;
        patch.push(j);
      }
      if (last) rim.push(i);
    }
    const thick = patch.length / rim.length;
    if (patch.length < PATCH_LEAST || patch.length > w * h * PATCH_MOST || thick < PATCH_THICK) continue;
    if (covered < patch.length * 0.1 && ground.every((v, c) => Math.abs(v - color[seed * 3 + c]!) < GROUND_EVEN)) continue;
    const rises = rim.map(i => {
      const px = i % w, py = (i - px) / w;
      return Math.max(...ring.map(([dx, dy]) => within(px + dx, py + dy) ? apart(i + dy * w + dx, seed) : 255));
    });
    const hard = (step: number) => rises.filter(v => v >= step).length / rises.length;
    if (hard(RIM_STEP) >= RIM_HARD || thick >= THICKER && hard(STRONGER_STEP) >= STRONGER_HARD) return true;
  }
  return false;
}

/**
 * Whether anything on the photo, also on the product itself, has the look of a thing laid on: a box that lies level, a true
 * circle, a hard-edged patch of one color, or a row of letters. It is asked before a photo is let go for its shadow, and there
 * a doubt keeps the photo held.
 */
export function hasLaidOnMark(raster: LogoRaster, inside: ArrayLike<number>): boolean {
  const edges = edgesOf(raster);
  return hasLevelBox(edges) || hasRoundBadge(edges) || hasEvenPatch(raster, inside) || hasRowOfLetters(raster);
}
