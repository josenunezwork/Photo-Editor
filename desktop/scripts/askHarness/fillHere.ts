/** The app's own fill without its worker: the same bytes, one hole after the other. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ToolPorts } from '@/lib/automation/askRoad/contract';
import { fillContentAware } from '@/lib/fill/contentAwareFill';
import { groundStep, type GroundSteps } from '@/lib/fill/groundStep';
import { fillSmooth } from '@/lib/fill/smoothFill';
import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';

let native: ReturnType<typeof loadTextureFillWasm> | null = null;

const fill: NonNullable<ToolPorts['fill']> = async (part, roles) => {
  const options = { seed: 1, native: await (native ??= loadTextureFillWasm(readFileSync(join(import.meta.dirname, '../../../native/fill-wasm/fill.wasm')))) };
  return fillContentAware(part, roles, options) ?? fillSmooth(part, roles, options);
};
// Without its steps every hole would be filled as one ground.
export const fillHere: typeof fill = Object.assign(fill, { steps: { grounds: (image, roles, into) => Promise.resolve(groundStep(image, roles, into)), smooth: (image, roles) => Promise.resolve(fillSmooth(image, roles)) } satisfies GroundSteps });
