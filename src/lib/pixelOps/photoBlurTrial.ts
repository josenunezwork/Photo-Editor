/**
 * Undoes the blur in a few parts of the photo first and looks at what comes out, because a blur that was read a little too
 * large, or of the wrong kind, draws rims and echo lines beside strong edges and leaves a photo worse than it was.
 */
import { readBlur, readPhotoSharpness, type BlurReading } from '@/lib/photoBlurReading';
import { photoBlurReach, type PhotoBlur } from '@/lib/photoBlurShape';
import { hasEvenGrain } from '@/lib/photoNoise';
import { cleanGrain, photoDeblur } from './photoDeblur';
import type { RgbaImage } from './rgbaImage';

/**
 * How far a mended pixel may pass every tone around it, as a share of the step between those tones, in the worst fiftieth
 * beside edges. The right blur stays below 0.3 unless there is texture everywhere, which makes the reading sure as well; one third too
 * large, or a smear taken for a disk, comes to 0.33 and 0.61 in the middle.
 */
const MOST_PAST = 0.3, MOST_PAST_WHEN_SURE = 0.5;
/** An edge this strong shows its rims, in steps of 255. */
const LEAST_EDGE = 25;
const PARTS = 3;
/**
 * A sharp photo has few large steps and many tiny ones (Field 1994); undoing the wrong kind of blur leaves them more even.
 * From this difference on, the other kind is the right one: in 30 photos where the reading was in doubt it was wrong once.
 */
const CLEARLY_LESS_EVEN = 0.005;
/** What a shake or a wide blur took comes back a little weaker than it was, so it is given a little more. */
const WIDE_RADIUS = 2, MORE = 1.15;

const toneOf = ({ width, height, data }: RgbaImage): Float32Array => Float32Array.from({ length: width * height }, (_, i) => 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!);

/** What mending the parts by this blur does beside edges: how far it passes the tones that were there, and how evenly the steps between pixels are spread. */
function look(parts: readonly RgbaImage[], blur: PhotoBlur, amount: number): { past: number; even: number } {
  const reach = photoBlurReach(blur), edge = reach + 1, past: number[] = [];
  let roots = 0, squares = 0;
  for (const part of parts.slice(0, PARTS)) {
    const { width, height } = part, was = toneOf(part), now = toneOf(photoDeblur(part, { blur, amount, rims: 'shown' }));
    for (let y = edge; y < height - edge; y += 2) for (let x = edge; x < width - edge; x += 2) {
      const i = y * width + x;
      let low = 255, high = 0;
      for (let row = i - reach * width; row <= i + reach * width; row += width) for (let j = row - reach; j <= row + reach; j += 1) { const tone = was[j]!; if (tone < low) low = tone; if (tone > high) high = tone; }
      if (high - low < LEAST_EDGE) continue;
      const tone = (4 * now[i]! + now[i - 1]! + now[i + 1]! + now[i - width]! + now[i + width]!) / 8;
      past.push(Math.max(0, tone - high, low - tone) / (high - low));
      for (const step of [Math.abs(now[i + 1]! - now[i]!), Math.abs(now[i + width]! - now[i]!)]) { roots += step ** 0.8; squares += step * step; }
    }
  }
  past.sort((a, b) => a - b);
  const steps = Math.max(1, past.length * 2);
  return { past: past[Math.floor(past.length * 0.98)] ?? 0, even: roots / steps / Math.max(1e-6, squares / steps) ** 0.4 };
}

/** How a photo's blur is to be undone. `heldBack`: by less than was read. */
export type BlurToUndo = Readonly<{ blur: PhotoBlur; amount: number; heldBack: boolean }>;

/**
 * A photo that was mended once and saved keeps a little softness that reads like a small blur. Undoing that as well leaves it
 * sharper than any camera makes it, a truly soft one hardly ever. So for a small blur the sharpness before and after count
 * together. Of 51 photos mended once, 36 are left alone when asked again; most others had a strong blur, and are still a
 * little soft. One of twenty slightly soft photos is taken for a mended one.
 */
const SMALL_RADIUS = 1.45, SMALL_LENGTH = 3.5, SHARP_TOGETHER = 1.03;
function wasMended(parts: readonly RgbaImage[], sharpness: number | null, { blur, amount }: BlurToUndo): boolean {
  if (sharpness === null || (blur.kind === 'disk' ? blur.radius > SMALL_RADIUS : blur.length > SMALL_LENGTH)) return false;
  const after = readPhotoSharpness(parts.map((part) => photoDeblur(part, { blur, amount })));
  return after !== null && sharpness + after > SHARP_TOGETHER + (blur.kind === 'disk' ? Math.max(0, blur.radius - 1.2) : 0);
}

/** What can be undone without rims: the blur as it was read, else a smaller one, else half of that. Null: nothing. */
function tryBlur(parts: readonly RgbaImage[], { blur: read, sure, other }: BlurReading): BlurToUndo | null {
  let blur = read, seen = look(parts, read, 1);
  if (other) {
    const second = look(parts, other, 1);
    if (second.even < seen.even - CLEARLY_LESS_EVEN) { blur = other; seen = second; }
  }
  const most = sure ? MOST_PAST_WHEN_SURE : MOST_PAST;
  if (seen.past <= most) return { blur, amount: blur.kind === 'smear' || blur.radius > WIDE_RADIUS ? MORE : 1, heldBack: false };
  for (const [size, amount] of [[0.8, 1], [0.65, 1], [0.65, 0.5]] as const) {
    const smaller: PhotoBlur = blur.kind === 'disk' ? { ...blur, radius: blur.radius * size } : { ...blur, length: blur.length * size };
    if (look(parts, smaller, amount).past <= most) return { blur: smaller, amount, heldBack: true };
  }
  return null;
}

/**
 * What a photo asked to be sharp needs. `sharpness`: how sharp its sharpest things are, 0 to 1. `grain`: it lies over the
 * whole photo, hides how soft it is, and would be sharpened with it, so it goes first. `blur`: 'sharp' when there is none to
 * undo, 'rims' when undoing it, or undoing it again, would spoil the photo.
 */
export type PhotoSoftness = Readonly<{ sharpness: number | null; grain: boolean; blur: BlurToUndo | 'sharp' | 'rims' }>;

/** So many of the strongest parts say how sharp the photo is. */
const SHARPEST = 6;

/** Reads all of that from full-size parts: the ones with the strongest edges, strongest first, and others `spread` evenly over the photo. */
export function readPhotoSoftness(strongest: readonly RgbaImage[], spread: readonly RgbaImage[]): PhotoSoftness {
  const grain = hasEvenGrain(spread), parts = grain ? cleanGrain(strongest) : strongest;
  const sharpness = readPhotoSharpness(parts.slice(0, SHARPEST)), read = readBlur(parts, sharpness);
  if (!read) return { sharpness, grain, blur: 'sharp' };
  const blur = tryBlur(parts, read);
  return { sharpness, grain, blur: !blur || wasMended(parts.slice(0, SHARPEST), sharpness, blur) ? 'rims' : blur };
}
