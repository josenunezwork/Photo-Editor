/**
 * The cuts of the desk's tools, kept from one run of the command to the next: the next wish on the same photo does not wait again for the large models. Only an outline is kept, under a print
 * of the photo's pixels, the question and all the code and models behind the answer; it never leaves this Mac, and over its cap the ones not used for longest go (pydesk/deskStore.ts).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { release } from 'node:os';
import { join } from 'node:path';

import { localModelCacheDirectory } from '../../../scripts/marketplaceBatch/liteRtNode';
import { callDigest, deskStore, pictureDigest, type StoreSize } from '../pydesk/deskStore';
import type { DeskAnswer, DeskPicture, DeskTools } from '../pydesk/deskToolsPort';

/** An outline takes 20 KB to 1 MB. */
const SIZE: StoreSize = { most: 50_000_000, least: 40_000_000, each: 50_000_000 };
const HERE = import.meta.dirname;
export const keptCutsFolder = (): string => join(localModelCacheDirectory(), 'cuts');

/** A print of what makes a cut: the command's own code (askInOnePiece.mjs), the page of the graphics chip, the script of the finder by words, and the system they run on. Null where the code is not known: then nothing is kept. */
let madeBy: Promise<string | null> | null = null;
export const cutsMadeBy = (): Promise<string | null> => madeBy ??= lookedAt();
async function lookedAt(): Promise<string | null> {
  const code: unknown = Reflect.get(globalThis, Symbol.for('gimpshop.ask.code'));
  if (typeof code !== 'string') return null;
  const need = createRequire(join(HERE, '../../package.json')), { build } = need('esbuild') as typeof import('esbuild'), { version } = need('electron/package.json') as { readonly version: string };
  const { outputFiles } = await build({ entryPoints: ['graphicsPage.ts', 'graphicsInElectron.ts'].map((name) => join(HERE, name)), outdir: HERE, bundle: true, write: false, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'silent', alias: { '@': join(HERE, '../../../src') } });
  const made = createHash('sha256').update(JSON.stringify([code, version, process.version, release(), process.env.GIMPSHOP_OBJECT_MODEL_NATIVE ?? null]));
  for (const { contents } of outputFiles) made.update(contents);
  return made.update(readFileSync(join(HERE, '../../../scripts/generalImageWorker/sam31Native.py'))).digest('hex');
}

/** `madeBy`: see `cutsMadeBy`. */
export function withKeptCuts(tools: DeskTools, madeBy: string | null, folder = keptCutsFolder(), size = SIZE): DeskTools {
  if (madeBy === null) return tools;
  const store = deskStore(folder, size);
  const kept = <Asked extends object>(tool: 'find' | 'cutout', make: (photo: DeskPicture, asked: Asked, signal: AbortSignal) => Promise<DeskAnswer>) => async (photo: DeskPicture, asked: Asked, signal: AbortSignal): Promise<DeskAnswer> => {
    const { data, height, width } = photo, print = callDigest({ tools: `${madeBy} ${tools.name}`, tool, args: asked, pictures: [pictureDigest(width, height, new Uint8Array(data.buffer, data.byteOffset, data.byteLength))] });
    const before = await store.read(print).catch(() => null);
    signal.throwIfAborted();
    if (before) return before;
    const made = await make(photo, asked, signal);
    // A full disk costs the next run its time, and this one nothing.
    if (!made.isPassing && !made.isOpen) try { mkdirSync(folder, { recursive: true, mode: 0o700 }); await store.keep(print, made); } catch { /* It is made again. */ }
    return made;
  };
  return { ...tools, find: kept('find', tools.find), cutout: kept('cutout', tools.cutout), close: () => { tools.close(); void store.close(); } };
}
