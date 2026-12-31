/** What costly calls gave, kept on disk under a print of what went in: the same call again costs nothing, in this request and in the next one on the same photo. Only the app writes here. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { deflate, inflate } from 'node:zlib';

import { isRecord } from '@/lib/guards';

export interface DeskAnswer { /** Plain values, as JSON has them. */ readonly value: Readonly<Record<string, unknown>>; /** One byte a pixel, each as large as the picture. */ readonly masks: readonly Uint8Array[] }
export interface DeskStore { readonly read: (print: string) => Promise<DeskAnswer | null>; readonly keep: (print: string, answer: DeskAnswer) => Promise<void> }

const pack = promisify<Uint8Array, { level: number }, Buffer>(deflate), unpack = promisify<Uint8Array, { maxOutputLength: number }, Buffer>(inflate);

/** The same for the same pixels; cg makes it of the same bytes (desktop/python/kernel.py). */
export const pictureDigest = (width: number, height: number, bytes: Uint8Array): string => createHash('sha256').update(`${width} ${height}\n`).update(bytes).digest('hex');
/** `tools`: which tools gave the answer. Another model or a changed tool has another name, and nothing kept from before counts for it. */
export const callDigest = (call: { readonly tools: string; readonly tool: string; readonly args: object; readonly pictures: readonly string[] }): string => createHash('sha256').update(JSON.stringify([call.tools, call.tool, call.args, call.pictures])).digest('hex');

export function deskStore(folder: string): DeskStore {
  const factsAt = (print: string): string => join(folder, `${print}.json`), maskAt = (print: string, n: number): string => join(folder, `${print}.${n}.mask`);
  /** Whole or not there: whoever reads beside us never sees half a file. */
  const lay = async (path: string, bytes: Uint8Array | string): Promise<void> => { const part = `${path}.${process.pid}.part`; await writeFile(part, bytes); await rename(part, path); };
  return {
    read: async (print) => {
      try {
        const facts: unknown = JSON.parse(await readFile(factsAt(print), 'utf8'));
        if (!isRecord(facts) || !isRecord(facts.value) || !Array.isArray(facts.masks)) return null;
        const masks = await Promise.all(facts.masks.map(async (size: unknown, n) => {
          const mask = await unpack(await readFile(maskAt(print, n)), { maxOutputLength: Number(size) });
          if (mask.length !== size) throw new Error('A kept mask is not whole.');
          return mask;
        }));
        return { value: facts.value, masks };
      } catch { return null; }
    },
    keep: async (print, { masks, value }) => {
      await mkdir(folder, { recursive: true });
      await Promise.all(masks.map(async (mask, n) => { await lay(maskAt(print, n), await pack(mask, { level: 1 })); }));
      await lay(factsAt(print), JSON.stringify({ value, masks: masks.map(({ length }) => length) }));
    },
  };
}
