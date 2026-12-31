/** The app's own fill without its worker: the same bytes, one hole after the other. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ToolPorts } from '@/lib/automation/askRoad/contract';
import { isLargerBetter } from '@/lib/fill/betterFill';
import { carryLight } from '@/lib/fill/carriedLight';
import { fillContentAware, holesOf } from '@/lib/fill/contentAwareFill';
import { FILL_HOLE } from '@/lib/fill/fillRoles';
import { groundStep, type GroundSteps } from '@/lib/fill/groundStep';
import { fillLarge } from '@/lib/fill/largeFill';
import { addPhotoGrain } from '@/lib/fill/photoGrain';
import { fillSmooth } from '@/lib/fill/smoothFill';
import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';

type Fill = NonNullable<ToolPorts['fill']>;
/** What the large model makes of a view of a hole (lib/fill/holeView.ts), or null where it cannot. */
export type DrawView = (view: Uint8ClampedArray<ArrayBuffer>) => Promise<Uint8ClampedArray | null>;

let native: ReturnType<typeof loadTextureFillWasm> | null = null;
const nativeHere = (): ReturnType<typeof loadTextureFillWasm> => native ??= loadTextureFillWasm(readFileSync(join(import.meta.dirname, '../../../native/fill-wasm/fill.wasm')));

/** Where the model's picture has less than such a share of the fine texture that the photo's own pixels have there, it lies in the photo like a patch out of focus, and gets as much grain as if it had been enlarged so many times. */
const SOFT = 0.85, ENLARGED = 1.5;
function textureIn(data: Uint8ClampedArray, roles: Uint8Array, width: number): number {
  let sum = 0, many = 0;
  for (let p = 0; p + width < roles.length; p += 1) if (roles[p] === FILL_HOLE && roles[p + 1] === FILL_HOLE && roles[p + width] === FILL_HOLE) { many += 1; for (let at = p * 4, end = at + 3; at < end; at += 1) sum += Math.abs(data[at]! - data[at + 4]!) + Math.abs(data[at]! - data[at + width * 4]!); }
  return sum / Math.max(1, many);
}

// Without its steps every hole would be filled as one ground.
const steps: GroundSteps = { grounds: (image, roles, into) => Promise.resolve(groundStep(image, roles, into)), smooth: (image, roles) => Promise.resolve(fillSmooth(image, roles)) };
/** With `draw` a hole is filled twice, by the large model and from what lies around it, and the better one is given. */
export const fillWith = (draw: DrawView | null): Fill => Object.assign<Fill, { steps: GroundSteps }>(async (part, roles) => {
  const options = { seed: 1, native: await nativeHere() }, own = fillContentAware(part, roles, options), larger = draw && await fillLarge(part, roles, draw);
  if (!larger) return own ?? fillSmooth(part, roles, options);
  const hole = holesOf(roles, null, part.width).get(0)!;
  if (own && textureIn(larger, roles, part.width) < SOFT * textureIn(own, roles, part.width)) addPhotoGrain({ ...part, data: larger }, (p) => roles[p] === FILL_HOLE, hole, ENLARGED);
  carryLight({ ...part, data: larger }, roles, options.native);
  return own && !isLargerBetter(part, roles, hole, own, larger) ? own : larger;
}, { steps });
export const fillHere = fillWith(null);
