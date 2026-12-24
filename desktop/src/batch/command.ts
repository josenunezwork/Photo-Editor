// The batch proof: a folder batch started from the app, with no finished screen yet. Two ways in, both for developers:
// a View menu item in builds that are not packaged, and `--batch-proof <photos> <results>`, which runs hidden on a
// throwaway data folder, prints one JSON line and exits.

import * as nodePath from 'node:path';

import { startBatch, type BatchEnd, type BatchHostDeps, type BatchRequest, type BatchRun } from './host';

/** The window event that carries one progress line to the page. */
export const BATCH_LINE_EVENT = 'gimpshop-desktop-batch-line';

/** A fixed script around one line of text. The line is only ever data. */
export function batchLineScript(line: string): string {
  return `window.dispatchEvent(new CustomEvent('${BATCH_LINE_EVENT}', { detail: ${JSON.stringify(line)} })); true`;
}

/** The part of a window that shows a batch at work. */
export interface BatchWindow {
  isDestroyed(): boolean;
  setTitle(title: string): void;
  readonly webContents: { executeJavaScript(script: string): Promise<unknown> };
}

export interface BatchCommand {
  running(): boolean;
  /** Refused while another batch works: one at a time on a Mac. */
  run(request: BatchRequest): Promise<BatchEnd & { readonly lines: number; readonly shown: number }>;
  stop(): Promise<void>;
}

export function createBatchCommand(deps: { readonly host: () => BatchHostDeps; readonly window: () => BatchWindow | null; readonly title: string; readonly log?: (line: string) => void }): BatchCommand {
  let current = null as BatchRun | null;
  return {
    running: () => current !== null,
    async run(request) {
      if (current) throw new Error('A batch is already working.');
      let lines = 0, shown = 0, last: Promise<unknown> = Promise.resolve();
      const run = startBatch(request, deps.host(), (line) => {
        lines += 1;
        deps.log?.(line);
        const window = deps.window();
        if (!window || window.isDestroyed()) return;
        window.setTitle(`${line.slice(0, 120)} — ${deps.title}`);
        last = Promise.all([last, window.webContents.executeJavaScript(batchLineScript(line)).then(() => { shown += 1; }, () => undefined)]);
      });
      current = run;
      try {
        const end = await run.ended;
        await last;
        return { ...end, lines, shown };
      } finally {
        current = null;
        const window = deps.window();
        if (window && !window.isDestroyed()) window.setTitle(deps.title);
      }
    },
    async stop() { await current?.stop(); },
  };
}

/** `--batch-proof <photos> <results> [--batch-stop-after <seconds>]`: whole paths only. */
export function batchProofRequest(argv: readonly string[]): (BatchRequest & { readonly stopAfterMs?: number }) | null {
  const at = argv.indexOf('--batch-proof');
  if (at < 0) return null;
  const [input, out] = [argv[at + 1], argv[at + 2]];
  if (!input || !out || !nodePath.isAbsolute(input) || !nodePath.isAbsolute(out)) throw new Error('--batch-proof needs two whole paths: photos and results');
  const stop = argv.indexOf('--batch-stop-after'), seconds = stop < 0 ? NaN : Number(argv[stop + 1]);
  return { input, out, jobs: 2, ...(seconds > 0 ? { stopAfterMs: seconds * 1000 } : {}) };
}
