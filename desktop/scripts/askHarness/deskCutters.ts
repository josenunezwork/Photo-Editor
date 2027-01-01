/** The app's two cut-out models on the graphics chip, for a process without a page. Their files lie in the folder of the models that the command line fetches; `npm run desk:models` brings those of the stronger one there. */
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import type { Pixels } from '@/lib/automation/askChain/types';
import { preprocessForSalientObject, SALIENT_OBJECT_MODEL, SALIENT_OBJECT_SIZE as SIZE } from '@/lib/segmentation/salientObjectModel';
import { STRONG_MODEL_FILE, STRONG_RUNTIME_FILE, type PinnedFile } from '@/lib/segmentation/strongCutterModel';

import { liteRtWasmDirectory, localModelCacheDirectory } from '../../../scripts/marketplaceBatch/liteRtNode';
import { graphicsRun, type FileAt, type GraphicsModel } from './graphicsModels';
import type { ModelMask } from './keptMasks';

const fileAt = (name: string, { byteLength, sha256 }: Pick<PinnedFile, 'byteLength' | 'sha256'>): FileAt => ({ path: join(localModelCacheDirectory(), name), byteLength, sha256 }), pinned = (name: string, file: PinnedFile, ending: string): FileAt => fileAt(`${name}-${file.sha256.slice(0, 12)}.${ending}`, file);
/** It ships with this code: its own length and sum are right. */
function shipped(path: string): FileAt { const bytes = readFileSync(path); return { path, byteLength: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }; }

export const strongCutterAt = (): readonly [runtime: FileAt, model: FileAt] => [pinned('onnx-runtime-jspi', STRONG_RUNTIME_FILE, 'wasm'), pinned('birefnet-v2-lite', STRONG_MODEL_FILE, 'onnx')];
/** Asked before each call: it may be brought in the middle of a wish. */
export const isStrongCutterHere = (): boolean => strongCutterAt().every(({ byteLength, path }) => { try { return statSync(path).size === byteLength; } catch { return false; } });

const maskBy = (run: GraphicsModel['run']) => async ({ data, height, width }: Pixels): Promise<ModelMask> => {
  const input = preprocessForSalientObject(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height), alpha = await run(new Uint8Array(input.buffer, input.byteOffset, input.byteLength));
  if (alpha.byteLength !== SIZE * SIZE) throw new Error('The cut-out model gave no mask.');
  return { width: SIZE, height: SIZE, alpha };
};
/** Both throw where the chip does not run the model, and where its file is not here or came to harm. */
export const strongMask = maskBy(graphicsRun(() => ({ is: 'strongCutter', files: strongCutterAt() })));
export const usualMask = maskBy(graphicsRun(() => { const folder = liteRtWasmDirectory(); return { is: 'usualCutter', script: join(folder, 'litert_wasm_internal.js'), files: [shipped(join(folder, 'litert_wasm_internal.wasm')), fileAt(SALIENT_OBJECT_MODEL.fileName, SALIENT_OBJECT_MODEL)] }; }));
