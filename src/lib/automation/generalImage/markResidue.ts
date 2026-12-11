import { encodedLuma } from './photoPhysicsProfile';

/**
 * Measured leftover lettering after a removal. A remove-mark fill can leave ink the matte never
 * covered, and the visual critic has repeatedly called such drafts clean (C04's M fragments on the
 * backdrop). Residue is measured, not judged: pixels of the grounded ink core that still carry the
 * mark's own chroma. One local fill over just those pixels runs; whatever survives it is reported
 * so a "clean" verdict cannot stand against it.
 */
interface ResidueRaster { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

export interface MarkResidueCounters { reached: number; chromatic: number; fired: number; filled: number; persisted: number }

/** Tooling and tests read these; production never branches on them. */
export const MARK_RESIDUE_COUNTERS: MarkResidueCounters = { reached: 0, chromatic: 0, fired: 0, filled: 0, persisted: 0 };

const MIN_CORE_PIXELS = 200;
const MIN_INK_CHROMA = 40;
const SATURATED = 30;
/** Below this many residual pixels the leftover is anti-aliasing, not a visible fragment. */
export const MIN_RESIDUE_PIXELS = 24;
const FILL_ITERATIONS = 400;

const chroma = (data: ResidueRaster['data'], o: number): [number, number] => {
  const luma = encodedLuma(data as Uint8Array, o);
  return [data[o]! - luma, data[o + 2]! - luma];
};

/** The mark's ink chroma, or null unless the core is chromatic lettering. */
export function measureInkChroma(source: ResidueRaster, core: Uint8Array): [number, number] | null {
  const cr: number[] = [], cb: number[] = [];
  // Only the core's chromatic pixels sample the ink; a detector can sweep neutral structure into a core.
  const d = source.data;
  for (let p = 0; p < core.length; p++) {
    if (!core[p]) continue;
    const o = p * 4;
    if (Math.max(d[o]!, d[o + 1]!, d[o + 2]!) - Math.min(d[o]!, d[o + 1]!, d[o + 2]!) < SATURATED) continue;
    const [r, b] = chroma(d, o);
    cr.push(r); cb.push(b);
  }
  if (cr.length < MIN_CORE_PIXELS) return null;
  const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;
  const ink: [number, number] = [median(cr), median(cb)];
  return Math.hypot(ink[0], ink[1]) >= MIN_INK_CHROMA ? ink : null;
}

/** Core pixels inside the write scope whose result still carries the ink's chroma. */
export function measureMarkResidue(
  source: ResidueRaster,
  result: ResidueRaster,
  core: Uint8Array,
  allowed: Uint8Array,
): Readonly<{ mask: Uint8Array; pixels: number; ink: Uint8Array }> | null {
  const ink = measureInkChroma(source, core);
  if (!ink) return null;
  const inkLength = Math.hypot(ink[0], ink[1]);
  const mask = new Uint8Array(core.length), inked = new Uint8Array(core.length);
  let pixels = 0;
  for (let p = 0; p < core.length; p++) {
    if (!core[p]) continue;
    const [r, b] = chroma(result.data, p * 4);
    // Along the ink hue by at least half its strength, and closer to the ink than to neutral.
    const along = (r * ink[0] + b * ink[1]) / inkLength;
    if (along < inkLength / 2 || Math.hypot(r - ink[0], b - ink[1]) > inkLength / 2) continue;
    inked[p] = 255;
    if (allowed[p] !== 255) continue;
    mask[p] = 255;
    pixels++;
  }
  return { mask, pixels, ink: inked };
}

/**
 * Harmonic fill over the residue (grown one pixel for its anti-aliased edge) from the surrounding
 * result pixels. Writes only inside `allowed`; every other byte is the input's.
 */
export function fillMarkResidue(
  result: ResidueRaster,
  residue: Uint8Array,
  allowed: Uint8Array,
  /** Ink the fill may not write (outside the scope) and must not sample either. */
  avoid?: Uint8Array,
): Readonly<{ raster: { width: number; height: number; data: Uint8Array }; written: Uint8Array }> {
  const { width, height } = result;
  const written = new Uint8Array(residue.length);
  let left = width, top = height, right = -1, bottom = -1;
  for (let p = 0; p < residue.length; p++) {
    if (!residue[p]) continue;
    const x = p % width, y = (p - x) / width;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const q = ny * width + nx;
      if (allowed[q] !== 255) continue;
      written[q] = 255;
      left = Math.min(left, nx); right = Math.max(right, nx); top = Math.min(top, ny); bottom = Math.max(bottom, ny);
    }
  }
  const data = new Uint8Array(result.data);
  if (right < 0) return { raster: { width, height, data }, written };
  const values = new Float32Array(residue.length * 3);
  for (let p = 0; p < residue.length; p++) for (let c = 0; c < 3; c++) values[p * 3 + c] = data[p * 4 + c]!;
  const steps = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
  const neighbours = (p: number) => {
    const x = p % width, y = (p - x) / width;
    const out: number[] = [];
    for (const [dx, dy] of steps) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && nx < width && ny >= 0 && ny < height) out.push(ny * width + nx);
    }
    return out;
  };
  // Onion-peel start: each unknown takes the mean of its already settled neighbours, edge inward,
  // so no ink colour seeds the iteration.
  const settled = written.map((value, p) => value || avoid?.[p] ? 0 : 1);
  let front: number[] = [];
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) if (written[y * width + x]) front.push(y * width + x);
  while (front.length) {
    const next: number[] = [], ready: number[] = [];
    for (const p of front) (neighbours(p).some(q => settled[q]) ? ready : next).push(p);
    if (!ready.length) break;
    for (const p of ready) {
      let r = 0, g = 0, b = 0, n = 0;
      for (const q of neighbours(p)) if (settled[q]) { r += values[q * 3]!; g += values[q * 3 + 1]!; b += values[q * 3 + 2]!; n++; }
      values[p * 3] = r / n; values[p * 3 + 1] = g / n; values[p * 3 + 2] = b / n;
    }
    for (const p of ready) settled[p] = 1;
    front = next;
  }
  for (let iteration = 0; iteration < FILL_ITERATIONS; iteration++) {
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
      const p = y * width + x;
      if (!written[p]) continue;
      let r = 0, g = 0, b = 0, n = 0;
      for (const q of neighbours(p)) {
        if (!written[q] && avoid?.[q]) continue;
        r += values[q * 3]!; g += values[q * 3 + 1]!; b += values[q * 3 + 2]!; n++;
      }
      if (n) { values[p * 3] = r / n; values[p * 3 + 1] = g / n; values[p * 3 + 2] = b / n; }
    }
  }
  for (let p = 0; p < residue.length; p++) {
    if (!written[p]) continue;
    for (let c = 0; c < 3; c++) data[p * 4 + c] = Math.max(0, Math.min(255, Math.round(values[p * 3 + c]!)));
  }
  return { raster: { width, height, data }, written };
}

/**
 * Measure residue, fill it once, and measure again. Returns null when the core is not chromatic
 * lettering or the residue is below MIN_RESIDUE_PIXELS, so ordinary drafts are untouched.
 */
export function settleMarkResidue(
  source: ResidueRaster,
  result: ResidueRaster,
  core: Uint8Array,
  allowed: Uint8Array,
  counters: MarkResidueCounters = MARK_RESIDUE_COUNTERS,
): Readonly<{
  before: number;
  raster: { width: number; height: number; data: Uint8Array };
  written: Uint8Array;
  after: number;
  remaining: Uint8Array | null;
}> | null {
  counters.reached++;
  const measured = measureMarkResidue(source, result, core, allowed);
  if (!measured) return null;
  counters.chromatic++;
  if (measured.pixels < MIN_RESIDUE_PIXELS) return null;
  counters.fired++;
  const filled = fillMarkResidue(result, measured.mask, allowed, measured.ink);
  const again = measureMarkResidue(source, filled.raster, core, allowed)!;
  if (again.pixels < MIN_RESIDUE_PIXELS) counters.filled++; else counters.persisted++;
  return {
    before: measured.pixels, raster: filled.raster, written: filled.written, after: again.pixels,
    remaining: again.pixels >= MIN_RESIDUE_PIXELS ? again.mask : null,
  };
}

/** A finding's box in pixels. */
export interface ResidueBox { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** A draft pixel is ink when its chroma projects onto the ink's at this share of the ink's strength. */
export const UNMASKED_RESIDUE_SHARE = 0.5;
/** Residue within this city-block distance of the matte is a ring's reach; farther out is not. */
export const UNMASKED_RESIDUE_NEAR_PX = 4;

/**
 * Ink the draft still shows outside the matte, inside a finding's box. `measureMarkResidue` counts
 * only the grounded core, but on live removals the ink the critic named lay outside the matte, mostly
 * more than a ring's reach away. Measure only: `mask` is 1 within UNMASKED_RESIDUE_NEAR_PX of the
 * matte, 2 beyond it, 0 elsewhere. Null unless the core is chromatic lettering.
 */
export function measureUnmaskedMarkResidue(
  source: ResidueRaster,
  draft: ResidueRaster,
  core: Uint8Array,
  box: ResidueBox,
  /** The area the removal wrote; the core when omitted. */
  matte: Uint8Array = core,
  share = UNMASKED_RESIDUE_SHARE,
): Readonly<{ ink: [number, number]; pixels: number; near: number; far: number; mask: Uint8Array }> | null {
  const ink = measureInkChroma(source, core);
  if (!ink) return null;
  const { width, height } = draft;
  const inkLength = Math.hypot(ink[0], ink[1]);
  const mask = new Uint8Array(core.length);
  const left = Math.max(0, Math.floor(box.x)), top = Math.max(0, Math.floor(box.y));
  const right = Math.min(width, Math.ceil(box.x + box.width)), bottom = Math.min(height, Math.ceil(box.y + box.height));
  if (right <= left || bottom <= top) return { ink, pixels: 0, near: 0, far: 0, mask };
  // City-block distance to the matte, up to the near band, over the box grown by that band: a
  // shortest path never leaves the rectangle spanned by its ends, so matte farther out cannot reach.
  const reach = UNMASKED_RESIDUE_NEAR_PX;
  const gl = Math.max(0, left - reach), gt = Math.max(0, top - reach);
  const gw = Math.min(width, right + reach) - gl, gh = Math.min(height, bottom + reach) - gt;
  const distance = new Uint8Array(gw * gh).fill(255);
  let front: number[] = [];
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    if (!matte[(gt + y) * width + gl + x]) continue;
    distance[y * gw + x] = 0;
    front.push(y * gw + x);
  }
  for (let d = 1; d <= reach && front.length; d++) {
    const next: number[] = [];
    for (const q of front) {
      const x = q % gw, y = (q - x) / gw;
      for (const n of [x > 0 ? q - 1 : -1, x < gw - 1 ? q + 1 : -1, y > 0 ? q - gw : -1, y < gh - 1 ? q + gw : -1]) {
        if (n < 0 || distance[n] !== 255) continue;
        distance[n] = d;
        next.push(n);
      }
    }
    front = next;
  }
  let near = 0, far = 0;
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const p = y * width + x;
    if (matte[p]) continue;
    const [r, b] = chroma(draft.data, p * 4);
    if ((r * ink[0] + b * ink[1]) / inkLength < share * inkLength) continue;
    if (distance[(y - gt) * gw + x - gl]! <= reach) { mask[p] = 1; near++; } else { mask[p] = 2; far++; }
  }
  return { ink, pixels: near + far, near, far, mask };
}
