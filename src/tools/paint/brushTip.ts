export const MAX_BRUSH_TIP_EDGE = 512;
export const MAX_BRUSH_TIP_SOURCE_EDGE = 4096;

export interface BrushTip {
  id: string;
  name: string;
  width: number;
  height: number;
  mask: Float32Array;
}

export interface BrushTipImageData {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface DecodeBrushTipOptions {
  id: string;
  name: string;
  maxEdge?: number;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function sourceCoverage(image: BrushTipImageData, x: number, y: number): number {
  const offset = (y * image.width + x) * 4;
  const red = (image.data[offset] ?? 0) / 255;
  const green = (image.data[offset + 1] ?? 0) / 255;
  const blue = (image.data[offset + 2] ?? 0) / 255;
  const alpha = (image.data[offset + 3] ?? 0) / 255;
  // GIMP-style grayscale tips use black as full coverage and white as empty.
  const luminance = red * 0.2126 + green * 0.7152 + blue * 0.0722;
  return clamp01((1 - luminance) * alpha);
}

function sampleSource(image: BrushTipImageData, u: number, v: number): number {
  const sourceX = clamp01(u) * Math.max(0, image.width - 1);
  const sourceY = clamp01(v) * Math.max(0, image.height - 1);
  const x0 = Math.floor(sourceX);
  const y0 = Math.floor(sourceY);
  const x1 = Math.min(image.width - 1, x0 + 1);
  const y1 = Math.min(image.height - 1, y0 + 1);
  const tx = sourceX - x0;
  const ty = sourceY - y0;
  const top = sourceCoverage(image, x0, y0) * (1 - tx) + sourceCoverage(image, x1, y0) * tx;
  const bottom = sourceCoverage(image, x0, y1) * (1 - tx) + sourceCoverage(image, x1, y1) * tx;
  return top * (1 - ty) + bottom * ty;
}

export function decodeTipFromImageData(image: BrushTipImageData, options: DecodeBrushTipOptions): BrushTip {
  if (!Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width <= 0 || image.height <= 0) {
    throw new Error('Brush tip dimensions must be positive integers.');
  }
  if (image.width > MAX_BRUSH_TIP_SOURCE_EDGE || image.height > MAX_BRUSH_TIP_SOURCE_EDGE) {
    throw new Error('Brush tip images must be 4096 × 4096 pixels or smaller.');
  }
  if (image.data.length !== image.width * image.height * 4) {
    throw new Error('Brush tip image data does not match its dimensions.');
  }

  const maxEdge = Math.min(MAX_BRUSH_TIP_EDGE, Math.max(1, Math.floor(options.maxEdge ?? MAX_BRUSH_TIP_EDGE)));
  const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const mask = new Float32Array(width * height);

  for (let y = 0; y < height; y += 1) {
    const v = height === 1 ? 0.5 : y / (height - 1);
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const u = width === 1 ? 0.5 : x / (width - 1);
      mask[row + x] = sampleSource(image, u, v);
    }
  }

  return { id: options.id, name: options.name, width, height, mask };
}

export function sampleTip(tip: BrushTip, u: number, v: number): number {
  if (u < 0 || u > 1 || v < 0 || v > 1 || !Number.isFinite(u) || !Number.isFinite(v)) {
    return 0;
  }
  const x = u * Math.max(0, tip.width - 1);
  const y = v * Math.max(0, tip.height - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(tip.width - 1, x0 + 1);
  const y1 = Math.min(tip.height - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const top = (tip.mask[y0 * tip.width + x0] ?? 0) * (1 - tx) + (tip.mask[y0 * tip.width + x1] ?? 0) * tx;
  const bottom = (tip.mask[y1 * tip.width + x0] ?? 0) * (1 - tx) + (tip.mask[y1 * tip.width + x1] ?? 0) * tx;
  return clamp01(top * (1 - ty) + bottom * ty);
}

export function rotateUV(u: number, v: number, angleRadians: number): readonly [number, number] {
  const x = u - 0.5;
  const y = v - 0.5;
  const cosine = Math.cos(angleRadians);
  const sine = Math.sin(angleRadians);
  return [0.5 + x * cosine - y * sine, 0.5 + x * sine + y * cosine];
}

export function followDirectionAngle(dx: number, dy: number): number {
  return Math.abs(dx) < 1e-12 && Math.abs(dy) < 1e-12 ? 0 : Math.atan2(dy, dx);
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

function generatedTip(id: string, name: string, seed: number, valueAt: (distance: number, angle: number, noise: number) => number): BrushTip {
  const width = 128;
  const height = 128;
  const mask = new Float32Array(width * height);
  const random = seededRandom(seed);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = (x + 0.5 - width / 2) / (width / 2);
      const dy = (y + 0.5 - height / 2) / (height / 2);
      mask[y * width + x] = clamp01(valueAt(Math.hypot(dx, dy), Math.atan2(dy, dx), random()));
    }
  }
  return { id, name, width, height, mask };
}

let starterTips: readonly BrushTip[] | null = null;

export function getStarterBrushTips(): readonly BrushTip[] {
  if (!starterTips) {
    starterTips = Object.freeze([
      generatedTip('starter:rough-round', 'Rough Round', 0x72a4c19d, (distance, angle, noise) => {
        const edge = 0.9 + 0.08 * Math.sin(angle * 11) + (noise - 0.5) * 0.12;
        return distance < edge ? Math.min(1, (edge - distance) * 9) * (0.72 + noise * 0.28) : 0;
      }),
      generatedTip('starter:chalk', 'Chalk', 0xc4a1b00b, (distance, _angle, noise) => distance < 0.95 && noise > 0.18 ? (1 - distance * 0.25) * (0.45 + noise * 0.55) : 0),
      generatedTip('starter:soft-splatter', 'Soft Splatter', 0x51a77e12, (distance, angle, noise) => {
        const core = Math.max(0, 1 - distance * distance * 1.35);
        const fleck = distance < 1 && noise > 0.93 - 0.08 * Math.sin(angle * 7) ? noise : 0;
        return Math.max(core * (0.55 + noise * 0.25), fleck);
      }),
      generatedTip('starter:bristle-fan', 'Bristle Fan', 0xb21571e5, (distance, angle, noise) => {
        const bristles = Math.max(0, Math.cos(angle * 9) * 0.5 + 0.5);
        return distance < 0.98 ? Math.max(0, 1 - distance) * 0.45 + bristles * (noise > 0.32 ? 0.8 : 0.15) : 0;
      }),
    ]);
  }
  return starterTips;
}

export function brushTipById(id: string | null | undefined, customTips: readonly BrushTip[] = []): BrushTip | null {
  if (!id) return null;
  return getStarterBrushTips().find((tip) => tip.id === id) ?? customTips.find((tip) => tip.id === id) ?? null;
}
