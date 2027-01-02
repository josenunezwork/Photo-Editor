/**
 * The cuts of the desk's tools, kept from one run of the command to the next: the next wish on the same photo does not wait again for the large models. Only an outline of an unnamed call is kept, under a print
 * of the photo's pixels, the question and all the code and models behind the answer; it never leaves this Mac, and over its cap the ones not used for longest go (pydesk/deskStore.ts).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { release } from 'node:os';
import { join } from 'node:path';

import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';

import { appFolder } from '../../../scripts/claudeKey/askWayChoice';
import { engineSettingsPath, readEngineSettings } from '../../../scripts/generalImageWorker/engineSettings';
import { isNativeObjectModelEnabled, liteRtWasmDirectory, localModelCacheDirectory, resolveNativeObjectModelPython, resolveNativeObjectModelRunnerPath } from '../../../scripts/marketplaceBatch/liteRtNode';
import { callDigest, deskStore, pictureDigest, type StoreSize } from '../pydesk/deskStore';
import type { DeskAnswer, DeskPicture, DeskTools } from '../pydesk/deskToolsPort';

/** An outline takes 20 KB to 1 MB. */
const SIZE: StoreSize = { most: 50_000_000, least: 40_000_000, each: 5_000_000 };
const HERE = import.meta.dirname;
export const keptCutsFolder = (): string => join(localModelCacheDirectory(), 'cuts');

const fileStamp = (path: string): readonly [number, number] | null => { try { const { mtimeMs, size } = statSync(path); return [size, mtimeMs]; } catch { return null; } };
const hasUsualCutter = (env: NodeJS.ProcessEnv): boolean => {
  const { byteLength, fileName } = SALIENT_OBJECT_MODEL;
  try { return statSync(join(localModelCacheDirectory(env), fileName)).size === byteLength; } catch { return false; }
};
async function samStamp(app: string, env: NodeJS.ProcessEnv): Promise<unknown> {
  try {
    const desk = JSON.parse(readFileSync(join(app, 'desktop.json'), 'utf8')) as Record<string, unknown>;
    if (typeof desk.sam31Checkpoint === 'string' && typeof desk.sam31CodeRoot === 'string' && typeof desk.modelsPython === 'string') {
      return ['desktop', desk.modelsPython, desk.sam31CodeRoot, desk.sam31Checkpoint, fileStamp(desk.sam31Checkpoint)];
    }
  } catch { /* Fall through to engine settings. */ }
  const { 'sam31-checkpoint': checkpoint, 'sam31-code-root': codeRoot, 'sam31-python': python } = await readEngineSettings(engineSettingsPath(env)).catch(() => ({}) as Awaited<ReturnType<typeof readEngineSettings>>);
  return checkpoint && codeRoot && python ? ['engine', python, codeRoot, checkpoint, fileStamp(checkpoint)] : null;
}

/** A print of what makes a cut: the command's own code (askInOnePiece.mjs), the page of the graphics chip, the cut-out runtimes and models, the finder by words, and the system they run on. Null where the code is not known: then nothing is kept. */
export async function cutsIdentity({ app = appFolder(), code = Reflect.get(globalThis, Symbol.for('gimpshop.ask.code')), env = process.env }: { readonly app?: string; readonly code?: unknown; readonly env?: NodeJS.ProcessEnv } = {}): Promise<string | null> {
  if (typeof code !== 'string') return null;
  const need = createRequire(join(HERE, '../../package.json')), { build } = need('esbuild') as typeof import('esbuild'), { version } = need('electron/package.json') as { readonly version: string };
  const [page, main, sam] = await Promise.all([
    build({ entryPoints: [join(HERE, 'graphicsPage.ts')], bundle: true, write: false, platform: 'browser', format: 'iife', target: 'chrome140', logLevel: 'silent', alias: { '@': join(HERE, '../../../src') } }),
    build({ entryPoints: [join(HERE, 'graphicsInElectron.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'silent', logOverride: { 'empty-import-meta': 'silent' } }),
    samStamp(app, env),
  ]);
  const wasm = liteRtWasmDirectory(), nativeRunner = resolveNativeObjectModelRunnerPath();
  const made = createHash('sha256').update(JSON.stringify([code, version, process.version, release(), hasUsualCutter(env), isNativeObjectModelEnabled(env), resolveNativeObjectModelPython(env), sam]));
  for (const { contents } of [...page.outputFiles, ...main.outputFiles]) made.update(contents);
  for (const file of [join(wasm, 'litert_wasm_internal.js'), join(wasm, 'litert_wasm_internal.wasm'), join(HERE, '../../../scripts/generalImageWorker/sam31Native.py'), ...(nativeRunner ? [nativeRunner] : [])]) made.update(readFileSync(file));
  return made.digest('hex');
}
let madeBy: Promise<string | null> | null = null;
export const cutsMadeBy = (): Promise<string | null> => madeBy ??= cutsIdentity();

/** `madeBy`: see `cutsMadeBy`. */
export function withKeptCuts(tools: DeskTools, madeBy: string | null, folder = keptCutsFolder(), size = SIZE): DeskTools {
  if (madeBy === null) return tools;
  const store = deskStore(folder, size);
  const kept = <Asked extends { readonly words: string | null }>(tool: 'find' | 'cutout', make: (photo: DeskPicture, asked: Asked, signal: AbortSignal) => Promise<DeskAnswer>) => async (photo: DeskPicture, asked: Asked, signal: AbortSignal): Promise<DeskAnswer> => {
    // Only outlines of unnamed calls stay on disk: no words from a wish or program are kept here.
    if (asked.words !== null) return make(photo, asked, signal);
    const { data, height, width } = photo, print = callDigest({ tools: `${madeBy} ${tools.name}`, tool, args: asked, pictures: [pictureDigest(width, height, new Uint8Array(data.buffer, data.byteOffset, data.byteLength))] });
    const before = await store.read(print).catch(() => null);
    signal.throwIfAborted();
    if (before) return before;
    const made = await make(photo, asked, signal);
    // A full disk costs the next run its time, and this one nothing.
    if (!made.isPassing && !made.isOpen) try { mkdirSync(folder, { recursive: true, mode: 0o700 }); await store.keep(print, made); } catch { /* It is made again. */ }
    return made;
  };
  return { ...tools, find: kept('find', tools.find), cutout: kept('cutout', tools.cutout), close: () => { const ended = tools.close(); return Promise.all([ended, store.close()]).then(() => undefined); } };
}
