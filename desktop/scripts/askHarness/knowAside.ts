/** Cuts out photos of a set side by side, as the app does with workers: here each has a process of its own, bundled once so workers start without vite-node. */
import { fork, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { availableParallelism, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { KeptCut } from '@/lib/automation/askSet/keptCuts';
import type { KnowAsk } from '@/lib/automation/askSet/knowCut';
import type { SamCall } from '@/lib/automation/askSet/knowCutCalls';
import { places, sideBySide, type SideBySide } from '@/lib/automation/askSet/sideBySide';
import type { SamFinder } from '@/lib/automation/cutTool/samLooks';

import { loadHandImage } from '../../../scripts/hand/io';
import type { ModelMask } from './keptMasks';
import type { OnChip } from './setCuts';

export const readSetPhoto = (path: string): Pixels => { const { photo: { data, height, width } } = loadHandImage(path); return { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }; };

export type ToChild =
  | { readonly ask: KnowAsk; readonly path: string; readonly hasSam: boolean; readonly hasChip?: boolean }
  | { readonly answers: number; readonly value: unknown }
  | { readonly chipAnswers: number; readonly mask?: ModelMask; readonly error?: string };
export type FromChild =
  | { readonly open: true }
  | { readonly kept: KeptCut; readonly by: string }
  | { readonly why: string }
  | { readonly call: number; readonly what: SamCall; readonly given: readonly unknown[] }
  | { readonly chipCall: number; readonly photo: Pixels };
export interface KnowAside { readonly atOnce: SideBySide; know(path: string, ask: KnowAsk, signal: AbortSignal): Promise<KeptCut>; close(): void }

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const CHILD_ENTRY = fileURLToPath(new URL('./knowChild.ts', import.meta.url));
const VITE_ENV = JSON.stringify({ BASE_URL: '/', DEV: true, MODE: 'development', PROD: false, SSR: true });
let childBundle: Promise<string> | null = null, bundleDir: string | null = null;
process.once('exit', () => { if (bundleDir) try { rmSync(bundleDir, { recursive: true, force: true }); } catch { /* gone */ } });

function builtChild(): Promise<string> {
  if (!childBundle) {
    childBundle = (async () => {
      const { build } = await import('esbuild');
      const folder = mkdtempSync(join(tmpdir(), 'know-child-'));
      bundleDir = folder;
      const outfile = join(folder, 'knowChild.cjs');
      await build({
        absWorkingDir: ROOT, entryPoints: [CHILD_ENTRY], bundle: true, platform: 'node', format: 'cjs', target: 'node22', packages: 'external', outfile, logLevel: 'warning',
        alias: { '@': join(ROOT, 'src') }, define: { 'import.meta.env': VITE_ENV },
        plugins: [{
          name: 'own-place',
          setup: (on) => {
            on.onLoad({ filter: /\.(?:ts|tsx|mjs)$/ }, async ({ path }) => {
              const text = await readFile(path, 'utf8');
              if (!/import\.meta\.(?:url|dirname)/u.test(text)) return null;
              return { loader: path.endsWith('.mjs') ? 'js' : path.endsWith('.tsx') ? 'tsx' : 'ts', contents: text.replaceAll('import.meta.url', () => JSON.stringify(pathToFileURL(path).href)).replaceAll('import.meta.dirname', () => JSON.stringify(dirname(path))) };
            });
          },
        }],
      });
      return outfile;
    })();
    void childBundle.catch(() => { childBundle = null; });
  }
  return childBundle;
}

/** `made` hears by which finder each photo was cut out. `onChip`: shared GPU cut-out model in the parent, avoiding CPU WASM per worker. */
export function knowAside(masks: string, sam: SamFinder | null = null, made: (name: string, by: string) => void = () => undefined, onChip?: OnChip): KnowAside {
  const atOnce = sideBySide(availableParallelism(), totalmem()), free: ChildProcess[] = [], all = new Set<ChildProcess>(), workers = onChip ? Math.max(atOnce.cuts, Math.min(8, availableParallelism())) : atOnce.cuts, inTurn = places(workers);
  let chipActive = 0;
  const chipIdle: (() => void)[] = [];
  const waitChipIdle = (): Promise<void> => (chipActive === 0 ? Promise.resolve() : new Promise((done) => { chipIdle.push(done); }));
  const nodePath = [join(ROOT, 'node_modules'), process.env.NODE_PATH].filter(Boolean).join(':');
  const start = async (): Promise<ChildProcess> => {
    const script = await builtChild();
    const child = fork(script, ['--', masks], { serialization: 'advanced', env: { ...process.env, NODE_PATH: nodePath, GIMPSHOP_OBJECT_MODEL_THREADS: '4' } });
    all.add(child);
    return child;
  };
  return {
    atOnce,
    know: (path, ask, signal) => inTurn(async () => {
      signal.throwIfAborted();
      const waiting = free.pop(), child = waiting ?? await start(), hear = (): Promise<Exclude<FromChild, { call: number } | { chipCall: number }>> => new Promise((resolve, reject) => {
        const gone = (): void => { all.delete(child); reject(new Error('The process that cuts out has ended.')); }, listen = (said: FromChild): void => {
          if ('chipCall' in said) {
            chipActive += 1;
            const done = (reply: ToChild): void => {
              chipActive -= 1;
              if (chipActive === 0) for (const wake of chipIdle.splice(0)) wake();
              if (child.connected) child.send(reply);
            };
            onChip!(said.photo, signal).then((mask) => done({ chipAnswers: said.chipCall, mask }), (error: unknown) => done({ chipAnswers: said.chipCall, error: String(error) }));
            return;
          }
          if ('call' in said) {
            const answer = (value: unknown): void => { if (child.connected) child.send({ answers: said.call, value } satisfies ToChild); };
            waitChipIdle().then(() => (sam![said.what] as (...all: unknown[]) => Promise<unknown>)(...said.given, signal)).then(answer, () => { answer(null); });
            return;
          }
          child.off('exit', gone); child.off('message', listen); resolve(said);
        };
        child.once('exit', gone);
        child.on('message', listen);
      });
      if (!waiting) await hear();
      const hears = hear();
      child.send({ ask, path, hasSam: sam !== null, hasChip: onChip !== undefined } satisfies ToChild);
      const said = await hears;
      free.push(child);
      if (!('kept' in said)) throw new Error('why' in said ? said.why : 'The process that cuts out gave no answer.');
      made(ask.name, said.by);
      return said.kept;
    }),
    close: () => { for (const child of all) child.disconnect(); },
  };
}
