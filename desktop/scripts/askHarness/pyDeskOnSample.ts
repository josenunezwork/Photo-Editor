/**
 * The desk with the real tools on one of the app's sample photos, and what it takes: one line of JSON.
 *   npx vite-node desktop/scripts/askHarness/pyDeskOnSample.ts -- [--env <Python environment>] [--keep <folder>]
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import type { DeskTools } from '../pydesk/deskToolsPort';
import { startKernel } from '../pydesk/kernelProcess';
import { openPyDesk } from '../pydesk/pyDesk';
import { trialTools } from './pyDeskTools';

const SAMPLE = resolve(import.meta.dirname, '../../../src/ui/hub/samples/sample-product-mug.jpg');
const { values: { env, keep } } = parseArgs({ args: process.argv.slice(process.argv.indexOf('--') + 1 || 2), options: { env: { type: 'string' }, keep: { type: 'string' } } });
const at = keep ? resolve(keep) : realpathSync(mkdtempSync(join(tmpdir(), 'py-desk-try-'))), python = env ? { env: resolve(env) } : {};
const timed = async (work: () => Promise<unknown>): Promise<number> => { const from = performance.now(); await work(); return Math.round((performance.now() - from) * 10) / 10; };
const middle = (all: readonly number[]): number => [...all].sort((a, b) => a - b)[all.length >> 1]!;

/** Answers at once, so that only the way there and back is measured. */
const atOnce: DeskTools = {
  name: 'at once', close: () => undefined, find: () => Promise.reject(new Error('Not asked here.')),
  cutout: ({ height, width }) => Promise.resolve({ value: { box: [0, 0, width, height], sure: true, why: '' }, masks: [new Uint8Array(width * height).fill(255)] }),
};

mkdirSync(join(at, 'starts/work/.tmp'), { recursive: true });
const start = async (): Promise<void> => { const kernel = await startKernel(join(at, 'starts'), python.env); await kernel.close(); };
const firstStartMs = await timed(start), startMs: number[] = [];
for (let turn = 0; turn < 5; turn += 1) startMs.push(await timed(start));

const way = await openPyDesk({ folder: join(at, 'way'), tools: atOnce, ...python }), empty: number[] = [];
for (let turn = 0; turn < 21; turn += 1) empty.push(await timed(() => way.run('pass')));
const large = await way.run(`import time
times = []
for turn in range(3):
    img = np.random.default_rng().integers(0, 256, (3000, 4000, 4), np.uint8)
    for again in range(2):
        began = time.perf_counter(); cg.cutout(img); times.append(round((time.perf_counter() - began) * 1000, 1))
print(times)`);
await way.close();

const sample = await openPyDesk({ folder: join(at, 'sample'), photos: [SAMPLE], tools: trialTools(join(at, 'sample/store/cuts')), ...python });
const cut = await sample.run('img = cg.open("sample-product-mug.jpg")\ncut = cg.cutout(img)\nmask = cut.mask\ncg.show(img, over=cut)\nprint([cut.shape == img.shape and mask.shape == img.shape[:2], mask.dtype.name, float(mask.min()), float(mask.max()), round(float(mask.mean()), 3), cut.box, cut.sure, cut.why])');
const again = await sample.run('other = cg.cutout(img)\nprint(bool((other == cut).all()))\nprint([(one.box, one.color, one.part_of, one.sure) for one in cg.find(img)])');
await sample.close();
if (!keep) rmSync(at, { recursive: true, force: true });

console.log(JSON.stringify({ firstStartMs, startMs: middle(startMs), emptyCellMs: middle(empty), twelveMegapixelsMs: large.why ?? (JSON.parse(large.printed.trim().split('\n').at(-1)!) as number[]), cut, again }));
