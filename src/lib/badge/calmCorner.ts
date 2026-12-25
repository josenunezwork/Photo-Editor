import type { PhotoCorner } from './badgeDesigns';

interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
/** Straight sRGB bytes, rows top down. */
export interface SmallPicture { readonly width: number; readonly height: number; readonly data: ArrayLike<number> }

/** `box`, in the pixels of a photo `width` wide, on its small picture. */
function pixelsUnder({ width, height, data }: SmallPicture, box: Box, photoWidth: number): { mean: [number, number, number]; unrest: number } {
  const scale = width / photoWidth;
  const x0 = Math.max(0, Math.floor(box.x * scale)), y0 = Math.max(0, Math.floor(box.y * scale));
  const x1 = Math.min(width, Math.max(x0 + 2, Math.ceil((box.x + box.w) * scale))), y1 = Math.min(height, Math.max(y0 + 2, Math.ceil((box.y + box.h) * scale)));
  const sum = [0, 0, 0], squares = [0, 0, 0];
  let steps = 0, count = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
    const at = (y * width + x) * 4;
    count += 1;
    for (let channel = 0; channel < 3; channel += 1) {
      const value = data[at + channel]!;
      sum[channel]! += value;
      squares[channel]! += value * value;
      if (x + 1 < x1) steps += Math.abs(value - data[at + 4 + channel]!);
      if (y + 1 < y1) steps += Math.abs(value - data[at + width * 4 + channel]!);
    }
  }
  if (count === 0) return { mean: [0, 0, 0], unrest: Infinity };
  const mean = sum.map((total) => total / count) as [number, number, number];
  const spread = squares.reduce((total, square, channel) => total + Math.sqrt(Math.max(0, square / count - mean[channel]! ** 2)), 0);
  // Fine detail hides a badge's edge; a slow change of tone hardly does.
  return { mean, unrest: (steps / count) * 2 + spread * 0.5 };
}

/** Where a badge covers the least: the corner with the calmest pixels under it. Nearly equal corners go to the first, and one that holds a shape or words already goes last. */
export function calmestCorner(picture: SmallPicture, photoWidth: number, seats: readonly { readonly corner: PhotoCorner; readonly box: Box }[], taken: readonly Box[]): PhotoCorner {
  const crowded = (box: Box) => taken.some((other) => other.x < box.x + box.w && other.x + other.w > box.x && other.y < box.y + box.h && other.y + other.h > box.y);
  const scored = seats.map(({ corner, box }, index) => ({ corner, score: pixelsUnder(picture, box, photoWidth).unrest * (1 + index * 0.08) + index + (crowded(box) ? 10_000 : 0) }));
  return scored.reduce((best, next) => (next.score < best.score ? next : best)).corner;
}

/** The photo's average color under `box`. */
export function colorUnder(picture: SmallPicture, photoWidth: number, box: Box): string {
  return '#' + pixelsUnder(picture, box, photoWidth).mean.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('');
}
