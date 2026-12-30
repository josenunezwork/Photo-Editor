/** The app's own fill without its worker: the same bytes, one hole after the other. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ToolPorts } from '@/lib/automation/askRoad/contract';
import { fillContentAware } from '@/lib/fill/contentAwareFill';
import { fillSmooth } from '@/lib/fill/smoothFill';
import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';

const WASM = join(import.meta.dirname, '../../../native/fill-wasm/fill.wasm'), outside = globalThis.fetch;
let native: ReturnType<typeof loadTextureFillWasm> | null = null;
/** The module is fetched by its address; here it lies beside the code. */
const loaded = (): ReturnType<typeof loadTextureFillWasm> => native ??= (async () => {
  globalThis.fetch = (input, init) => (String(input instanceof Request ? input.url : input).endsWith('fill.wasm') ? Promise.resolve(new Response(readFileSync(WASM))) : outside(input, init));
  try { return await loadTextureFillWasm(); } finally { globalThis.fetch = outside; }
})();

export const fillHere: NonNullable<ToolPorts['fill']> = async (part, roles) => { const options = { seed: 1, native: await loaded() }; return fillContentAware(part, roles, options) ?? fillSmooth(part, roles, options); };
