/**
 * Builds the photos of one set for `match.ts`, in the page: each product is lifted off its own plain backdrop, laid on the
 * backdrop the whole set shares, and then harmed by known amounts. The unharmed photo is the answer.
 */
export type Rgb = readonly [number, number, number];

/** What is done to one photo. All of it is 0, 1 or absent in a photo that is left as it was. */
export interface Harm {
  /** Stops of light. */
  readonly stops?: number;
  /** Gains on red, green and blue: the color of the light. */
  readonly tint?: Rgb;
  /** Around middle gray, 1 is as it was. */
  readonly contrast?: number;
  /** 0 is gray, 1 is as it was. */
  readonly color?: number;
  /** The product's size, where it stands (parts of the frame) and its turn in degrees. */
  readonly size?: number;
  readonly right?: number;
  readonly down?: number;
  readonly turn?: number;
  /** The backdrop alone: its color, and how much darker it is at one side than at the other. */
  readonly paper?: Rgb;
  readonly slope?: number;
}
export interface Shot {
  readonly photo: string;
  readonly name: string;
  /** Another color of the same product: its colors turned by so many degrees, or a glaze laid over it. */
  readonly hue?: number;
  readonly glaze?: Rgb;
  readonly mirrored?: boolean;
  readonly harm: Harm;
  /** Not of this set at all: the photo as it is, never harmed. */
  readonly stranger?: boolean;
}
export interface Scene { readonly backdrop: Rgb; readonly width: number; readonly height: number; readonly fill: number; readonly shots: readonly Shot[]; readonly cast?: Cast }
/** A hard light from one side: how dark the shadow is that the product throws to its right, and how far it reaches in halves of the product's width. 0 dark: no shadow at all. */
export interface Cast { readonly dark: number; readonly reach: number }

export interface Read { readonly width: number; readonly height: number; readonly rgba: string }
export interface Built { readonly file: { name: string; type: 'image/jpeg'; bytes: string }; readonly was: Read; readonly harmed: Read; readonly product: string | null }

const linear = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
const encode = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * Math.max(0, v) : 1.055 * Math.min(1, v) ** (1 / 2.4) - 0.055);
const light = (rgb: Rgb): Rgb => [linear[rgb[0]]!, linear[rgb[1]]!, linear[rgb[2]]!];

function oklab(r: number, g: number, b: number): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromOklab(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

const base64 = (bytes: Uint8Array): string => { let text = ''; for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(text); };

/** A smooth surface (second order) through the backdrop, per channel, fitted to the frame's edge and refined over what lies near it. */
function backdropField(pixels: Float32Array, width: number, height: number): (x: number, y: number, c: number) => number {
  const terms = (x: number, y: number) => { const u = x / width * 2 - 1, v = y / height * 2 - 1; return [1, u, v, u * u, u * v, v * v]; };
  let fits: number[][] = [];
  const value = (x: number, y: number, c: number) => { const t = terms(x, y), k = fits[c]!; let sum = 0; for (let i = 0; i < 6; i += 1) sum += t[i]! * k[i]!; return Math.max(0.01, sum); };
  for (let pass = 0; pass < 4; pass += 1) {
    const normal = Array.from({ length: 3 }, () => Array.from({ length: 6 }, () => new Array<number>(7).fill(0)));
    for (let y = 0; y < height; y += 6) for (let x = 0; x < width; x += 6) {
      const p = (y * width + x) * 3;
      const near = Math.min(x, y, width - 1 - x, height - 1 - y) < Math.min(width, height) * 0.05;
      if (pass === 0 ? !near : ![0, 1, 2].every(c => Math.abs(pixels[p + c]! / value(x, y, c) - 1) < (pass === 1 ? 0.08 : 0.05))) continue;
      const t = terms(x, y);
      for (let c = 0; c < 3; c += 1) for (let i = 0; i < 6; i += 1) { for (let j = 0; j < 6; j += 1) normal[c]![i]![j]! += t[i]! * t[j]!; normal[c]![i]![6]! += t[i]! * pixels[p + c]!; }
    }
    fits = normal.map(rows => {
      for (let i = 0; i < 6; i += 1) {
        rows[i]![i]! += 1e-6;
        for (let j = 0; j < 6; j += 1) if (j !== i) { const f = rows[j]![i]! / rows[i]![i]!; for (let k = i; k < 7; k += 1) rows[j]![k]! -= f * rows[i]![k]!; }
      }
      return rows.map((row, i) => row[6]! / row[i]!);
    });
  }
  return value;
}

/** Keeps the largest piece and closes what it encloses. */
function onePiece(mask: Uint8Array, width: number, height: number): Uint8Array {
  const label = (wanted: number) => {
    const ids = new Int32Array(mask.length).fill(-1), sizes: number[] = [], edge: boolean[] = [], stack: number[] = [];
    for (let start = 0; start < mask.length; start += 1) {
      if (mask[start] !== wanted || ids[start] !== -1) continue;
      const id = sizes.length; sizes.push(0); edge.push(false); stack.push(start); ids[start] = id;
      while (stack.length) {
        const at = stack.pop()!, x = at % width, y = (at - x) / width; sizes[id]! += 1;
        if (!x || !y || x === width - 1 || y === height - 1) edge[id] = true;
        for (const next of [x ? at - 1 : -1, x < width - 1 ? at + 1 : -1, y ? at - width : -1, y < height - 1 ? at + width : -1]) if (next >= 0 && mask[next] === wanted && ids[next] === -1) { ids[next] = id; stack.push(next); }
      }
    }
    return { ids, sizes, edge };
  };
  const on = label(1), largest = on.sizes.indexOf(Math.max(...on.sizes));
  for (let i = 0; i < mask.length; i += 1) mask[i] = on.ids[i] === largest ? 1 : 0;
  // A mug's handle holds a real opening; pinholes and pale panels are part of the product.
  const off = label(0);
  for (let i = 0; i < mask.length; i += 1) { const id = off.ids[i]!; if (id >= 0 && !off.edge[id] && off.sizes[id]! < mask.length * 0.004) mask[i] = 1; }
  return mask;
}

/**
 * Drawn by hand, in hundredths of the photo: where the product may be, so that its colored shadow is not taken for it.
 * `alone`: the product is as pale as its backdrop, so the outline itself is the edge. `drawnShadow`: it stands on no plain
 * backdrop to read a shadow from, so a soft one is laid at its foot.
 */
const OUTLINES: Readonly<Record<string, { readonly alone?: true; readonly drawnShadow?: true; readonly points: readonly number[] }>> = {
  'linen-lamp': { alone: true, drawnShadow: true, points: [32, 17, 36, 16.2, 50, 15.9, 63, 16.2, 67.8, 17.2, 69, 27, 70.9, 46, 70.9, 48, 67, 50, 58, 51.2, 51.7, 51.6, 51.7, 53.7, 55.8, 54.3, 56.5, 57.5, 61, 61, 64, 66, 64.6, 72, 64, 79, 62.5, 84, 60.5, 87.6, 56, 89.3, 50, 89.8, 44, 89.2, 40, 87.5, 37.5, 84, 35.8, 78, 35.3, 72, 36, 66, 39, 61, 43.2, 57.5, 43.9, 54.2, 48, 53.6, 48.3, 51.6, 41, 51, 33, 50, 29.2, 48, 29.1, 46, 31, 27] },
  'cat-lamp': { alone: true, drawnShadow: true, points: [30, 26.4, 40, 25.8, 60, 25.8, 70, 26.5, 71.5, 40, 73.3, 54, 70, 55.6, 60, 56.6, 52.3, 56.9, 53, 57.8, 57, 58.2, 58, 60, 63, 63, 67, 68, 68, 73, 66.5, 78, 63, 83, 60, 85.5, 55, 86.6, 50, 86.8, 44, 86.5, 39.5, 85.2, 35, 81.5, 32, 76, 31.6, 71, 33.5, 66, 38, 62, 42, 60, 42.6, 58, 47, 57.7, 47.8, 56.9, 38, 56.5, 30, 55.5, 26.5, 54, 28.5, 40] },
  'cat-candle': { alone: true, drawnShadow: true, points: [35.2, 35, 38, 33, 43, 31.7, 50, 31.4, 57, 31.8, 62, 33, 64.8, 35, 64.8, 55.2, 70, 57, 74.5, 60, 76, 63, 75.8, 67.5, 73, 71.5, 67, 75, 59, 77, 50, 77.5, 41, 77, 33, 75, 27, 71.5, 24.3, 67.5, 24, 62.5, 26, 59.5, 30, 57, 35.2, 55.2] },
  'blue-candle': { alone: true, drawnShadow: true, points: [33.9, 32, 35.5, 29, 40, 26.2, 45, 25.1, 50, 24.9, 55, 25.2, 60, 26.3, 64.5, 29, 66, 32, 66, 40, 65.4, 55, 64.9, 66, 63.8, 72.5, 61.5, 78, 58, 81.5, 54, 83, 50, 83.3, 46, 83, 42, 81.5, 38.3, 78, 36, 72.5, 35, 65, 34.3, 50] },
  'bath-bottle': { alone: true, drawnShadow: true, points: [34.3, 20.6, 36, 19.7, 40, 19.5, 43, 19.8, 43.9, 20.8, 43.9, 27.5, 43, 28.7, 45, 31, 46.2, 35.5, 46.4, 50, 46.5, 77, 45.5, 80, 43, 81.6, 39.8, 82, 36, 81.5, 33.8, 79.8, 33.1, 77, 32.6, 60, 32.2, 45, 32.1, 36, 33, 31.5, 35, 28.8, 34.3, 27.5] },
  'cat-mug': { points: [24.5, 33, 28, 31, 40, 30, 50, 29.8, 62, 30.5, 70, 32, 73.5, 35, 74, 38, 80, 38, 86, 42, 91, 48, 91, 53, 86, 59, 78, 65, 73, 69, 71, 73, 67, 77, 58, 79.2, 50, 79.8, 40, 79, 31, 76, 26.5, 72, 25, 60] },
  'clay-mug': { points: [28.5, 30, 33, 26, 42, 24.5, 52, 24.3, 62, 25.5, 69, 28.5, 71, 31, 71, 35, 77, 34, 83, 36.5, 87.5, 42, 87.5, 48, 84, 56, 77, 62, 70, 66.5, 68.5, 71, 65.5, 75.5, 58, 78.5, 50, 79.5, 41, 78.5, 34, 75.5, 31, 70, 29.5, 55] },
  'ribbed-vase': { alone: true, points: [38, 21.8, 44, 20.8, 50, 20.6, 57, 20.8, 62, 21.8, 62, 27, 63, 31, 65.5, 36, 66.5, 45, 67, 60, 67, 78, 65, 81.5, 61.5, 84.5, 56, 85.3, 50, 85.7, 43, 85.2, 38, 84, 35, 81.5, 33.2, 78, 33.2, 60, 33.6, 45, 34.8, 37, 37.4, 31, 38.2, 27] },
  'knit-sneaker': { alone: true, points: [10, 58, 12, 55, 17, 52.5, 25, 50.5, 31, 49, 33, 45, 38, 42, 42, 39, 46, 35, 49, 32.5, 52, 28, 56, 24, 60, 22.5, 61.7, 26, 61.5, 31, 63, 36, 68, 40.5, 73, 41, 77, 38, 78, 33, 80, 30.5, 80.5, 27.5, 83, 26, 86, 27, 86, 32, 85, 36, 86.5, 43, 87.3, 50, 87.5, 57, 88.5, 60, 89.8, 66, 89.5, 71, 87, 74.5, 80, 77.5, 70, 78, 60, 77.5, 50, 77.3, 44, 79, 35, 79.2, 29, 78.7, 20, 75, 14, 70, 11, 66] },
  'cat-vase': { alone: true, drawnShadow: true, points: [44.9, 29.8, 46, 28.9, 49, 28.3, 54, 28, 60, 27.9, 66, 28.1, 71, 28.6, 74, 29.4, 74.5, 30.3, 75, 36, 76, 50, 77.2, 62, 77.8, 70, 77.8, 75, 76.8, 78, 74, 80.5, 72.4, 81.8, 70.5, 83, 66, 84, 60, 84.4, 53, 84.1, 48, 83.1, 46, 82, 45, 81, 42.5, 79, 40.9, 76.5, 40.5, 74, 40.6, 68, 41.5, 60, 42.6, 50, 44, 38] },
  'cat-sneaker': { alone: true, drawnShadow: true, points: [10, 66, 10.3, 63, 12, 60.8, 16, 59, 22, 56.5, 30, 53, 33, 51.2, 36.5, 48.5, 41, 45, 45, 42, 48, 39, 51, 37, 53.5, 36.5, 56, 34.5, 59, 33.8, 62, 34.3, 65, 36, 67, 38, 67.6, 40.5, 70, 39, 72.5, 36.8, 76, 35.7, 79.8, 35.9, 80, 34, 82, 33.3, 85, 33.7, 85.8, 35.5, 85.2, 39, 86.3, 45, 87.5, 52, 88.5, 54, 89.8, 56, 90, 60, 89.3, 62.5, 87, 64, 80, 65.8, 72, 67.2, 66, 68, 62, 70, 58, 71.5, 52, 73.5, 46, 74.4, 40, 74.8, 33, 74.2, 26, 73.3, 19, 71.5, 13, 69.3, 10.5, 67.7] },
  'steel-bottle': { alone: true, drawnShadow: true, points: [38.8, 22, 42, 21.2, 50, 20.9, 58, 21.2, 61.2, 22, 61, 28, 59.6, 28.6, 59.8, 33.3, 62.5, 34.8, 64.3, 37, 65, 40, 64.8, 55, 64.2, 70, 63.9, 78, 62.5, 80, 59, 81.7, 53, 82.6, 47, 82.5, 41, 81.5, 37.5, 79.8, 36.1, 78, 35.9, 65, 35.3, 50, 35.1, 39.5, 36, 36.5, 38, 34.6, 40.2, 33.3, 40.3, 28.6, 39, 28] },
  'new-sneaker': { alone: true, drawnShadow: true, points: [13.6, 58.8, 16.2, 38.8, 17, 31.9, 18.8, 28.5, 20.2, 27.8, 20.7, 30.6, 23.8, 31.9, 25.4, 35.6, 28.3, 37.8, 33.3, 37.8, 37.9, 35, 39.8, 31.9, 40.4, 26.3, 42.3, 24.1, 45.8, 28.1, 50, 33.1, 52, 33.5, 53.7, 36.3, 57.5, 39.4, 61.2, 43.1, 65.4, 45, 67, 47.8, 73.3, 49.8, 80, 51.3, 85, 52.8, 87.9, 55.4, 89.5, 58.8, 89.4, 63, 86.7, 68, 83.3, 73.8, 77.5, 78, 69, 81.3, 61.7, 81.9, 51.7, 80.9, 41.7, 79.4, 31.7, 79.8, 23.3, 79.8, 17, 78, 13.3, 74.4, 11.3, 69.4, 11.5, 63] },
  'cat-bowl': { alone: true, drawnShadow: true, points: [12.7, 45.8, 14, 43, 20, 39.5, 30, 36.8, 42, 35.6, 51, 35.3, 62.5, 35.8, 73, 37.5, 82.5, 40.8, 86.5, 43.8, 87.3, 46, 86.3, 49.6, 83.5, 55.8, 79.3, 60.8, 74, 64.6, 69, 67, 67.8, 68.5, 62.5, 70.4, 55, 71.7, 47, 71.7, 38.5, 70.4, 34, 68.3, 31.3, 67, 25, 63.8, 19.3, 58.3, 15.6, 52.5, 13.3, 48.3] },
  'cat-cushion': { alone: true, drawnShadow: true, points: [20.5, 15.3, 25, 15.5, 35.5, 19.2, 50, 21.8, 54.2, 23.7, 58.4, 22.7, 72, 21.8, 86.5, 20.2, 92, 20.5, 91.8, 24.2, 86.5, 35, 82.9, 48.3, 80, 53, 80.7, 57.5, 80, 69.6, 82.2, 76.7, 80.8, 81, 76, 80, 70, 78, 56.3, 75.7, 43.8, 73.3, 31.3, 71.8, 10.4, 70.8, 6.9, 70, 8.3, 66.7, 13.6, 63, 16.7, 53.3, 21.2, 45.4, 20.4, 37.5, 21.5, 30, 20, 19.2] },
  'candle-amber': { alone: true, drawnShadow: true, points: [63.2, 22.5, 59.1, 23, 55, 24.9, 51.4, 28.1, 49.1, 31.7, 48.3, 36.1, 47.7, 40.2, 47.6, 44.3, 47.8, 55.9, 48.1, 67.5, 48.6, 74.3, 49.8, 78.8, 52, 82.2, 55.5, 84, 59.5, 85.7, 63.2, 86.6, 66.8, 86.3, 71.4, 83.9, 75, 80.8, 77, 77.2, 77.7, 71.6, 78.1, 62.7, 78.6, 51.8, 78.9, 44.3, 78.6, 39.2, 78.3, 34.8, 77, 30.7, 74.5, 27.3, 70.9, 24.5, 67.3, 22.9] },
  // Round a handle's opening the other way, so that it stays open.
  'cat-basket': { alone: true, drawnShadow: true, points: [22.8, 41.5, 23.3, 39.2, 23.8, 37, 25.6, 35.7, 27.7, 35.7, 29.8, 36.6, 31.2, 36.8, 34.8, 36.1, 39.5, 35.5, 44.8, 34.9, 50.7, 34.7, 57.8, 34.8, 63.4, 35.3, 64, 34.2, 65.5, 35.6, 67.3, 36, 69.6, 36.6, 72, 37.4, 74.1, 37.4, 74.4, 34.4, 73.8, 32.1, 72.3, 30.6, 70.2, 30.3, 68.2, 31.4, 66.4, 33.5, 65.5, 35.6, 64, 34.2, 65.2, 32.3, 67, 30.2, 69, 28.8, 71.1, 28.4, 73.2, 29, 75, 30.7, 76, 33, 76.6, 35.6, 76, 38.5, 77, 40.1, 78.1, 41.6, 77.4, 44.4, 76.6, 48.6, 75.8, 53.3, 74.7, 60, 73.5, 65.6, 71.7, 69.4, 69, 72.2, 64.9, 74.4, 59.6, 76.1, 54.9, 77, 50.1, 77.1, 44.8, 76.7, 39.5, 75.8, 34.2, 74.1, 31.2, 72.2, 29.5, 69.6, 27.4, 65.2, 25.9, 60.9, 25, 55.2, 24.3, 49.6, 23.5, 45.3] },
  sneaker: { alone: true, drawnShadow: true, points: [11.2, 64.7, 12.2, 60.4, 13.7, 58, 13.8, 50.6, 14.7, 44.5, 16, 39.5, 16.5, 33.4, 18.1, 29.1, 19.9, 27.9, 20.7, 29, 20.7, 30.7, 22.6, 31, 24.6, 34, 27.1, 37.1, 30.4, 38.1, 34.5, 37.1, 37.7, 34.6, 39.8, 32.2, 40.6, 26.7, 42.2, 24.2, 45.1, 26.9, 48.4, 30.6, 50.8, 33.7, 53.7, 35.5, 58.2, 40.4, 62.3, 44.1, 66.4, 45.9, 70.5, 49.6, 77, 51.1, 83.5, 51.8, 86.8, 53.9, 89.1, 58, 89.4, 62.3, 87.9, 67.8, 83.5, 72.4, 77, 77.2, 70.5, 80.7, 63.9, 81.8, 57.4, 80.9, 52.5, 79.1, 44.3, 78.7, 36.1, 79.1, 27.9, 79.3, 21.4, 79.2, 16.5, 77.4, 12.5, 72.7, 11.5, 68.4] },
  'green-mug': { alone: true, drawnShadow: true, points: [38.2, 38.8, 39, 36.4, 42.1, 33.4, 46.7, 31.9, 50, 31.8, 55, 32.4, 58.8, 34.4, 61, 36.8, 61.5, 39.4, 61.6, 41.6, 61.2, 48.4, 60.8, 55, 61, 58.9, 63.3, 57.2, 66.3, 55, 67.9, 52.5, 68.1, 49.4, 67.3, 46.6, 65.4, 45.3, 62.9, 45.9, 61.2, 48.4, 61.6, 41.6, 63.3, 41.4, 65.8, 41.4, 68.1, 43.1, 69.6, 46.3, 70, 50, 69.2, 54.4, 67.3, 57.8, 64.6, 60.3, 61.9, 62.2, 61, 64.4, 59.8, 66.3, 58.8, 69.4, 55.8, 72.2, 51.7, 73.8, 47.9, 73.8, 44.2, 72.2, 41.3, 69.7, 39.8, 66.3, 38.8, 55, 38.3, 45] },
};

interface Cut { readonly width: number; readonly height: number; readonly pixels: Float32Array; readonly shade: Float32Array; readonly alpha: Float32Array; readonly box: readonly [number, number, number, number] }

/** The product, how much of each pixel it covers, and the shadow it throws (as a share of the backdrop's light). */
async function pictureAt(src: string): Promise<ImageBitmap> {
  const image = Object.assign(new Image(), { src });
  await image.decode();
  return createImageBitmap(image);
}
async function cutOut(folder: string, photo: string): Promise<Cut> {
  const bitmap = await pictureAt(`${folder}/${photo}.jpg`);
  const scale = 1400 / Math.max(bitmap.width, bitmap.height), width = Math.round(bitmap.width * scale), height = Math.round(bitmap.height * scale);
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
  context.imageSmoothingQuality = 'high'; context.drawImage(bitmap, 0, 0, width, height); bitmap.close();
  const data = context.getImageData(0, 0, width, height).data, count = width * height;
  const pixels = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) for (let c = 0; c < 3; c += 1) pixels[i * 3 + c] = linear[data[i * 4 + c]!]!;
  const field = backdropField(pixels, width, height);
  const outline = OUTLINES[photo];
  let within: Uint8ClampedArray | null = null;
  if (outline) {
    const pen = new OffscreenCanvas(width, height).getContext('2d')!;
    pen.beginPath();
    for (let i = 0; i < outline.points.length; i += 2) pen.lineTo(outline.points[i]! * width / 100, outline.points[i + 1]! * height / 100);
    pen.closePath(); pen.fill();
    within = pen.getImageData(0, 0, width, height).data;
  }
  const mask = new Uint8Array(count), shade = new Float32Array(count);
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) {
    const back = [field(x, y, 0), field(x, y, 1), field(x, y, 2)] as const, r = pixels[i * 3]!, g = pixels[i * 3 + 1]!, b = pixels[i * 3 + 2]!;
    const ratio = (r / back[0] + g / back[1] + b / back[2]) / 3; shade[i] = Math.min(1.04, ratio);
    // A shadow is the backdrop with less light: its color, relative to the backdrop, stays gray.
    const apart = Math.hypot(r / back[0] / ratio - 1, g / back[1] / ratio - 1, b / back[2] / ratio - 1);
    mask[i] = (!within || within[i * 4 + 3]! > 127) && (outline?.alone || apart > 0.075 || ratio > 1.09 || ratio < 0.42) ? 1 : 0;
  }
  onePiece(mask, width, height);
  if (outline?.drawnShadow) {
    const [across, along] = [0, 1].map(k => outline.points.filter((_, i) => i % 2 === k)) as [number[], number[]], left = Math.min(...across) / 100 * width, right = Math.max(...across) / 100 * width;
    const middle = (left + right) / 2, half = (right - left) / 2, foot = Math.max(...along) / 100 * height - half * 0.05;
    const fall = (x: number, y: number, wide: number, tall: number) => Math.exp(-(((x - middle) / (half * wide)) ** 2 + ((y - foot) / (half * tall)) ** 2));
    for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) shade[i] = 1 - 0.42 * fall(x, y, 0.8, 0.1) - 0.12 * fall(x, y, 1.15, 0.3);
  }
  const soften = (from: Float32Array, reach: number) => {
    const across = new Float32Array(count), down = new Float32Array(count);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { let sum = 0; for (let k = -reach; k <= reach; k += 1) sum += from[y * width + Math.min(width - 1, Math.max(0, x + k))]!; across[y * width + x] = sum / (2 * reach + 1); }
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { let sum = 0; for (let k = -reach; k <= reach; k += 1) sum += across[Math.min(height - 1, Math.max(0, y + k)) * width + x]!; down[y * width + x] = sum / (2 * reach + 1); }
    return down;
  };
  const alpha = soften(Float32Array.from(mask), 1);
  let x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let i = 0; i < count; i += 1) if (mask[i]) { const x = i % width, y = (i - x) / width; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { width, height, pixels, shade, alpha, box: [x0, y0, x1 + 1, y1 + 1] };
}

const cuts = new Map<string, Promise<Cut>>();
const jpeg = async (canvas: OffscreenCanvas, quality: number) => new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer());

function small(canvas: OffscreenCanvas, edge: number): Read {
  const scale = edge / Math.max(canvas.width, canvas.height), width = Math.round(canvas.width * scale), height = Math.round(canvas.height * scale);
  const context = new OffscreenCanvas(width, height).getContext('2d')!; context.imageSmoothingQuality = 'high'; context.drawImage(canvas, 0, 0, width, height);
  return { width, height, rgba: base64(new Uint8Array(context.getImageData(0, 0, width, height).data.buffer)) };
}

function draw(cut: Cut, scene: Scene, shot: Shot, harm: Harm): { canvas: OffscreenCanvas; product: Uint8Array } {
  const { width, height } = scene, [x0, y0, x1, y1] = cut.box, count = width * height;
  const scale = Math.max((x1 - x0) / width, (y1 - y0) / height) / (scene.fill * (harm.size ?? 1));
  const midX = (x0 + x1) / 2, midY = (y0 + y1) / 2, turn = (harm.turn ?? 0) * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  const paper = light(scene.backdrop), over = harm.paper ? light(harm.paper) : paper, gain = 2 ** (harm.stops ?? 0), tint = harm.tint ?? [1, 1, 1];
  const half = (x1 - x0) / 2, ease = (v: number, from: number, to: number) => { const t = Math.min(1, Math.max(0, (v - from) / (to - from))); return t * t * (3 - 2 * t); };
  // Along the ground from the foot, wider and paler the farther it runs, as a lamp at one side makes it.
  const thrown = ({ dark, reach }: Cast, x: number, y: number) => { const out = (x - midX) / half, up = (y1 - y) / half - 0.08 - 0.16 * Math.max(0, out - 0.6); return 1 - dark * ease(out, -0.9, 0.2) * (1 - ease(out, reach * 0.45, reach)) * Math.exp(-((up / (0.13 + 0.05 * Math.max(0, out))) ** 2)); };
  const context = new OffscreenCanvas(width, height).getContext('2d')!, image = context.createImageData(width, height), product = new Uint8Array(count);
  const at = [0, 0, 0];
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) {
    const u = (x + 0.5 - width * (0.5 + (harm.right ?? 0))) * scale, v = (y + 0.5 - height * (0.5 + (harm.down ?? 0))) * scale;
    let sx = (u * cos + v * sin) * (shot.mirrored ? -1 : 1) + midX - 0.5, sy = -u * sin + v * cos + midY - 0.5;
    const inside = sx >= 0 && sy >= 0 && sx <= cut.width - 1 && sy <= cut.height - 1;
    sx = Math.min(cut.width - 1.001, Math.max(0, sx)); sy = Math.min(cut.height - 1.001, Math.max(0, sy));
    const ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy, j = iy * cut.width + ix;
    const four = (read: (k: number) => number) => (read(j) * (1 - fx) + read(j + 1) * fx) * (1 - fy) + (read(j + cut.width) * (1 - fx) + read(j + cut.width + 1) * fx) * fy;
    const covers = inside ? four(k => cut.alpha[k]!) : 0;
    // Toward the photo's own edge the shadow runs out, so no edge of it shows on the wider backdrop.
    const edge = Math.min(1, Math.min(sx, sy, cut.width - 1 - sx, cut.height - 1 - sy) / (cut.width * 0.06));
    const own = scene.cast?.dark === 0 ? 1 : 1 + (four(k => cut.shade[k]!) - 1) * (inside ? edge : 0), shade = scene.cast ? own * thrown(scene.cast, u * cos * (shot.mirrored ? -1 : 1) + v * sin * (shot.mirrored ? -1 : 1) + midX, -u * sin + v * cos + midY) : own;
    if (covers > 0.02) {
      const lab = oklab(four(k => cut.pixels[k * 3]!), four(k => cut.pixels[k * 3 + 1]!), four(k => cut.pixels[k * 3 + 2]!));
      const hue = (shot.hue ?? 0) * Math.PI / 180;
      const rgb = fromOklab(lab[0], lab[1] * Math.cos(hue) - lab[2] * Math.sin(hue), lab[1] * Math.sin(hue) + lab[2] * Math.cos(hue));
      for (let c = 0; c < 3; c += 1) at[c] = Math.max(0, rgb[c]!) * (shot.glaze ? linear[shot.glaze[c]!]! : 1);
    } else { at[0] = at[1] = at[2] = 0; }
    const slope = 1 - (harm.slope ?? 0) * (x / width * 0.8 + y / height * 0.2);
    for (let c = 0; c < 3; c += 1) at[c] = (at[c]! * covers + over[c]! * shade * slope * (1 - covers)) * gain * tint[c]!;
    if (harm.color !== undefined) { const gray = 0.2126 * at[0]! + 0.7152 * at[1]! + 0.0722 * at[2]!; for (let c = 0; c < 3; c += 1) at[c] = Math.max(0, gray + (at[c]! - gray) * harm.color); }
    if (harm.contrast !== undefined) for (let c = 0; c < 3; c += 1) at[c] = 0.3 * (Math.max(1e-5, at[c]!) / 0.3) ** harm.contrast;
    for (let c = 0; c < 3; c += 1) image.data[i * 4 + c] = Math.round(encode(at[c]!));
    image.data[i * 4 + 3] = 255; product[i] = Math.round(covers * 255);
  }
  context.putImageData(image, 0, 0);
  return { canvas: context.canvas, product };
}

/** Every photo of the set as a file, with how it was before the harm. `folder` is where the page may fetch the good photos. */
export async function buildSet({ scene, folder, edge }: { scene: Scene; folder: string; edge: number }): Promise<Built[]> {
  const built: Built[] = [];
  for (const shot of scene.shots) {
    if (shot.stranger) {
      const bitmap = await pictureAt(`${folder}/${shot.photo}.jpg`), canvas = new OffscreenCanvas(scene.width, scene.height), context = canvas.getContext('2d')!;
      const cover = Math.max(scene.width / bitmap.width, scene.height / bitmap.height);
      context.drawImage(bitmap, (scene.width - bitmap.width * cover) / 2, (scene.height - bitmap.height * cover) / 2, bitmap.width * cover, bitmap.height * cover); bitmap.close();
      const was = small(canvas, edge);
      built.push({ file: { name: `${shot.name}.jpg`, type: 'image/jpeg', bytes: base64(await jpeg(canvas, 0.95)) }, was, harmed: was, product: null });
      continue;
    }
    let cut = cuts.get(shot.photo);
    if (!cut) { cut = cutOut(folder, shot.photo); cuts.set(shot.photo, cut); }
    const taken = await cut, good = draw(taken, scene, shot, {}), harmed = draw(taken, scene, shot, shot.harm);
    const mask = new OffscreenCanvas(scene.width, scene.height), pen = mask.getContext('2d')!, image = pen.createImageData(scene.width, scene.height);
    for (let i = 0; i < good.product.length; i += 1) { image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = good.product[i]!; image.data[i * 4 + 3] = 255; }
    pen.putImageData(image, 0, 0);
    built.push({ file: { name: `${shot.name}.jpg`, type: 'image/jpeg', bytes: base64(await jpeg(harmed.canvas, 0.95)) }, was: small(good.canvas, edge), harmed: small(harmed.canvas, edge), product: small(mask, edge).rgba });
  }
  return built;
}
