/** Cuts out photos of a set side by side, as the app does with workers: here each has a process of its own, bundled once so workers start without vite-node. */
import { fork, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { availableParallelism, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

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

/** Replaces bare `import.meta.url` and `import.meta.dirname` expressions using TypeScript's parser so strings, comments, templates, and regex literals are untouched. */
export function replaceImportMeta(text: string, filePath: string): string {
  if (!text.includes('import.meta.url') && !text.includes('import.meta.dirname')) return text;
  const url = JSON.stringify(pathToFileURL(filePath).href), dir = JSON.stringify(dirname(filePath));
  const kind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : filePath.endsWith('.mjs') ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const source = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, false, kind);
  const edits: { readonly start: number; readonly end: number; readonly value: string }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && ts.isMetaProperty(node.expression) && node.expression.keywordToken === ts.SyntaxKind.ImportKeyword) {
      if (node.name.text === 'url') { edits.push({ start: node.getStart(source), end: node.getEnd(), value: url }); return; }
      if (node.name.text === 'dirname') { edits.push({ start: node.getStart(source), end: node.getEnd(), value: dir }); return; }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (!edits.length) return text;
  let out = text;
  for (let i = edits.length - 1; i >= 0; i -= 1) {
    const { end, start, value } = edits[i]!;
    out = `${out.slice(0, start)}${value}${out.slice(end)}`;
  }
  return out;
}

export async function bundleKnowChild(entry = CHILD_ENTRY, root = ROOT): Promise<{ readonly folder: string; readonly outfile: string }> {
  const { build } = await import('esbuild');
  const folder = mkdtempSync(join(tmpdir(), 'know-child-'));
  const outfile = join(folder, 'knowChild.cjs');
  try {
    const rootModules = join(root, 'node_modules');
    if (existsSync(rootModules)) symlinkSync(rootModules, join(folder, 'node_modules'), 'dir');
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
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }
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
  let chipActive = 0, chipFailed = false, closed = false;
  const chipIdle: (() => void)[] = [];
  const waitChipIdle = (signal: AbortSignal): Promise<void> => (chipActive === 0 || signal.aborted ? Promise.resolve() : new Promise((done) => {
    const wake = (): void => { signal.removeEventListener('abort', onAbort); done(); };
    const onAbort = (): void => {
      const at = chipIdle.indexOf(wake);
      if (at >= 0) chipIdle.splice(at, 1);
      done();
    };
    chipIdle.push(wake);
    signal.addEventListener('abort', onAbort, { once: true });
  }));
  const nodePath = [join(ROOT, 'node_modules'), process.env.NODE_PATH].filter(Boolean).join(':');
  const start = async (): Promise<ChildProcess> => {
    const script = await builtChild();
    if (closed) throw new Error('The process that cuts out has ended.');
    const child = fork(script, ['--', masks], { execArgv: [], serialization: 'advanced', env: { ...process.env, NODE_PATH: nodePath, GIMPSHOP_OBJECT_MODEL_THREADS: '4' } });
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
        if (cpuSlot.release || signal.aborted) return Promise.resolve();
        return new Promise<void>((acquired) => {
          let settled = false;
          const finish = (): void => { if (!settled) { settled = true; signal.removeEventListener('abort', onAbort); acquired(); } };
          const onAbort = (): void => { finish(); };
          signal.addEventListener('abort', onAbort, { once: true });
          void cpuTurn(() => new Promise<void>((done) => {
            if (finished || signal.aborted) { done(); finish(); return; }
            cpuSlot.release = done;
            finish();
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
              if (signal.aborted) { sendReply({ chipAnswers: said.chipCall, aborted: true }); return; }
              const failChip = (error: string): void => {
                chipFailed = true;
                void holdCpu().then(() => { sendReply(signal.aborted ? { chipAnswers: said.chipCall, aborted: true } : { chipAnswers: said.chipCall, error }); });
              };
              if (chipFailed) { failChip('The cut-out model on the chip is unavailable.'); return; }
              chipActive += 1;
              const finishChip = (): void => {
                chipActive -= 1;
                if (chipActive === 0) for (const wake of chipIdle.splice(0)) wake();
              };
              Promise.resolve().then(() => onChip!(said.photo, signal)).then(
                (mask) => { finishChip(); sendReply(signal.aborted ? { chipAnswers: said.chipCall, aborted: true } : { chipAnswers: said.chipCall, mask }); },
                (error: unknown) => {
                  finishChip();
                  if (signal.aborted) { sendReply({ chipAnswers: said.chipCall, aborted: true }); return; }
                  failChip(String(error));
                },
              );
              return;
            }
            if ('call' in said) {
              const sendAnswer = (reply: ToChild): void => { if (child.connected) child.send(reply); };
              if (signal.aborted) { sendAnswer({ answers: said.call, aborted: true }); return; }
              void waitChipIdle(signal).then(() => {
                if (signal.aborted) { sendAnswer({ answers: said.call, aborted: true }); return; }
                return Promise.resolve().then(() => (sam![said.what] as (...all: unknown[]) => Promise<unknown>)(...said.given, signal)).then(
                  (value) => { sendAnswer(signal.aborted ? { answers: said.call, aborted: true } : { answers: said.call, value }); },
                  () => { sendAnswer(signal.aborted ? { answers: said.call, aborted: true } : { answers: said.call, value: null }); },
                );
              });
              return;
            }
            child.off('exit', gone); child.off('message', listen); resolve(said);
          };
          child.once('exit', gone);
          child.on('message', listen);
        });
        if (!waiting) await hear();
        if (signal.aborted) {
          if (chipFailed && all.size > atOnce.cuts) { all.delete(child); child.disconnect(); } else free.push(child);
          signal.throwIfAborted();
        }
        const hears = hear();
        const sendAbort = (): void => { if (child.connected) child.send({ abort: true } satisfies ToChild); };
        signal.addEventListener('abort', sendAbort, { once: true });
        child.send({ ask, path, hasSam: sam !== null, hasChip: onChip !== undefined && !chipFailed } satisfies ToChild);
        let said: Exclude<FromChild, { call: number } | { chipCall: number }>;
        try { said = await hears; } finally { signal.removeEventListener('abort', sendAbort); }
        if (chipFailed && all.size > atOnce.cuts) { all.delete(child); child.disconnect(); } else free.push(child);
        signal.throwIfAborted();
        if (!('kept' in said)) throw new Error('why' in said ? said.why : 'The process that cuts out gave no answer.');
        made(ask.name, said.by);
        return said.kept;
      } finally {
        finished = true;
        cpuSlot.release?.();
      }
    }),
    close: () => { closed = true; for (const child of all) child.disconnect(); },
  };
}
