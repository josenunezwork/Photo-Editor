/** Cuts out photos of a set side by side, as the app does with workers: here each has a process of its own, bundled once so workers start without vite-node. */
import { fork, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { availableParallelism, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { KeptCut } from '@/lib/automation/askSet/keptCuts';
import type { KnowAsk } from '@/lib/automation/askSet/knowCut';
import { places, sideBySide, type SideBySide } from '@/lib/automation/askSet/sideBySide';
import type { SamFinder } from '@/lib/automation/cutTool/samLooks';

import { readSetPhoto, type FromChild, type ToChild } from './knowChildWire';
import type { OnChip } from './setCuts';

export { readSetPhoto, type FromChild, type ToChild };
export interface KnowAside { readonly atOnce: SideBySide; know(path: string, ask: KnowAsk, signal: AbortSignal): Promise<KeptCut>; close(): void }

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const CHILD_ENTRY = fileURLToPath(new URL('./knowChild.ts', import.meta.url));
const VITE_ENV = JSON.stringify({ BASE_URL: '/', DEV: true, MODE: 'development', PROD: false, SSR: true });
let childBundle: Promise<string> | null = null, bundleDir: string | null = null;
process.once('exit', () => { if (bundleDir) try { rmSync(bundleDir, { recursive: true, force: true }); } catch { /* gone */ } });

const isWord = (char: string | undefined): boolean => char !== undefined && /[A-Za-z0-9_$]/u.test(char);

/** Replaces bare `import.meta.url` and `import.meta.dirname` expressions without touching string literals or comments. */
export function replaceImportMeta(text: string, filePath: string): string {
  const url = JSON.stringify(pathToFileURL(filePath).href), dir = JSON.stringify(dirname(filePath));
  const out: string[] = [], templateBraces: number[] = [];
  let i = 0, copyFrom = 0;
  const flush = (end: number, replacement: string): void => { out.push(text.slice(copyFrom, end), replacement); };
  while (i < text.length) {
    const ch = text[i]!, next = text[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      i += 1;
      while (i < text.length && text[i] !== quote) { i += text[i] === '\\' ? 2 : 1; }
      i += 1;
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < text.length) {
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === '`') { i += 1; break; }
        if (text[i] === '$' && text[i + 1] === '{') { templateBraces.push(0); i += 2; break; }
        i += 1;
      }
      continue;
    }
    if (templateBraces.length && ch === '{') { templateBraces[templateBraces.length - 1]! += 1; i += 1; continue; }
    if (templateBraces.length && ch === '}') {
      if (templateBraces[templateBraces.length - 1]! > 0) { templateBraces[templateBraces.length - 1]! -= 1; i += 1; continue; }
      templateBraces.pop();
      i += 1;
      while (i < text.length) {
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === '`') { i += 1; break; }
        if (text[i] === '$' && text[i + 1] === '{') { templateBraces.push(0); i += 2; break; }
        i += 1;
      }
      continue;
    }
    if (ch === 'i' && !isWord(text[i - 1])) {
      if (text.startsWith('import.meta.url', i) && !isWord(text[i + 15])) { flush(i, url); i += 15; copyFrom = i; continue; }
      if (text.startsWith('import.meta.dirname', i) && !isWord(text[i + 19])) { flush(i, dir); i += 19; copyFrom = i; continue; }
    }
    i += 1;
  }
  if (copyFrom === 0) return text;
  out.push(text.slice(copyFrom));
  return out.join('');
}

export async function bundleKnowChild(entry = CHILD_ENTRY, root = ROOT): Promise<{ readonly folder: string; readonly outfile: string }> {
  const { build } = await import('esbuild');
  const folder = mkdtempSync(join(tmpdir(), 'know-child-'));
  const outfile = join(folder, 'knowChild.cjs');
  await build({
    absWorkingDir: root, entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', target: 'node22', packages: 'external', outfile, logLevel: 'warning',
    alias: { '@': join(root, 'src') }, define: { 'import.meta.env': VITE_ENV },
    plugins: [{
      name: 'own-place',
      setup: (on) => {
        on.onLoad({ filter: /\.(?:ts|tsx|mjs)$/ }, async ({ path }) => {
          const text = await readFile(path, 'utf8');
          const replaced = replaceImportMeta(text, path);
          if (replaced === text) return null;
          return { loader: path.endsWith('.mjs') ? 'js' : path.endsWith('.tsx') ? 'tsx' : 'ts', contents: replaced };
        });
      },
    }],
  });
  return { folder, outfile };
}

function builtChild(): Promise<string> {
  if (!childBundle) {
    childBundle = bundleKnowChild().then(({ folder, outfile }) => { bundleDir = folder; return outfile; });
    void childBundle.catch(() => { childBundle = null; });
  }
  return childBundle;
}

/** `made` hears by which finder each photo was cut out. `onChip`: shared GPU cut-out model in the parent, avoiding CPU WASM per worker. */
export function knowAside(masks: string, sam: SamFinder | null = null, made: (name: string, by: string) => void = () => undefined, onChip?: OnChip): KnowAside {
  const atOnce = sideBySide(availableParallelism(), totalmem()), free: ChildProcess[] = [], all = new Set<ChildProcess>(), workers = onChip ? Math.max(atOnce.cuts, Math.min(8, availableParallelism())) : atOnce.cuts, inTurn = places(workers), cpuTurn = places(atOnce.cuts);
  let chipActive = 0, chipFailed = false;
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
      const cpuSlot: { release: (() => void) | null } = { release: null };
      let finished = false;
      const holdCpu = (): Promise<void> => {
        if (cpuSlot.release) return Promise.resolve();
        return new Promise<void>((acquired) => {
          void cpuTurn(() => new Promise<void>((done) => {
            if (finished) { done(); acquired(); return; }
            cpuSlot.release = done;
            acquired();
          }));
        });
      };
      try {
        if (chipFailed) await holdCpu();
        signal.throwIfAborted();
        const waiting = free.pop(), child = waiting ?? await start(), hear = (): Promise<Exclude<FromChild, { call: number } | { chipCall: number }>> => new Promise((resolve, reject) => {
          const gone = (): void => { all.delete(child); reject(new Error('The process that cuts out has ended.')); }, listen = (said: FromChild): void => {
            if ('chipCall' in said) {
              const sendReply = (reply: ToChild): void => { if (child.connected) child.send(reply); };
              const failChip = (error: string): void => {
                chipFailed = true;
                void holdCpu().then(() => { sendReply({ chipAnswers: said.chipCall, error }); });
              };
              if (chipFailed) { failChip('The cut-out model on the chip is unavailable.'); return; }
              chipActive += 1;
              const finishChip = (): void => {
                chipActive -= 1;
                if (chipActive === 0) for (const wake of chipIdle.splice(0)) wake();
              };
              onChip!(said.photo, signal).then(
                (mask) => { finishChip(); sendReply({ chipAnswers: said.chipCall, mask }); },
                (error: unknown) => { finishChip(); failChip(String(error)); },
              );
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
        child.send({ ask, path, hasSam: sam !== null, hasChip: onChip !== undefined && !chipFailed } satisfies ToChild);
        const said = await hears;
        if (chipFailed && all.size > atOnce.cuts) { all.delete(child); child.disconnect(); } else free.push(child);
        if (!('kept' in said)) throw new Error('why' in said ? said.why : 'The process that cuts out gave no answer.');
        made(ask.name, said.by);
        return said.kept;
      } finally {
        finished = true;
        cpuSlot.release?.();
      }
    }),
    close: () => { for (const child of all) child.disconnect(); },
  };
}
