/** The cut-out model for a run over many photos: each mask is made once and stays in a folder, under the print of its photo. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Pixels } from '@/lib/automation/askChain/types';
import { sized } from '@/lib/automation/askChain/picture';

import { openLocalObjectModel } from '../../../scripts/marketplaceBatch/localObjectModel';

/** The Mac may be busy with others: a start can take minutes. */
const PATIENT = { startTimeoutMs: 300_000, requestTimeoutMs: 120_000 };

export interface Cutter { cover(photo: Pixels, key: string): Promise<Uint8Array>; close(): void }

/** A mask as long as its own first lines say; any other is made again. */
function isWhole(path: string): boolean {
  if (!existsSync(path)) return false;
  const kept = readFileSync(path);
  return kept.length > 8 && kept.length === 8 + kept.readUInt32LE(0) * kept.readUInt32LE(4);
}

/** No model is fetched: what is not on this Mac is not there. `GIMPSHOP_OBJECT_MODEL_NATIVE=on` runs it on the graphics chip. */
export function cutterIn(folder: string): Cutter {
  let model: ReturnType<typeof openLocalObjectModel> | null = null;
  mkdirSync(folder, { recursive: true });
  return {
    async cover({ data, height, width }, key) {
      const path = join(folder, `${key}.mask`);
      if (!isWhole(path)) {
        model ??= openLocalObjectModel({ native: PATIENT, fetch: () => Promise.reject(new Error('The cut-out model is not on this Mac.')) });
        const found = await model.segmentObject({ width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }), out = Buffer.alloc(8 + found.alpha.length);
        out.writeUInt32LE(found.width, 0); out.writeUInt32LE(found.height, 4); out.set(found.alpha, 8);
        const part = `${path}.${process.pid.toString()}.tmp`;
        writeFileSync(part, out); renameSync(part, path);
      }
      const kept = readFileSync(path), w = kept.readUInt32LE(0), h = kept.readUInt32LE(4), gray = new Uint8ClampedArray(w * h * 4);
      for (let p = 0; p < w * h; p += 1) { gray.fill(kept[8 + p]!, p * 4, p * 4 + 3); gray[p * 4 + 3] = 255; }
      const large = sized({ width: w, height: h, data: gray }, { width, height }), cover = new Uint8Array(width * height);
      for (let p = 0; p < cover.length; p += 1) cover[p] = large.data[p * 4]!;
      return cover;
    },
    close: () => { model?.close(); },
  };
}
