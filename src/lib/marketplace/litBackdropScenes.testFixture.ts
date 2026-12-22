/**
 * Product photos drawn in code with their exact coverage, on backdrops a lamp lights unevenly. Shapes are signed
 * distances, so a scene holds the same picture at any size and its edge is antialiased.
 */
import { squaredDistanceTransform } from './morphology';

type Rgb = readonly [number, number, number];
type Field = (x: number, y: number) => number;

/** Coordinates run from 0 to 1 across the frame; distances are in the same unit, negative inside. */
const box = (cx: number, cy: number, w: number, h: number, r = 0): Field => (x, y) => {
  const dx = Math.abs(x - cx) - w / 2 + r, dy = Math.abs(y - cy) - h / 2 + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
};
const disc = (cx: number, cy: number, r: number): Field => (x, y) => Math.hypot(x - cx, y - cy) - r;
const ring = (cx: number, cy: number, r: number, thick: number): Field => (x, y) => Math.abs(Math.hypot(x - cx, y - cy) - r) - thick / 2;
const union = (...shapes: Field[]): Field => (x, y) => Math.min(...shapes.map(shape => shape(x, y)));

export type SceneShape = 'mug' | 'bottle' | 'box' | 'jar' | 'tube' | 'can' | 'pair' | 'bag' | 'brush';
const SHAPES: Record<SceneShape, Field> = {
  mug: union(box(0.46, 0.55, 0.32, 0.4, 0.03), ring(0.63, 0.53, 0.09, 0.035)),
  bottle: union(box(0.5, 0.2, 0.1, 0.1, 0.012), box(0.5, 0.29, 0.13, 0.12, 0.02), box(0.5, 0.58, 0.26, 0.52, 0.05)),
  box: box(0.54, 0.57, 0.46, 0.36, 0.006),
  jar: union(box(0.48, 0.34, 0.33, 0.1, 0.02), box(0.48, 0.58, 0.38, 0.42, 0.06)),
  tube: union(box(0.52, 0.45, 0.22, 0.56, 0.03), box(0.52, 0.77, 0.16, 0.1, 0.015)),
  can: box(0.42, 0.52, 0.26, 0.5, 0.035),
  pair: union(box(0.32, 0.6, 0.2, 0.38, 0.03), disc(0.68, 0.64, 0.15)),
  bag: union(box(0.5, 0.62, 0.42, 0.36, 0.02), ring(0.5, 0.44, 0.14, 0.007)),
  // Bristles a thousandth of the frame wide stand for hair.
  brush: union(box(0.5, 0.66, 0.24, 0.34, 0.03), ...Array.from({ length: 23 }, (_, i) => box(0.39 + i * 0.01, 0.38, 0.0015, 0.26 - 0.004 * ((i * 7) % 11)))),
};
/** Where the product meets the floor, for its contact shadow: centre and width. */
const FEET: Record<SceneShape, readonly (readonly [number, number, number])[]> = {
  mug: [[0.46, 0.75, 0.32]], bottle: [[0.5, 0.84, 0.26]], box: [[0.54, 0.75, 0.46]], jar: [[0.48, 0.79, 0.38]],
  tube: [[0.52, 0.82, 0.16]], can: [[0.42, 0.77, 0.26]], pair: [[0.32, 0.79, 0.2], [0.68, 0.79, 0.12]], bag: [[0.5, 0.8, 0.42]], brush: [[0.5, 0.83, 0.24]],
};
const LABELS: Record<SceneShape, Field> = {
  mug: disc(0.45, 0.55, 0.07), bottle: box(0.5, 0.6, 0.26, 0.2), box: box(0.54, 0.57, 0.24, 0.14), jar: box(0.48, 0.6, 0.3, 0.17),
  tube: box(0.52, 0.45, 0.15, 0.12), can: box(0.42, 0.52, 0.26, 0.2), pair: box(0.32, 0.6, 0.12, 0.12),
  bag: box(0.5, 0.63, 0.2, 0.14), brush: box(0.5, 0.68, 0.16, 0.1),
};

export interface LitScene {
  readonly name: string;
  readonly shape: SceneShape;
  readonly color: Rgb;
  /** A printed label in this colour; `'backdrop'` prints it in the backdrop's own colour. */
  readonly label?: Rgb | 'backdrop';
  /** How strongly the product shines: a bright strip down its lit side, 0 to 1. */
  readonly gloss?: number;
  /** Share of the backdrop seen through the product's body, 0 to 1. */
  readonly clear?: number;
  readonly backdrop: Rgb;
  /** Lamps on the backdrop: centre, radius of the falloff and gain at the centre (-0.3 darkens by 30%). */
  readonly lamps?: readonly Readonly<{ x: number; y: number; radius: number; gain: number }>[];
  /** Change of light from left to right and from top to bottom. */
  readonly ramp?: readonly [number, number];
  readonly vignette?: number;
  readonly grain?: 'paper' | 'wood';
  readonly shadow?: number;
  /** A floor shadow that ends in an edge of its own: `fades` weakens it towards its sides, `flat` closes the edge all round. */
  readonly hardShadow?: Readonly<{ kind: 'fades' | 'flat'; depth: number }>;
  readonly noise?: number;
  /** JPEG quality; left out for no compression. */
  readonly jpeg?: number;
}

const HOT = { x: 0.5, y: 0.42, radius: 0.3, gain: 0.3 };
/** Scenes the cutout must separate. */
export const LIT_SCENES: readonly LitScene[] = [
  { name: 'mug, hot spot on grey', shape: 'mug', color: [63, 111, 143], label: [233, 228, 218], backdrop: [176, 178, 182], lamps: [HOT], shadow: 0.35, noise: 1.2, jpeg: 88 },
  { name: 'bottle, hot spot on warm grey', shape: 'bottle', color: [47, 143, 106], label: [245, 245, 240], gloss: 0.7, backdrop: [190, 184, 172], lamps: [{ ...HOT, x: 0.62 }], shadow: 0.3, noise: 1.5, jpeg: 85 },
  { name: 'pale tube, hot spot on taupe', shape: 'tube', color: [226, 218, 226], label: [123, 79, 143], backdrop: [146, 140, 132], lamps: [HOT], shadow: 0.35, noise: 1.2, jpeg: 90 },
  { name: 'jar, vignette on cream paper', shape: 'jar', color: [205, 140, 40], label: [246, 241, 230], gloss: 0.5, backdrop: [232, 220, 198], vignette: 0.4, grain: 'paper', shadow: 0.3, noise: 1, jpeg: 88 },
  { name: 'box, side light on blue paper', shape: 'box', color: [194, 69, 60], label: [241, 199, 91], backdrop: [120, 152, 190], ramp: [0.35, 0.1], grain: 'paper', shadow: 0.35, noise: 1, jpeg: 88 },
  { name: 'can, bright top to dim floor', shape: 'can', color: [120, 132, 142], label: [31, 127, 191], gloss: 0.8, backdrop: [222, 222, 220], ramp: [0, -0.3], shadow: 0.35, noise: 1.2, jpeg: 85 },
  { name: 'mug, handle over a hot spot on sage paper', shape: 'mug', color: [120, 52, 44], label: 'backdrop', backdrop: [166, 184, 158], lamps: [{ ...HOT, x: 0.66, y: 0.5 }], grain: 'paper', shadow: 0.3, noise: 1, jpeg: 90 },
  { name: 'bottle, glow on charcoal', shape: 'bottle', color: [212, 168, 60], label: [40, 38, 36], gloss: 0.4, backdrop: [66, 68, 74], lamps: [{ ...HOT, gain: 0.9 }], shadow: 0.4, noise: 1.6, jpeg: 88 },
  { name: 'pair, two lamps on pale grey', shape: 'pair', color: [70, 74, 92], label: [226, 92, 60], backdrop: [198, 200, 202], lamps: [{ x: 0.25, y: 0.35, radius: 0.22, gain: 0.22 }, { x: 0.75, y: 0.45, radius: 0.24, gain: 0.24 }], shadow: 0.3, noise: 1.2, jpeg: 88 },
  { name: 'jar, soft wood grain', shape: 'jar', color: [44, 74, 110], label: [240, 236, 226], gloss: 0.4, backdrop: [196, 160, 120], ramp: [0.12, 0], grain: 'wood', shadow: 0.3, noise: 1, jpeg: 88 },
  { name: 'tube, hot spot, strong JPEG', shape: 'tube', color: [178, 60, 92], label: [246, 240, 240], backdrop: [184, 186, 192], lamps: [HOT], shadow: 0.3, noise: 2.5, jpeg: 60 },
  { name: 'box, hot spot off its corner', shape: 'box', color: [60, 60, 66], label: 'backdrop', backdrop: [172, 170, 166], lamps: [{ x: 0.76, y: 0.38, radius: 0.18, gain: 0.35 }], shadow: 0.35, noise: 1.2, jpeg: 88 },
  { name: 'grey tube on grey, shadow cut off at its rim', shape: 'tube', color: [164, 160, 164], label: [90, 60, 106], backdrop: [134, 130, 122], lamps: [HOT], hardShadow: { kind: 'fades', depth: 0.25 }, noise: 0.6, jpeg: 90 },
];
/** Evenly lit scenes the cutout already separates, which it must not lose. */
export const PLAIN_SCENES: readonly LitScene[] = [
  { name: 'box on plain white', shape: 'box', color: [194, 69, 60], label: [241, 199, 91], backdrop: [250, 250, 250], shadow: 0.25, noise: 0.8, jpeg: 90 },
  { name: 'mug on plain grey', shape: 'mug', color: [63, 111, 143], label: 'backdrop', backdrop: [206, 208, 210], shadow: 0, noise: 0.8, jpeg: 90 },
  { name: 'pair on off-white', shape: 'pair', color: [70, 74, 92], label: [226, 92, 60], backdrop: [240, 238, 234], shadow: 0.2, noise: 0.8, jpeg: 90 },
];
/** What colour and light alone do not settle; measured, never promised. */
export const HARD_SCENES: readonly LitScene[] = [
  { name: 'white tube on white', shape: 'tube', color: [244, 244, 243], backdrop: [250, 250, 249], shadow: 0.12, noise: 0.8, jpeg: 90 },
  { name: 'grey tube on grey, flat shadow with a closed edge', shape: 'tube', color: [164, 160, 164], label: [90, 60, 106], backdrop: [134, 130, 122], lamps: [HOT], hardShadow: { kind: 'flat', depth: 0.12 }, noise: 0.6, jpeg: 90 },
  { name: 'bag with a thin cord handle', shape: 'bag', color: [120, 84, 52], label: [240, 236, 226], backdrop: [184, 186, 190], lamps: [HOT], shadow: 0.3, noise: 1, jpeg: 88 },
  { name: 'brush with loose bristles', shape: 'brush', color: [70, 48, 36], label: [240, 236, 226], backdrop: [184, 186, 190], lamps: [HOT], shadow: 0.3, noise: 1, jpeg: 88 },
  { name: 'clear bottle on a hot spot', shape: 'bottle', color: [150, 170, 160], label: [240, 240, 236], clear: 0.8, gloss: 0.7, backdrop: [184, 186, 190], lamps: [HOT], shadow: 0.2, noise: 1, jpeg: 88 },
];

const clamp = (value: number, low = 0, high = 1): number => Math.max(low, Math.min(high, value));
const smooth = (t: number): number => { const u = clamp(t); return u * u * (3 - 2 * u); };

/** Same picture every time: value noise from a hash of the lattice point. */
function hash(x: number, y: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function valueNoise(x: number, y: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = smooth(x - x0), fy = smooth(y - y0);
  return (hash(x0, y0) * (1 - fx) + hash(x0 + 1, y0) * fx) * (1 - fy) + (hash(x0, y0 + 1) * (1 - fx) + hash(x0 + 1, y0 + 1) * fx) * fy - 0.5;
}

function backdropLight(scene: LitScene, x: number, y: number): number {
  let light = 1 + (scene.ramp?.[0] ?? 0) * (x - 0.5) + (scene.ramp?.[1] ?? 0) * (y - 0.5);
  for (const lamp of scene.lamps ?? []) light += lamp.gain * Math.exp(-(((x - lamp.x) ** 2 + (y - lamp.y) ** 2) / (2 * (lamp.radius * 0.6) ** 2)));
  light *= 1 - (scene.vignette ?? 0) * smooth((Math.hypot(x - 0.5, y - 0.5) - 0.2) / 0.55);
  if (scene.grain === 'paper') light *= 1 + 0.02 * valueNoise(x * 190, y * 190) + 0.02 * valueNoise(x * 70, y * 70);
  if (scene.grain === 'wood') light *= 1 + 0.07 * valueNoise(x * 3 + 7, y * 60 + 1.5 * valueNoise(x * 4, y * 6)) + 0.03 * valueNoise(x * 8, y * 170);
  return light;
}

export interface DrawnScene { readonly width: number; readonly height: number; readonly rgba: Uint8Array; readonly truth: Uint8Array }

export function drawLitScene(scene: LitScene, size: number): DrawnScene {
  const n = size * size, rgb = new Float32Array(n * 3), truth = new Uint8Array(n);
  const body = SHAPES[scene.shape], print = LABELS[scene.shape], feet = FEET[scene.shape];
  for (let py = 0; py < size; py += 1) for (let px = 0; px < size; px += 1) {
    const x = (px + 0.5) / size, y = (py + 0.5) / size, i = py * size + px;
    const cover = clamp(0.5 - body(x, y) * size), light = backdropLight(scene, x, y);
    let floor = light;
    for (const [fx, fy, w] of feet) {
      const d = Math.hypot((x - fx - w * 0.06) / (w * 0.72), (y - fy) / 0.05);
      floor *= 1 - (scene.shadow ?? 0) * (1 - smooth(d));
      const aside = Math.abs(x - fx) / (w * 0.9);
      if (scene.hardShadow && Math.hypot(aside, (y - fy) / 0.045) < 1) floor *= 1 - scene.hardShadow.depth * (scene.hardShadow.kind === 'flat' ? 1 : 1 - aside);
    }
    truth[i] = Math.round(cover * 255);
    // A round body: lit from the left, falling off to the right.
    const [cx, , width] = feet[0]!, across = scene.shape === 'box' ? 0.4 : clamp((x - cx) / width + 0.5);
    const shade = 0.86 + 0.26 * smooth(1 - Math.abs(across - 0.3) / 0.45) - 0.2 * smooth((across - 0.6) / 0.4);
    const shine = (scene.gloss ?? 0) * smooth(1 - Math.abs(across - 0.24) / 0.07);
    const printed = scene.label ? clamp(0.5 - print(x, y) * size) : 0;
    const line = printed > 0 && scene.label !== 'backdrop' && Math.abs(((y * 40) % 1) - 0.5) < 0.12 && across > 0.3 && across < 0.7 ? 0.45 : 1;
    for (let c = 0; c < 3; c += 1) {
      const behind = scene.backdrop[c]! * floor;
      const ink = scene.label === 'backdrop' ? scene.backdrop[c]! * light : (scene.label?.[c] ?? 0) * line * shade;
      let front = scene.color[c]! * shade * (1 - printed) + ink * printed;
      if (scene.clear) front = front * (1 - scene.clear * (1 - printed)) + scene.backdrop[c]! * light * 0.94 * scene.clear * (1 - printed);
      front += (255 - front) * shine;
      rgb[i * 3 + c] = behind * (1 - cover) + front * cover;
    }
  }
  if (scene.noise) for (let i = 0; i < rgb.length; i += 1) {
    const pixel = Math.floor(i / 3), u = Math.max(1e-6, hash(pixel, 71)), v = hash(pixel, 907 + i % 3);
    rgb[i]! += scene.noise * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  if (scene.jpeg) compress(rgb, size, scene.jpeg);
  const rgba = new Uint8Array(n * 4).fill(255);
  for (let i = 0; i < n; i += 1) for (let c = 0; c < 3; c += 1) rgba[i * 4 + c] = clamp(Math.round(rgb[i * 3 + c]!), 0, 255);
  return { width: size, height: size, rgba, truth };
}

const LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const COSINE = Float64Array.from({ length: 64 }, (_, k) => Math.cos((2 * (k & 7) + 1) * (k >> 3) * Math.PI / 16) * ((k >> 3) === 0 ? Math.SQRT1_2 : 1) / 2);

/** What JPEG does to the picture: 8 by 8 blocks of luma and colour difference, rounded in the frequency domain. */
function compress(rgb: Float32Array, size: number, quality: number): void {
  const scale = quality < 50 ? 50 / quality : 2 - quality / 50, block = new Float64Array(64), rows = new Float64Array(64);
  const plane = new Float32Array(size * size), out = [plane, plane.slice(), plane.slice()];
  for (let c = 0; c < 3; c += 1) {
    for (let by = 0; by < size; by += 8) for (let bx = 0; bx < size; bx += 8) {
      const at = (k: number): number => (Math.min(size - 1, by + (k >> 3)) * size + Math.min(size - 1, bx + (k & 7)));
      for (let k = 0; k < 64; k += 1) {
        const p = at(k) * 3, r = clamp(rgb[p]!, 0, 255), g = clamp(rgb[p + 1]!, 0, 255), b = clamp(rgb[p + 2]!, 0, 255);
        block[k] = c === 0 ? 0.299 * r + 0.587 * g + 0.114 * b - 128 : c === 1 ? -0.1687 * r - 0.3313 * g + 0.5 * b : 0.5 * r - 0.4187 * g - 0.0813 * b;
      }
      for (let y = 0; y < 8; y += 1) for (let u = 0; u < 8; u += 1) { let s = 0; for (let x = 0; x < 8; x += 1) s += block[y * 8 + x]! * COSINE[u * 8 + x]!; rows[y * 8 + u] = s; }
      for (let v = 0; v < 8; v += 1) for (let u = 0; u < 8; u += 1) {
        let s = 0;
        for (let y = 0; y < 8; y += 1) s += rows[y * 8 + u]! * COSINE[v * 8 + y]!;
        const q = Math.max(1, (c === 0 ? LUMA[v * 8 + u]! : Math.min(99, 17 + 12 * (u + v))) * scale);
        block[v * 8 + u] = Math.round(s / q) * q;
      }
      for (let v = 0; v < 8; v += 1) for (let x = 0; x < 8; x += 1) { let s = 0; for (let u = 0; u < 8; u += 1) s += block[v * 8 + u]! * COSINE[u * 8 + x]!; rows[v * 8 + x] = s; }
      for (let y = 0; y < 8 && by + y < size; y += 1) for (let x = 0; x < 8 && bx + x < size; x += 1) {
        let s = 0;
        for (let v = 0; v < 8; v += 1) s += rows[v * 8 + x]! * COSINE[v * 8 + y]!;
        out[c]![(by + y) * size + bx + x] = s;
      }
    }
  }
  for (let i = 0; i < size * size; i += 1) {
    const y = out[0]![i]! + 128, cb = out[1]![i]!, cr = out[2]![i]!;
    rgb[i * 3] = y + 1.402 * cr; rgb[i * 3 + 1] = y - 0.3441 * cb - 0.7141 * cr; rgb[i * 3 + 2] = y + 1.772 * cb;
  }
}

export interface CutoutError {
  /** Overlap with the drawn product over their union, at half coverage. */
  readonly iou: number;
  /** Distance from the cutout's outline to the drawn one and back, averaged, in thousandths of the frame's side. */
  readonly edge: number;
  /** The worst twentieth of those distances starts here, in the same unit. */
  readonly edge95: number;
}

export function cutoutError(scene: DrawnScene, alpha: Uint8Array | null): CutoutError {
  const { width, height, truth } = scene;
  if (!alpha) return { iou: 0, edge: Infinity, edge95: Infinity };
  let both = 0, either = 0;
  const outline = (mask: Uint8Array): Uint8Array => {
    const out = new Uint8Array(mask.length);
    for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      if (mask[i]! >= 128 && (mask[i - 1]! < 128 || mask[i + 1]! < 128 || mask[i - width]! < 128 || mask[i + width]! < 128)) out[i] = 1;
    }
    return out;
  };
  for (let i = 0; i < truth.length; i += 1) {
    const a = alpha[i]! >= 128, b = truth[i]! >= 128;
    if (a && b) both += 1;
    if (a || b) either += 1;
  }
  const found = outline(alpha), drawn = outline(truth), distances: number[] = [];
  const toDrawn = squaredDistanceTransform(drawn, width, height), toFound = squaredDistanceTransform(found, width, height);
  for (let i = 0; i < truth.length; i += 1) {
    if (found[i]) distances.push(Math.sqrt(toDrawn[i]!));
    if (drawn[i]) distances.push(Math.sqrt(toFound[i]!));
  }
  distances.sort((a, b) => a - b);
  const unit = 1000 / Math.max(width, height);
  return { iou: both / either, edge: unit * distances.reduce((sum, d) => sum + d, 0) / distances.length, edge95: unit * distances[Math.floor(distances.length * 0.95)]! };
}
