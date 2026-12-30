/** The app's own fill without its worker: the same bytes, one hole after the other. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ToolPorts } from '@/lib/automation/askRoad/contract';
import { fillContentAware } from '@/lib/fill/contentAwareFill';
import { fillSmooth } from '@/lib/fill/smoothFill';
import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';

let native: ReturnType<typeof loadTextureFillWasm> | null = null;

export const fillHere: NonNullable<ToolPorts['fill']> = async (part, roles) => {
  const options = { seed: 1, native: await (native ??= loadTextureFillWasm(readFileSync(join(import.meta.dirname, '../../../native/fill-wasm/fill.wasm')))) };
  return fillContentAware(part, roles, options) ?? fillSmooth(part, roles, options);
};
