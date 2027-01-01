/** Masks of a model that stay in a folder, each made once, under the print of its photo. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Pixels } from '@/lib/automation/askChain/types';
import { coverAt } from '@/lib/automation/askSet/coverAt';

export interface ModelMask { readonly width: number; readonly height: number; readonly alpha: Uint8Array }

/** A mask as long as its own first lines say; any other is made again. */
function isWhole(path: string): boolean {
  if (!existsSync(path)) return false;
  const kept = readFileSync(path);
  return kept.length > 8 && kept.length === 8 + kept.readUInt32LE(0) * kept.readUInt32LE(4);
}

/** What is given is as large as the photo. */
export function keptMasks(folder: string, make: (photo: Pixels, signal?: AbortSignal) => Promise<ModelMask>): (photo: Pixels, key: string, signal?: AbortSignal) => Promise<Uint8Array> {
  mkdirSync(folder, { recursive: true });
  return async (photo, key, signal) => {
    const path = join(folder, `${key}.mask`);
    if (!isWhole(path)) {
      const found = await make(photo, signal), out = Buffer.alloc(8 + found.alpha.length);
      out.writeUInt32LE(found.width, 0); out.writeUInt32LE(found.height, 4); out.set(found.alpha, 8);
      const part = `${path}.${process.pid.toString()}.tmp`;
      writeFileSync(part, out); renameSync(part, path);
    }
    const kept = readFileSync(path);
    return coverAt({ width: kept.readUInt32LE(0), height: kept.readUInt32LE(4), alpha: kept.subarray(8) }, photo);
  };
}
