/** For tests: a drawn photo of one striped block on a ground, with the mask a finder would give of it, and what code measures of it. */
import type { Pixels, Size } from '@/lib/automation/askChain/types';
import { gistOf, type PhotoGist } from '@/lib/automation/projectGist/facts';

type Rgb = readonly [number, number, number];
export interface Drawn { readonly ground?: Rgb; readonly thing?: Rgb; /** A pattern behind the block. */ readonly busy?: boolean; readonly seed?: number }
export const SIDE = 240, BLOCK = { left: 80, top: 60, right: 160, bottom: 190 } as const;
const isIn = (x: number, y: number): boolean => x >= BLOCK.left && x < BLOCK.right && y >= BLOCK.top && y < BLOCK.bottom;
export function drawn({ busy = false, ground = [250, 250, 250], seed = 0, thing = [120, 60, 40] }: Drawn = {}): { readonly photo: Pixels; readonly cover: (size: Size) => Uint8Array } {
  const data = new Uint8ClampedArray(SIDE * SIDE * 4);
  for (let p = 0; p < SIDE * SIDE; p += 1) {
    const x = p % SIDE, y = Math.floor(p / SIDE), own = isIn(x, y), shade = own ? ((x + seed * 3) >> 3) % 2 * 24 : busy ? ((x >> 2) + (y >> 2)) % 3 * 40 - 40 : 0;
    data.set([...(own ? thing : ground).map((value) => value + shade), 255], p * 4);
  }
  return { photo: { width: SIDE, height: SIDE, data }, cover: ({ height, width }) => Uint8Array.from({ length: width * height }, (_, p) => (isIn(Math.floor((p % width) * SIDE / width), Math.floor(Math.floor(p / width) * SIDE / height)) ? 255 : 0)) };
}
export const gistOfDrawn = (name: string, how: Drawn = {}): PhotoGist => { const { cover, photo } = drawn(how); return gistOf(name, photo, cover); };
