import { enlargeMask } from '@/lib/selection/areaMaskFeather';
import { buildQuickSelectMap, QuickSelectStroke, refineQuickSelectMask } from '@/tools/select/quickSelect/quickSelectKernel';

export interface SurfacePhoto { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
/** Things that stand on or before the surface, 0 to 255 per cell. */
export interface StandingThings { readonly width: number; readonly height: number; readonly alphas: readonly Uint8Array[] }

/** The brush's radius as a share of the photo's longer side, and how often it goes on from where it got to. */
const BRUSH = 0.03, ROUNDS = 14;

/**
 * A wall, a table or the sky has no outline of its own, so nothing "stands" where it is clicked. Quick Selection's brush
 * grows from the click, and goes on from every place well inside what it has, until it comes to the edges. What stands
 * before the surface is left out. `at` is in shares of the photo; the mask is `width` x `height`, 0 to 1.
 */
export function surfaceAtClick(photo: SurfacePhoto, at: { readonly x: number; readonly y: number }, things: StandingThings | null, width: number, height: number): Float32Array | null {
  const map = buildQuickSelectMap(photo), stroke = new QuickSelectStroke(map), radius = BRUSH * Math.max(photo.width, photo.height), room = Math.max(1, Math.ceil(radius / map.cell));
  const done: (readonly [number, number])[] = [];
  let next: (readonly [number, number])[] = [[at.x * map.width, at.y * map.height]];
  for (let round = 0; round < ROUNDS && next.length > 0; round += 1) {
    for (const [x, y] of next) { stroke.dab(x * map.cell, y * map.cell, radius); done.push([x, y]); }
    const { data } = stroke.mask(), has = (x: number, y: number) => x >= 0 && y >= 0 && x < map.width && y < map.height && data[y * map.width + x] === 1;
    next = [];
    for (let y = room; y < map.height; y += room) for (let x = room; x < map.width; x += room) {
      if (has(x, y) && has(x + room, y) && has(x - room, y) && has(x, y + room) && has(x, y - room) && [...done, ...next].every(([a, b]) => Math.hypot(a - x, b - y) > room * 3)) next.push([x, y]);
    }
  }
  const cells = stroke.mask(true), mask = refineQuickSelectMask(map, photo, cells.data, cells.bounds);
  if (things) {
    const cellAt = (x: number, y: number) => Math.min(things.height - 1, Math.floor(y * things.height)) * things.width + Math.min(things.width - 1, Math.floor(x * things.width)), under = cellAt(at.x, at.y);
    const before = things.alphas.filter(alpha => alpha[under] === 0);
    for (let y = 0, i = 0; y < photo.height; y += 1) for (let x = 0; x < photo.width; x += 1, i += 1) {
      if (mask[i]! > 0) { const cell = cellAt((x + 0.5) / photo.width, (y + 0.5) / photo.height); if (before.some(alpha => alpha[cell]! > 0)) mask[i] = 0; }
    }
  }
  let on = 0;
  for (const value of mask) if (value >= 0.5) on += 1;
  return on > mask.length / 200 ? enlargeMask(mask, photo.width, photo.height, width, height) : null;
}
