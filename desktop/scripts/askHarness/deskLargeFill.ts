/** The app's large fill model for a process without a page. It is kept as the app keeps it, half its size, in the folder of the models that the command line fetches; `npm run desk:models` brings it there. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { lamaLayout, packLamaWeights } from '@/lib/fill/bigLamaWeights';
import { LARGE_FILL_FILE, LARGE_FILL_KEPT_SHA256 } from '@/lib/segmentation/largeFillModel';

import { localModelCacheDirectory } from '../../../scripts/marketplaceBatch/liteRtNode';
import type { DrawView } from './fillHere';
import { graphicsModel, type GraphicsModel, type ModelAt } from './graphicsModels';

export const largeFillAt = (): ModelAt => ({ path: join(localModelCacheDirectory(), `big-lama-${LARGE_FILL_KEPT_SHA256.slice(0, 12)}.bin`), byteLength: lamaLayout().byteLength, sha256: LARGE_FILL_KEPT_SHA256 });

export interface DeskLargeFill { /** Asked before each call: it may be brought in the middle of a wish. */ readonly isHere: () => boolean; /** Throws where it does not run. */ readonly draw: (view: Parameters<DrawView>[0]) => Promise<Uint8ClampedArray> }
let running: { readonly path: string; readonly model: GraphicsModel } | null = null;
/** One page for all desks of a process. */
export const largeFillHere: DeskLargeFill = {
  isHere: () => { const { byteLength, path } = largeFillAt(); try { return statSync(path).size === byteLength; } catch { return false; } },
  draw: async (view) => {
    const at = largeFillAt();
    if (running?.path !== at.path) { running?.model.close(); running = { path: at.path, model: graphicsModel(at) }; }
    const { buffer, byteLength, byteOffset } = await running.model.run(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
    return new Uint8ClampedArray(buffer, byteOffset, byteLength);
  },
};

const isWhole = (bytes: Uint8Array, { byteLength, sha256 }: Pick<ModelAt, 'byteLength' | 'sha256'>): boolean => bytes.byteLength === byteLength && createHash('sha256').update(bytes).digest('hex') === sha256;
/** Whole and unharmed. */
export function isLargeFillSound(): boolean { try { return isWhole(readFileSync(largeFillAt().path), largeFillAt()); } catch { return false; } }
/** Bytes that are not the model's are not kept. */
export function keepLargeFill(file: Uint8Array<ArrayBuffer>): void {
  const at = largeFillAt(), part = `${at.path}.${process.pid.toString()}.part`, packed = isWhole(file, LARGE_FILL_FILE) ? packLamaWeights(file) : null;
  if (!packed || !isWhole(packed, at)) throw new Error('This is not the large fill model, or it is damaged.');
  mkdirSync(dirname(at.path), { recursive: true });
  writeFileSync(part, packed);
  renameSync(part, at.path);
}
