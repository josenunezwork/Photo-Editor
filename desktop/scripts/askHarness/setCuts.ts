/** The cut-out model for a run over many photos: each mask is made once and stays in a folder, under the print of its photo. */
import type { Pixels } from '@/lib/automation/askChain/types';

import { openLocalObjectModel } from '../../../scripts/marketplaceBatch/localObjectModel';
import { keptMasks, type ModelMask } from './keptMasks';

/** The Mac may be busy with others: a start can take minutes. */
const PATIENT = { startTimeoutMs: 300_000, requestTimeoutMs: 120_000 };

export type OnChip = (photo: Pixels, signal?: AbortSignal) => Promise<ModelMask>;
export interface Cutter { cover(photo: Pixels, key: string, signal?: AbortSignal): Promise<Uint8Array>; close(): void }

/** No model is fetched: what is not on this Mac is not there. `onChip`: the same model on the graphics chip, asked first; where that fails once, the processor does the rest. `GIMPSHOP_OBJECT_MODEL_NATIVE=on` runs it on the chip by another way. */
export function cutterIn(folder: string, onChip?: OnChip): Cutter {
  let model: ReturnType<typeof openLocalObjectModel> | null = null, chip = onChip;
  return {
    cover: keptMasks(folder, async (photo, signal) => {
      if (chip) try { return await chip(photo, signal); } catch { signal?.throwIfAborted(); chip = undefined; }
      const { data, height, width } = photo;
      model ??= openLocalObjectModel({ native: PATIENT, fetch: () => Promise.reject(new Error('The cut-out model is not on this Mac.')) });
      return model.segmentObject({ width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
    }),
    close: () => { model?.close(); },
  };
}
