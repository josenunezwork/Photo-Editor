/** Pictures as the kit hands them round: straight RGBA bytes that know where on the canvas they lie. */
import { resampleRgbaCatmullRom } from '@/lib/automation/generalImage/detailTransfer';

export interface Picture { readonly width: number; readonly height: number; readonly left: number; readonly top: number; readonly data: Uint8ClampedArray<ArrayBuffer> }
export interface Box { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
export type Rgb = readonly [number, number, number];

const wholeNumber = (value: number, name: string): number => {
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number, not ${String(value)}.`);
  return Math.round(value);
};

export function blankPicture(width: number, height: number, left = 0, top = 0): Picture {
  const w = wholeNumber(width, 'width'), h = wholeNumber(height, 'height');
  if (w < 1 || h < 1 || w > 30_000 || h > 30_000) throw new Error(`A picture of ${w.toString()} by ${h.toString()} pixels is not possible: use 1 to 30000.`);
  return { width: w, height: h, left: wholeNumber(left, 'left'), top: wholeNumber(top, 'top'), data: new Uint8ClampedArray(w * h * 4) };
}

export function readColor(color: string): Rgb {
  const hex = /^#([0-9a-f]{6})$/iu.exec(color)?.[1];
  if (!hex) throw new Error(`"${color}" is not a color here: write it as '#rrggbb'.`);
  const value = Number.parseInt(hex, 16);
  return [value >>> 16, value >>> 8 & 255, value & 255];
}
export const colorText = (rgb: readonly number[]): string => `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`;

/** A picture of one color. */
export function fill(width: number, height: number, color: string): Picture {
  const picture = blankPicture(width, height), [r, g, b] = readColor(color);
  new Uint32Array(picture.data.buffer).fill((255 << 24 | b << 16 | g << 8 | r) >>> 0);
  return picture;
}

export function boxOf({ height, left, top, width }: Picture): Box { return { left, top, right: left + width, bottom: top + height }; }

function inkBox({ data, height, left, top, width }: Picture): Box | null {
  let first = width, last = -1, high = -1, low = -1;
  for (let y = 0, at = 3; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) if (data[at]! > 0) {
    if (high < 0) high = y;
    low = y;
    if (x < first) first = x;
    if (x > last) last = x;
  }
  return high < 0 ? null : { left: left + first, top: top + high, right: left + last + 1, bottom: top + low + 1 };
}

/** The part inside `box`, in places of the canvas; without a box, everything clear at the edges goes. */
export function cut(picture: Picture, box: Box | null = inkBox(picture)): Picture {
  if (!box) throw new Error('This picture is empty: there is nothing to cut out. Ask measure(picture).filled first.');
  const out = blankPicture(box.right - box.left, box.bottom - box.top, box.left, box.top);
  const from = Math.max(out.left, picture.left), to = Math.min(out.left + out.width, picture.left + picture.width);
  if (to > from) for (let y = Math.max(out.top, picture.top); y < Math.min(out.top + out.height, picture.top + picture.height); y += 1) {
    const at = ((y - picture.top) * picture.width + from - picture.left) * 4;
    out.data.set(picture.data.subarray(at, at + (to - from) * 4), ((y - out.top) * out.width + from - out.left) * 4);
  }
  return out;
}

/** A new size. One side alone keeps the shape; with both, `fit` is 'inside' (all of it), 'cover' (cut at the edges) or 'stretch'. */
export function resize(picture: Picture, to: { readonly width?: number; readonly height?: number; readonly fit?: 'inside' | 'cover' | 'stretch' }): Picture {
  const { fit = 'inside' } = to, across = (to.width ?? Infinity) / picture.width, down = (to.height ?? Infinity) / picture.height;
  if (!['inside', 'cover', 'stretch'].includes(fit)) throw new Error(`fit is 'inside', 'cover' or 'stretch', not '${String(fit)}'.`);
  if (!Number.isFinite(Math.min(across, down)) || Math.min(across, down) <= 0) throw new Error('resize needs a width, a height or both, in pixels.');
  const both = Number.isFinite(across) && Number.isFinite(down), scale = both && fit === 'cover' ? Math.max(across, down) : Math.min(across, down);
  const width = Math.max(1, Math.round(picture.width * (both && fit === 'stretch' ? across : scale))), height = Math.max(1, Math.round(picture.height * (both && fit === 'stretch' ? down : scale)));
  let now: { width: number; height: number; data: Uint8ClampedArray } = { width: picture.width, height: picture.height, data: picture.data };
  // The resampler looks at four pixels, so a large step down goes by halves.
  while (now.width > width * 2 || now.height > height * 2) now = resampleRgbaCatmullRom(now, Math.max(width, Math.ceil(now.width / 2)), Math.max(height, Math.ceil(now.height / 2)));
  now = resampleRgbaCatmullRom(now, width, height);
  const out: Picture = { width, height, left: picture.left, top: picture.top, data: new Uint8ClampedArray(now.data) };
  if (!both || fit !== 'cover') return out;
  const left = out.left + Math.floor((width - to.width!) / 2), top = out.top + Math.floor((height - to.height!) / 2);
  return { ...cut(out, { left, top, right: left + to.width!, bottom: top + to.height! }), left: picture.left, top: picture.top };
}

/** Every pixel that is not clear, through `paint(r, g, b, a, x, y)`, which gives [r, g, b] or [r, g, b, a]. x and y are places on the canvas. */
export function change(picture: Picture, paint: (r: number, g: number, b: number, a: number, x: number, y: number) => readonly number[]): Picture {
  const { data, height, left, top, width } = picture, out = blankPicture(width, height, left, top);
  for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) {
    const a = data[at + 3]!;
    if (a === 0) continue;
    const now = paint(data[at]!, data[at + 1]!, data[at + 2]!, a, left + x, top + y);
    if (!Array.isArray(now) || now.length < 3 || now.length > 4 || !now.every(Number.isFinite)) throw new Error('The function given to change must return [r, g, b] or [r, g, b, a], numbers from 0 to 255.');
    out.data[at] = now[0]!; out.data[at + 1] = now[1]!; out.data[at + 2] = now[2]!; out.data[at + 3] = now[3] ?? a;
  }
  return out;
}

export interface Measured { /** Where something is painted. */ readonly box: Box | null; /** Share of the picture that is painted, 0 to 1. */ readonly filled: number; /** The average color. */ readonly color: string | null; /** 0 black to 1 white. */ readonly brightness: number | null }
export function measure(picture: Picture): Measured {
  const { data, height, width } = picture;
  let weight = 0, r = 0, g = 0, b = 0;
  for (let at = 0; at < data.length; at += 4) { const a = data[at + 3]!; weight += a; r += data[at]! * a; g += data[at + 1]! * a; b += data[at + 2]! * a; }
  const color = weight ? [r / weight, g / weight, b / weight] : null;
  return { box: inkBox(picture), filled: weight / 255 / (width * height), color: color && colorText(color), brightness: color && (color[0]! * 0.2126 + color[1]! * 0.7152 + color[2]! * 0.0722) / 255 };
}
