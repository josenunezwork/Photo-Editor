// Generated test inputs for the marketplace batch tests: a product on a white JPEG, the same kind
// of product on a cluttered JPEG, and a PNG product with a soft alpha edge. The scenes are drawn at
// 3x a 320 x 240 design grid so the products (about 480 px) stay inside the checker's enlargement
// warning band on a 1600-2000 px canvas instead of failing it.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import jpeg from 'jpeg-js';

import { encodeRgba8Png } from '@/lib/export/pngWriter';

/** Design-grid scale: the scenes below are written in 320 x 240 coordinates. */
const S = 3;
const W = 320 * S;
const H = 240 * S;

function product(x: number, y: number): readonly [number, number, number] | null {
  // A rounded box with a stripe, so drift has texture to detect.
  const dx = Math.abs(x - 160) - 70; const dy = Math.abs(y - 125) - 60;
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - 10;
  if (outside > 0) return null;
  return Math.abs(y - 125) < 12 ? [200, 40, 40] : [30 + ((x * 3) % 40), 70, 140];
}

export function whiteProductRgba(): Uint8Array {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = product(Math.floor(x / S), Math.floor(y / S)) ?? [255, 255, 255]; rgba.set([c[0], c[1], c[2], 255], (y * W + x) * 4); }
  return rgba;
}

export function clutteredProductRgba(): Uint8Array {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = Math.floor(x / S); const v = Math.floor(y / S);
    const c = product(Math.floor(x / S), Math.floor(y / S)) ?? [120 + ((u >> 3) % 2) * 60 + (v % 17), 140 + ((v >> 4) % 2) * 40, 90 + ((u + v) % 23)];
    rgba.set([c[0], c[1], c[2], 255], (y * W + x) * 4);
  }
  return rgba;
}

export function alphaProductRgba(): Uint8Array {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const r = Math.hypot(x / S - 160, y / S - 120);
    const a = Math.max(0, Math.min(1, 80.5 - r));
    rgba.set([40, 160, 90, Math.round(a * 255)], (y * W + x) * 4);
  }
  return rgba;
}

export async function writeFixtureFolder(dir: string): Promise<string[]> {
  await writeFile(join(dir, 'a-white.jpg'), jpeg.encode({ width: W, height: H, data: whiteProductRgba() }, 95).data);
  await writeFile(join(dir, 'b-cluttered.jpg'), jpeg.encode({ width: W, height: H, data: clutteredProductRgba() }, 95).data);
  await writeFile(join(dir, 'c-alpha.png'), encodeRgba8Png({ width: W, height: H, data: alphaProductRgba() }));
  return ['a-white', 'b-cluttered', 'c-alpha'];
}
