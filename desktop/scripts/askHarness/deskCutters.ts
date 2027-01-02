/** The app's two cut-out models on the graphics chip, for a process without a page. Their files lie in the folder of the models that the command line fetches; `npm run desk:models` brings those of the stronger one there. */
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import type { Pixels } from '@/lib/automation/askChain/types';
import { preprocessForSalientObject, SALIENT_OBJECT_MODEL, SALIENT_OBJECT_SIZE as SIZE } from '@/lib/segmentation/salientObjectModel';

import { liteRtWasmDirectory, localModelCacheDirectory } from '../../../scripts/marketplaceBatch/liteRtNode';
import type { FileAt } from './graphicsAsked';
import { graphicsRun, type GraphicsModel } from './graphicsModels';
import type { ModelMask } from './keptMasks';
import { strongCutterAt } from './strongCutterFiles';

/** It ships with this code: its own length and sum are right. */
function shipped(path: string): FileAt { const bytes = readFileSync(path); return { path, byteLength: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }; }

const maskBy = ({ run }: Pick<GraphicsModel, 'run'>) => async ({ data, height, width }: Pixels, signal?: AbortSignal): Promise<ModelMask> => {
  const input = preprocessForSalientObject(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height), alpha = await run(new Uint8Array(input.buffer, input.byteOffset, input.byteLength), signal);
  if (alpha.byteLength !== SIZE * SIZE) throw new Error('The cut-out model gave no mask.');
  return { width: SIZE, height: SIZE, alpha };
};
/** Both throw where the chip does not run the model, and where its file is not here or came to harm. */
export const strongMask = maskBy(graphicsRun(() => ({ is: 'strongCutter', files: strongCutterAt() })));
const usual = graphicsRun(() => { const folder = liteRtWasmDirectory(), { byteLength, fileName, sha256 } = SALIENT_OBJECT_MODEL; return { is: 'usualCutter', script: join(folder, 'litert_wasm_internal.js'), files: [shipped(join(folder, 'litert_wasm_internal.wasm')), { path: join(localModelCacheDirectory(), fileName), byteLength, sha256 }] }; });
export const usualMask = maskBy(usual);
/** Opens its page before anybody asks, for whoever knows that the first question is coming. */
export const usualAhead = (signal: AbortSignal): void => {
  const { byteLength, fileName } = SALIENT_OBJECT_MODEL;
  try { if (statSync(join(localModelCacheDirectory(), fileName)).size !== byteLength) return; } catch { return; }
  usual.ahead(signal);
};
