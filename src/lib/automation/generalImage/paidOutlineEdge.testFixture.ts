// Drawn products whose edge is known exactly, photographed large and outlined on a small canvas the way a provider does.
// Everything near an edge is set in photo pixels (noise, shadow, thin parts), so a small drawing has the edges of a large one.
import { replaceSubjectBackground } from '@/lib/selection/subjectBackgroundFill';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { admitPaidOutline, PAID_OUTLINE_ADMISSION, type OutlineMapping, type PaidOutlineRaster } from './paidOutlineMatte';

type Rgb = readonly [number, number, number];
export interface EdgeScene {
  readonly product: Rgb;
  readonly backdrop: Rgb;
  readonly shadow?: boolean;
  /** Depth of the product's weave in levels; 5 when absent. */
  readonly weave?: number;
}
const productTone = (scene: EdgeScene, x: number, y: number, channel: number) =>
  Math.max(0, Math.min(255, Math.round(scene.product[channel]! + (scene.weave ?? 5) * Math.sin(x / 9) * Math.sin(y / 11))));

export const EDGE_SCENES: Readonly<Record<string, EdgeScene>> = {
  'dark product, contact shadow': { product: [58, 62, 70], backdrop: [226, 226, 224], shadow: true },
  'mid-grey product, contact shadow': { product: [140, 140, 142], backdrop: [226, 226, 224], shadow: true },
  'dark product, light grey sweep': { product: [58, 62, 70], backdrop: [226, 226, 224] },
  'blue product, beige sweep': { product: [70, 105, 160], backdrop: [222, 206, 182] },
  'pale product, pale sweep': { product: [236, 235, 232], backdrop: [222, 222, 221] },
};

/** Whether a point, in photo pixels from the centre, is product. */
export type EdgeShape = (x: number, y: number, size: number) => boolean;

const tilted = (shape: EdgeShape): EdgeShape => {
  const cos = Math.cos(Math.PI / 60), sin = Math.sin(Math.PI / 60);
  return (x, y, size) => shape(x * cos + y * sin, -x * sin + y * cos, size);
};

export const EDGE_SHAPES: Readonly<Record<string, EdgeShape>> = {
  box: tilted((x, y, size) => Math.abs(x) < 0.26 * size && Math.abs(y) < 0.35 * size),
  'handle and slots': tilted((x, y, size) => {
    if (Math.abs(x) < 0.22 * size && y > -0.15 * size && y < 0.35 * size) {
      for (let k = 0; k < 6; k++) if (Math.abs(x) < 0.14 * size && Math.abs(y - (0.05 * k - 0.05) * size) < 6) return false;
      return true;
    }
    return y < -0.14 * size && Math.abs(Math.hypot(x / 0.14, (y + 0.15 * size) / 0.18) - size) < 72;
  }),
};

/** Share of each pixel covered by the product, from 16 samples where its corner samples differ. */
export function edgeCoverage(shape: EdgeShape, width: number, height = width): Float32Array {
  const out = new Float32Array(width * height), size = Math.max(width, height);
  const at = (x: number, y: number) => Number(shape(x - width / 2, y - height / 2, size));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sample = (k: number) => at(x + (k % 4 + 0.5) / 4, y + ((k >> 2) + 0.5) / 4), corners = sample(0) + sample(3) + sample(12) + sample(15);
    let hits = 4 * corners;
    if (corners % 4) for (let k = hits = 0; k < 16; k++) hits += sample(k);
    out[y * width + x] = hits / 16;
  }
  return out;
}

/** The photo, with sensor noise. `beside` paints another object of the product's own colour, which is not product. */
export function edgePhoto(coverage: Float32Array, width: number, scene: EdgeScene, beside?: (x: number, y: number) => boolean): PaidOutlineRaster {
  const height = coverage.length / width, rgba = new Uint8Array(coverage.length * 4).fill(255);
  let seed = 7;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const lowest = new Int32Array(width).fill(-1);
  for (let i = 0; i < coverage.length; i++) if (coverage[i]! > 0.5) lowest[i % width] = Math.floor(i / width);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, a = beside?.(x, y) ? 1 : coverage[i]!, foot = lowest[x]!;
    const shade = (1 - 0.06 * y / height) * (scene.shadow && foot >= 0 && y >= foot - 2 ? 1 - 0.45 * Math.exp(-Math.max(0, y - foot) / 40) : 1);
    for (let c = 0; c < 3; c++) {
      const front = productTone(scene, x, y, c), back = Math.round(scene.backdrop[c]! * shade);
      const mixed = a === 1 ? front : a === 0 ? back : encodeLinear(a * SRGB8_TO_LINEAR[front]! + (1 - a) * SRGB8_TO_LINEAR[back]!);
      const noise = 1.5 * Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random());
      rgba[i * 4 + c] = Math.max(0, Math.min(255, Math.round(mixed + noise)));
    }
  }
  return { width, height, rgba };
}

/** The photo out of focus: its light averaged twice each way over `2 * radius + 1` pixels. */
export function outOfFocus({ width, height, rgba }: PaidOutlineRaster, radius: number): PaidOutlineRaster {
  const out = new Uint8Array(rgba.length).fill(255), last = width * height - 1;
  for (let c = 0; c < 3; c++) {
    let light = Float32Array.from({ length: width * height }, (_, i) => SRGB8_TO_LINEAR[rgba[i * 4 + c]!]!);
    for (const step of [1, width, 1, width]) {
      const from = light;
      light = from.map((_, i) => {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) sum += from[Math.max(0, Math.min(last, i + k * step))]!;
        return sum / (2 * radius + 1);
      });
    }
    light.forEach((value, i) => { out[i * 4 + c] = Math.round(encodeLinear(value)); });
  }
  return { width, height, rgba: out };
}

/** Area average onto a smaller grid, the nearest pixel on a larger one; `shift` reads that many photo pixels to the left. */
function shrink(values: ArrayLike<number>, channels: number, width: number, height: number, cw: number, ch: number, shift = 0): Float64Array {
  const out = new Float64Array(cw * ch * channels);
  const starts = (cells: number, size: number) => Array.from({ length: cells + 1 }, (_, i) => Math.floor(i * size / cells));
  const columns = starts(cw, width), rows = starts(ch, height);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) for (let c = 0; c < channels; c++) {
    let sum = 0, count = 0;
    for (let j = rows[y]!; j < Math.max(rows[y]! + 1, rows[y + 1]!); j++) for (let i = columns[x]!; i < Math.max(columns[x]! + 1, columns[x + 1]!); i++) {
      sum += values[(j * width + Math.max(0, i - shift)) * channels + c]!;
      count++;
    }
    out[(y * cw + x) * channels + c] = sum / count;
  }
  return out;
}

/** The product's coverage on a `cw` x `ch` canvas, `shift` photo pixels to the right of where it is. */
export const edgeOutline = (coverage: Float32Array, width: number, cw: number, ch: number, shift = 0): Uint8Array =>
  Uint8Array.from(shrink(coverage, 1, width, coverage.length / width, cw, ch, shift), v => Math.round(255 * v));

/** The outline with a provider's softer rim: one 3x3 binomial blur on its own grid. */
export const softened = (outline: Uint8Array, cw: number): Uint8Array => outline.map((_, i) => {
  const ch = outline.length / cw, x = i % cw, y = (i - x) / cw;
  let sum = 0;
  for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
    sum += (2 - Math.abs(j)) * (2 - Math.abs(k)) * outline[Math.max(0, Math.min(ch - 1, y + j)) * cw + Math.max(0, Math.min(cw - 1, x + k))]!;
  }
  return Math.round(sum / 16);
});

/** The copy of the photo that was sent: `cw` x `ch`, with `pad` canvas pixels of its own border repeated either side. */
export function sentCopy(photo: PaidOutlineRaster, cw: number, ch: number, pad = 0): PaidOutlineRaster {
  const copy = shrink(photo.rgba, 4, photo.width, photo.height, cw, ch), width = cw + 2 * pad, rgba = new Uint8Array(width * ch * 4);
  for (let i = 0; i < rgba.length; i++) {
    const x = Math.max(0, Math.min(cw - 1, (i >> 2) % width - pad)), y = Math.floor((i >> 2) / width);
    rgba[i] = Math.round(copy[(y * cw + x) * 4 + i % 4]!);
  }
  return { width, height: ch, rgba };
}

/** What is admitted when the provider answers `outline`: over the sent copy, all of it `move` canvas pixels to the right. */
export function admitEdge(photo: PaidOutlineRaster, outline: Uint8Array, cw: number, { pad = 0, move = 0, tint = 0 } = {}) {
  const ch = outline.length / cw, carrier = sentCopy(photo, cw, ch, pad), { width } = carrier, rgba = new Uint8Array(carrier.rgba.length);
  for (let y = 0; y < ch; y++) for (let x = 0; x < width; x++) {
    const from = Math.max(0, x - move), i = (y * width + x) * 4;
    for (let c = 0; c < 3; c++) rgba[i + c] = Math.min(255, carrier.rgba[(y * width + from) * 4 + c]! + tint);
    rgba[i + 3] = from >= pad && from < pad + cw ? outline[y * cw + from - pad]! : 0;
  }
  const mapping: OutlineMapping = {
    sourceWidth: photo.width, sourceHeight: photo.height, canvasWidth: width, canvasHeight: ch, mode: pad ? 'pad' : 'resize',
    content: { x: pad, y: 0, width: cw, height: ch },
  };
  return admitPaidOutline({ source: photo, carrier, reply: { width, height: ch, rgba }, mapping, sourcePixelDigest: 'a'.repeat(64) });
}

/** The admitted alpha, or a failure that names the refusal. */
export function admittedAlpha(result: ReturnType<typeof admitPaidOutline>): Uint8Array {
  if (result.status !== 'admitted') throw new Error(`refused: ${result.reason}`);
  return result.alpha;
}

/** The outline enlarged and nothing more: what every photo got before its edge was taken from the photo. */
export const plainEdge = (outline: Uint8Array, cw: number, width: number, height: number): Uint8Array =>
  upsampleAlpha8Bilinear(outline.map(a => (a < PAID_OUTLINE_ADMISSION.traceAlpha ? 0 : a)), cw, outline.length / cw, width, height);

/** Mean RGB error (0..255), within 6 px of the true edge, of the product put on white with `alpha`. */
export function edgeError(photo: PaidOutlineRaster, coverage: Float32Array, scene: EdgeScene, alpha: Uint8Array): number {
  const { width, height, rgba } = photo;
  const out = replaceSubjectBackground({ width, height, rgba, subjectAlpha: alpha, background: [255, 255, 255], shadow: 'none' }).rgba;
  let sum = 0, count = 0;
  for (const i of edgePixels(coverage, width)) {
    const a = coverage[i]!;
    for (let c = 0; c < 3; c++) {
      const front = SRGB8_TO_LINEAR[productTone(scene, i % width, Math.floor(i / width), c)]!;
      sum += Math.abs(out[i * 4 + c]! - encodeLinear(a * front + 1 - a));
      count++;
    }
  }
  return sum / count;
}

/**
 * Light specks and lines inside the product put on white with `alpha`: product pixels at least 20 levels lighter than product
 * within 4 px on both sides of them in their row. A soft edge is a ramp and has none.
 */
export function lightLines(photo: PaidOutlineRaster, coverage: Float32Array, alpha: Uint8Array): number {
  const { width, height, rgba } = photo;
  const out = replaceSubjectBackground({ width, height, rgba, subjectAlpha: alpha, background: [255, 255, 255], shadow: 'none' }).rgba;
  let count = 0;
  for (let y = 0; y < height; y++) for (let x = 4; x < width - 4; x++) {
    const i = y * width + x;
    if (coverage[i]! < 1) continue;
    const darker = (step: number) => [1, 2, 3, 4].some(k => coverage[i + step * k] === 1 && out[i * 4 + 1]! - out[(i + step * k) * 4 + 1]! >= 20);
    if (darker(-1) && darker(1)) count++;
  }
  return count;
}

const edgePixelsOf = new WeakMap<Float32Array, number[]>();
/** Pixels within 6 px of the true edge. */
export function edgePixels(coverage: Float32Array, width: number): number[] {
  const known = edgePixelsOf.get(coverage);
  if (known) return known;
  const height = coverage.length / width, near = new Uint8Array(coverage.length), out: number[] = [];
  const solid = (i: number) => coverage[i]! >= 0.5;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (!(coverage[i]! > 0 && coverage[i]! < 1) && !(x + 1 < width && solid(i) !== solid(i + 1)) && !(y + 1 < height && solid(i) !== solid(i + width))) continue;
    for (let j = Math.max(0, y - 6); j <= Math.min(height - 1, y + 6); j++) near.fill(1, j * width + Math.max(0, x - 6), j * width + Math.min(width, x + 7));
  }
  for (let i = 0; i < near.length; i++) if (near[i]) out.push(i);
  edgePixelsOf.set(coverage, out);
  return out;
}

export const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b), middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

/**
 * Edge error of the plain edge and of the admitted one: two shapes in five scenes, each with an exact outline and with one
 * half an outline pixel to the side.
 */
export function edgeCases(size: number, cells: number, wanted: (name: string) => boolean = () => true) {
  const out: { name: string; before: number; after: number }[] = [];
  for (const [shapeName, shape] of Object.entries(EDGE_SHAPES)) {
    let coverage = null as Float32Array | null;
    for (const [sceneName, scene] of Object.entries(EDGE_SCENES)) {
      let photo = null as PaidOutlineRaster | null;
      for (const shift of [0, size / cells / 2]) {
        const name = `${shapeName}, ${sceneName}, ${shift ? 'half a pixel off' : 'exact'}`;
        if (!wanted(name)) continue;
        coverage ??= edgeCoverage(shape, size);
        photo ??= edgePhoto(coverage, size, scene);
        const outline = edgeOutline(coverage, size, cells, cells, shift);
        out.push({
          name,
          before: edgeError(photo, coverage, scene, plainEdge(outline, cells, size, size)),
          after: edgeError(photo, coverage, scene, admittedAlpha(admitEdge(photo, outline, cells))),
        });
      }
    }
  }
  return out;
}

/** The cases an unguarded edge fit made slightly worse than the plain edge. */
export const EASILY_WORSE = [
  'box, mid-grey product, contact shadow, exact', 'box, pale product, pale sweep, exact', 'handle and slots, pale product, pale sweep, exact',
];
