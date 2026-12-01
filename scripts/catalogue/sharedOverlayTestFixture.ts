import { encodeRgba8Png } from '@/lib/export/pngWriter';

export const width = 480, height = 300;
const origin = { x: 391, y: 276 };

export function example(scene: number, background: number, dx = 0, opacity = 1, fault?: 'touch' | 'covered', mirrored = false) {
  const rgba = new Uint8Array(width * height * 4);
  const clean = new Uint8Array(rgba.length);
  const mask = new Uint8Array(width * height);
  for (let p = 0; p < mask.length; p++) {
    const px = p % width, py = Math.floor(p / width), y = py - origin.y;
    const unmirroredX = px - origin.x - dx, x = mirrored ? 39 - unmirroredX : unmirroredX;
    const product = px < 130 + scene * 3 && py >= 111 && py < 240;
    const touching = fault === 'touch' && x === 9 && y === 1;
    const covered = fault === 'covered' && x === 8 && y === 1;
    const substrate = covered ? 32 : product ? 25 + 13 * scene : background;
    const stroke = y >= 0 && y <= 12 && ((x >= 0 && x <= 8) || (x >= 13 && x <= 24) || (x >= 32 && x <= 39));
    const cut = (x === 1 || x === 19 || x === 33) && y > 3 && y < 8;
    const a = stroke && !cut ? opacity * (y === 0 || y === 12 ? .55 : 1) : 0;
    mask[p] = Number(a > 0);
    const ink = x < 10 ? [59, 41, 22] : x < 30 ? [43, 21, 90] : [20, 50, 34];
    const base = ink.map(c => touching ? Math.round((1 - opacity) * background + opacity * c) : substrate);
    clean.set([...base, 255], p * 4);
    rgba.set([...ink.map((c, k) => Math.round((1 - a) * base[k]! + a * c)), 255], p * 4);
  }
  const png = encodeRgba8Png({ width, height, data: rgba });
  return { png, rgba, clean, mask };
}
