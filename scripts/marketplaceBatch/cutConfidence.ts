// How far a cutout made on this device can be trusted, measured on the photo itself: does the outline run along edges the
// photo has, is backdrop left inside it, and was anything left outside it. It decides between pass, look and held.
import { backdropOf, edges, groups, soften, spread } from '../catalogue/photoDamage';

export interface CutConfidence {
  /** Share of the outline that lies on an edge of the photo. */
  readonly edgeSupport: number;
  /** Longest stretch of outline without an edge under it, as a share of the outline. */
  readonly openStretch: number;
  /** Largest area inside the cutout that has the backdrop's own color, as a share of the cutout. */
  readonly backdropInside: number;
  /** Edges in the photo that the cutout left outside, against the length of its outline. */
  readonly edgesOutside: number;
  /** The same for faint edges: a pale part of the product, or a shadow, was left outside. */
  readonly faintOutside: number;
  /** Largest colored area left outside that no neutral shadow explains, as a share of the cutout. */
  readonly areaOutside: number;
  /** Whiskers and nicks along the outline, in pixels per outline pixel. */
  readonly ragged: number;
  readonly pieces: number;
  /** Share of the photo's border the cutout touches. */
  readonly atFrame: number;
  /** 90th percentile of the backdrop's own unevenness, in sRGB steps. */
  readonly grain: number;
}

const GRID = 700;
/** The weakest edge, in sRGB steps, that JPEG noise on an even backdrop does not reach. */
const FAINT_EDGE = 7;

/**
 * Set on 305 real shop photos looked at one by one. `look` lets a cutout out for a person to check: every cutout there that
 * had lost a part of its product, or kept a room, fell outside it. `pass` also asks for a backdrop with nothing left on it.
 */
export const CUT_LIMITS = {
  look: { grain: 8, atFrame: 0, edgeSupport: 0.985, openStretch: 0.01, backdropInside: 0.015, edgesOutside: 0.13, areaOutside: 0.012, quietOutside: 0.03 },
  pass: { atFrame: 0, edgeSupport: 0.995, openStretch: 0.003, backdropInside: 0.002, faintOutside: 0.02, areaOutside: 0.002, ragged: 0.3, paleInside: 0.01, difference: 0.003 },
} as const;

function reduced({ width, height, rgba }: { width: number; height: number; rgba: Uint8Array }, alpha: ArrayLike<number>) {
  const step = Math.max(1, Math.ceil(Math.max(width, height) / GRID)), w = Math.floor(width / step), h = Math.floor(height / step);
  const image = new Float32Array(w * h * 3), on = new Uint8Array(w * h), area = step * step;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let dy = 0; dy < step; dy++) for (let dx = 0; dx < step; dx++) {
      const i = (y * step + dy) * width + x * step + dx;
      r += rgba[i * 4]!; g += rgba[i * 4 + 1]!; b += rgba[i * 4 + 2]!; a += alpha[i]!;
    }
    const q = y * w + x;
    image[q * 3] = r / area; image[q * 3 + 1] = g / area; image[q * 3 + 2] = b / area;
    on[q] = +(a / area >= 128);
  }
  return { w, h, on, image: soften(image, w, h) };
}

/** Share of the photo's border the cutout covers, on the photo's own pixels: the reduced grid drops the last row and column. */
function frameShare({ width, height }: { width: number; height: number }, alpha: ArrayLike<number>): number {
  let on = 0;
  for (let x = 0; x < width; x++) on += +(alpha[x]! >= 128) + +(alpha[(height - 1) * width + x]! >= 128);
  for (let y = 1; y < height - 1; y++) on += +(alpha[y * width]! >= 128) + +(alpha[y * width + width - 1]! >= 128);
  return on / (2 * (width + height) - 4);
}

/** `alpha` is 0 to 255 on the photo's own grid. Null when there is no cutout, or no backdrop, to measure. */
export function measureCut(source: { width: number; height: number; rgba: Uint8Array }, alpha: ArrayLike<number>): CutConfidence | null {
  const { w, h, on, image } = reduced(source, alpha), n = w * h, off = Uint8Array.from(on, v => 1 - v);
  if (w < 16 || h < 16) return null;
  const clear = Uint8Array.from(spread(on, w, h, 4), v => 1 - v), core = spread(on, w, h, 2, true);
  let area = 0, open = 0;
  for (let i = 0; i < n; i++) { area += on[i]!; open += clear[i]!; }
  if (!area || open < n * 0.02) return null;
  const field = backdropOf(image, clear, w, h), step = edges(image, w, h);
  const apart = new Float32Array(n), neutral = new Uint8Array(n), grains = new Uint32Array(256);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    let darkest = Infinity, lightest = -Infinity;
    for (let c = 0; c < 3; c++) {
      const back = field(x, y, c), value = image[i * 3 + c]!, ratio = value / Math.max(1, back);
      apart[i] = Math.max(apart[i]!, Math.abs(value - back)); darkest = Math.min(darkest, ratio); lightest = Math.max(lightest, ratio);
    }
    neutral[i] = +(lightest <= 1.02 && lightest - darkest <= 0.08);
    if (clear[i]) grains[Math.min(255, Math.round(apart[i]!))]!++;
  }
  let grain = 0;
  for (let seen = grains[0]!; seen < open * 0.9; seen += grains[grain]!) grain++;
  const share = (mask: Uint8Array, reach: number, of: number) => (groups(mask, spread(mask, w, h, reach), w, h)[0]?.count ?? 0) / of;

  const wall = Math.max(8, grain * 2), beside = spread(Uint8Array.from(step, v => +(v >= wall)), w, h, 2), bare = new Uint8Array(n);
  let outline = 0, supported = 0;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) continue;
    if (!on[i] || (on[i - 1] && on[i + 1] && on[i - w] && on[i + w])) continue;
    outline++;
    if (beside[i]) supported++; else bare[i] = 1;
  }
  const like = Uint8Array.from(core, (v, i) => +(v === 1 && apart[i]! <= Math.max(4, grain)));
  const beyond = Uint8Array.from(step, (v, i) => +(clear[i] === 1 && v >= Math.max(14, grain * 3)));
  const faint = Uint8Array.from(step, (v, i) => +(clear[i] === 1 && v >= FAINT_EDGE));
  const colored = Uint8Array.from(apart, (v, i) => +(clear[i] === 1 && !neutral[i] && v >= Math.max(14, grain * 2)));
  const opened = spread(spread(on, w, h, 2, true), w, h, 2), shut = spread(spread(off, w, h, 2, true), w, h, 2);
  let rough = 0;
  for (let i = 0; i < n; i++) rough += +((on[i] === 1 && !opened[i]) || (off[i] === 1 && !shut[i]));
  const count = (mask: Uint8Array) => mask.reduce((sum, v) => sum + v, 0);
  const least = Math.max(6, area * 0.002), length = Math.max(1, outline);
  return {
    edgeSupport: supported / length, openStretch: share(bare, 2, length), backdropInside: share(spread(like, w, h, 1, true), 1, area),
    edgesOutside: count(beyond) / length, faintOutside: count(faint) / length, areaOutside: share(colored, 1, area), ragged: rough / length,
    pieces: groups(on, on, w, h).filter(piece => piece.count >= least).length, atFrame: frameShare(source, alpha), grain,
  };
}

/** Why a person must look at this cutout, or null when nothing measured speaks against it. */
export function cutDoubt(cut: CutConfidence | null): string | null {
  const limit = CUT_LIMITS.pass;
  if (!cut) return 'there is no backdrop to measure the cutout against';
  if (cut.atFrame > limit.atFrame) return 'the cutout touches the edge of the photo';
  if (cut.faintOutside > limit.faintOutside || cut.areaOutside > limit.areaOutside) return 'something was left outside the cutout: a shadow, or a pale part of the product';
  if (cut.backdropInside > limit.backdropInside) return 'an area inside the cutout has the color of the backdrop';
  if (cut.edgeSupport < limit.edgeSupport || cut.openStretch > limit.openStretch) return 'part of the outline follows no edge in the photo';
  return cut.ragged > limit.ragged ? 'the outline is ragged' : null;
}

/**
 * Why a person must look at a cutout the photo came with. Its backdrop is gone, so only two things can be seen: it is cut off
 * by the frame, or an even pale gray area is left in it, which is how a studio backdrop shows through a hole. A steel or white
 * product can have such an area too; it gets a look.
 */
export function suppliedDoubt(source: { width: number; height: number; rgba: Uint8Array }, alpha: ArrayLike<number>): string | null {
  if (frameShare(source, alpha) > CUT_LIMITS.pass.atFrame) return 'the cutout touches the edge of the photo';
  const { w, h, on, image } = reduced(source, alpha), step = edges(image, w, h), core = spread(on, w, h, 3, true);
  const pale = Uint8Array.from(core, (v, i) => {
    const r = image[i * 3]!, g = image[i * 3 + 1]!, b = image[i * 3 + 2]!, low = Math.min(r, g, b), high = Math.max(r, g, b);
    return +(v === 1 && step[i]! <= 4 && high - low <= 10 && low >= 205 && high <= 250);
  });
  const area = on.reduce((sum, v) => sum + v, 0);
  return (groups(pale, pale, w, h)[0]?.count ?? 0) > area * CUT_LIMITS.pass.paleInside ? 'an even pale area inside the cutout may be backdrop' : null;
}

/** Good enough to show a person in place of no picture. Colored light under a product may be left out, a part with edges of its own may not. */
export function cutUsable(cut: CutConfidence | null): cut is CutConfidence {
  const limit = CUT_LIMITS.look;
  return cut !== null && cut.grain <= limit.grain && cut.atFrame <= limit.atFrame && cut.edgeSupport >= limit.edgeSupport && cut.openStretch <= limit.openStretch
    && cut.backdropInside <= limit.backdropInside && cut.edgesOutside <= limit.edgesOutside && (cut.areaOutside <= limit.areaOutside || cut.edgesOutside <= limit.quietOutside);
}

/** The largest place where two cutouts of one photo disagree, as a share of the first; their outlines may lie a pixel apart. */
export function cutDifference(a: ArrayLike<number>, b: ArrayLike<number>, width: number, height: number): number {
  const apart = new Uint8Array(width * height);
  let area = 0;
  for (let i = 0; i < apart.length; i++) { const on = a[i]! >= 128; area += +on; apart[i] = +(on !== (b[i]! >= 128)); }
  const core = spread(apart, width, height, 1, true);
  return (groups(core, spread(core, width, height, 1), width, height)[0]?.count ?? 0) / Math.max(1, area);
}
