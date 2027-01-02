/**
 * The desk with the real tools on one of the app's sample photos, and what it takes: one line of JSON.
 *   npx vite-node desktop/scripts/askHarness/pyDeskOnSample.ts -- [--env <Python environment>] [--keep <folder>] [--check]
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import type { DeskTools } from '../pydesk/deskToolsPort';
import { startKernel } from '../pydesk/kernelProcess';
import { openPyDesk } from '../pydesk/pyDesk';
import { trialTools } from './pyDeskTools';

const SAMPLE = resolve(import.meta.dirname, '../../../src/ui/hub/samples/sample-product-mug.jpg');
const timed = async (work: () => Promise<unknown>): Promise<number> => { const from = performance.now(); await work(); return Math.round((performance.now() - from) * 10) / 10; };
const middle = (all: readonly number[]): number => [...all].sort((a, b) => a - b)[all.length >> 1]!;

/** Answers at once, so that only the way there and back is measured. */
const atOnce: DeskTools = {
  name: 'at once', close: () => undefined, find: () => Promise.reject(new Error('Not asked here.')),
  cutout: ({ height, width }) => Promise.resolve({ value: { box: [0, 0, width, height], sure: true, why: '' }, masks: [new Uint8Array(width * height).fill(255)] }),
};

export interface OnSampleResult {
  readonly firstStartMs?: number;
  readonly startMs?: number;
  readonly emptyCellMs?: number;
  readonly twelveMegapixelsMs?: number[] | string;
  readonly cut: Awaited<ReturnType<Awaited<ReturnType<typeof openPyDesk>>['run']>>;
  readonly again: Awaited<ReturnType<Awaited<ReturnType<typeof openPyDesk>>['run']>>;
}

export async function runOnSample({ check = false, cuts, env, keep }: { readonly check?: boolean; readonly cuts?: string; readonly env?: string; readonly keep?: string } = {}): Promise<OnSampleResult> {
  const at = keep ? resolve(keep) : realpathSync(mkdtempSync(join(tmpdir(), 'py-desk-try-'))), python = env ? { env: resolve(env) } : {};
  try {
    let bench: Pick<OnSampleResult, 'firstStartMs' | 'startMs' | 'emptyCellMs' | 'twelveMegapixelsMs'> = {};
    if (!check) {
      mkdirSync(join(at, 'starts/work/.tmp'), { recursive: true });
      const start = async (): Promise<void> => { const kernel = await startKernel(join(at, 'starts'), python.env); await kernel.close(); };
      const firstStartMs = await timed(start), startMs: number[] = [];
      for (let turn = 0; turn < 5; turn += 1) startMs.push(await timed(start));
      bench = { firstStartMs, startMs: middle(startMs) };
    }
    const way = await openPyDesk({ folder: join(at, 'way'), tools: atOnce, ...python }), empty: number[] = [];
    try {
      for (let turn = 0; turn < (check ? 1 : 21); turn += 1) empty.push(await timed(() => way.run('pass')));
      const large = await way.run(`import time
times = []
for turn in range(${check ? 1 : 3}):
    img = np.random.default_rng().integers(0, 256, (3000, 4000, 4), np.uint8)
    for again in range(${check ? 1 : 2}):
        began = time.perf_counter(); cg.cutout(img); times.append(round((time.perf_counter() - began) * 1000, 1))
print(times)`);
      bench = { ...bench, emptyCellMs: middle(empty), twelveMegapixelsMs: large.why ?? (JSON.parse(large.printed.trim().split('\n').at(-1)!) as number[]) };
    } finally { await way.close(); }
    const sample = await openPyDesk({ folder: join(at, 'sample'), photos: [SAMPLE], tools: trialTools(cuts ?? join(at, 'sample/store/cuts')), ...python });
    try {
      const cut = await sample.run('img = cg.open("sample-product-mug.jpg")\ncut = cg.cutout(img)\nmask = cut.mask\ncg.show(img, over=cut)\nprint([cut.shape == img.shape and mask.shape == img.shape[:2], mask.dtype.name, float(mask.min()), float(mask.max()), round(float(mask.mean()), 3), cut.box, cut.sure, cut.why])');
      const again = await sample.run('other = cg.cutout(img)\nprint(bool((other == cut).all()))\nprint([(one.box, one.color, one.part_of, one.sure) for one in cg.find(img)])');
      return { ...bench, cut, again };
    } finally { await sample.close(); }
  } finally { if (!keep) rmSync(at, { recursive: true, force: true }); }
}

if (!process.env.VITEST && process.argv[1] && (resolve(process.argv[1]) === fileURLToPath(import.meta.url) || /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(process.argv[1]))) {
  const { values: { check, env, keep } } = parseArgs({ args: process.argv.slice(process.argv.indexOf('--') + 1 || 2), options: { check: { type: 'boolean' }, env: { type: 'string' }, keep: { type: 'string' } } });
  console.log(JSON.stringify(await runOnSample({ check, env, keep })));
}
