import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { PREPARE_CONCURRENCY_ENV } from './args';
import { batchInput, refuseHeldOutPath } from './batchJournal';
import * as editorSession from './editorSession';
import * as qualifyPool from './releaseQualifyWorkerPool';
import { runCatalogue } from './run';

vi.mock('node:os', async importOriginal => {
  const os = await importOriginal<typeof import('node:os')>();
  return { ...os, availableParallelism: vi.fn(os.availableParallelism), freemem: vi.fn(os.freemem) };
});

const GiB = 1024 ** 3;
const fixtures = resolve('scripts/catalogue/fixtures');
class StopAtSessionLog extends Error {}

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

/** Six synthetic photos with editor separation, so the run starts editor sessions and logs how many. */
async function fixture(root: string) {
  const options = {
    listings: join(root, 'listings.json'), assets: join(root, 'assets'), spec: join(root, 'spec.json'),
    out: join(root, 'out'), resume: false, dryRun: false, only: [] as string[], shard: null,
  };
  await mkdir(options.assets, { recursive: true });
  const spec = JSON.parse(await readFile(await batchInput(join(fixtures, 'shop-presentation.json')), 'utf8'));
  await writeFile(options.spec, JSON.stringify({ ...spec, mark: null, blockingQc: [],
    sizes: [{ name: 'shop', width: 64, height: 64 }], stages: { separation: 'editor', tone: 'match' } }));
  const names = Array.from({ length: 6 }, (_, i) => `session-log-${i}.png`);
  for (const name of names) {
    const data = new Uint8Array(32 * 32 * 4).fill(255);
    await writeFile(join(options.assets, name), encodeRgba8Png({ width: 32, height: 32, data }));
  }
  await writeFile(options.listings, JSON.stringify({ listings: names.map(path => ({ id: path, title: 'Product', images: [{ path }] })) }));
  return options;
}

/** Runs Prepare up to its `Editor sessions` line and returns that line; the fake sessions do no image work. */
async function sessionLine(available: number | undefined): Promise<{ line: string; availableReads: number }> {
  await mkdir('.tmp', { recursive: true });
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-session-log-'));
  const original = Object.getOwnPropertyDescriptor(process, 'availableMemory');
  try {
    const options = await fixture(root);
    vi.stubEnv(PREPARE_CONCURRENCY_ENV, '');
    vi.mocked(availableParallelism).mockReturnValue(32);
    vi.mocked(freemem).mockReturnValue(2 * GiB);
    const reader = vi.fn(() => available!);
    Object.defineProperty(process, 'availableMemory', { configurable: true, writable: true, value: available === undefined ? undefined : reader });
    vi.spyOn(qualifyPool, 'startQualifyWorker').mockImplementation(() => ({ ...qualifyPool.inProcessQualifier, warm: async () => {} }));
    vi.spyOn(editorSession, 'verifyHeadlessEditorAvailable').mockResolvedValue();
    vi.spyOn(editorSession, 'startSupervisedCatalogueEditorSession').mockImplementation(async () =>
      ({ startupMs: 0, close: async () => {} }) as unknown as editorSession.CatalogueEditorSession);
    let line = null as string | null;
    await expect(runCatalogue(options, entry => {
      if (!entry.startsWith('Editor sessions:')) return;
      line = entry;
      throw new StopAtSessionLog();
    })).rejects.toBeInstanceOf(StopAtSessionLog);
    expect(line).not.toBeNull();
    return { line: line!, availableReads: reader.mock.calls.length };
  } finally {
    if (original) Object.defineProperty(process, 'availableMemory', original);
    else delete (process as { availableMemory?: unknown }).availableMemory;
    await rm(root, { recursive: true, force: true });
  }
}

it('the Editor sessions line logs the available bytes the automatic count was sized from', async () => {
  // macOS: freemem reads 2 GiB while 26 GiB is reclaimable. The count uses 26 GiB (6 sessions' worth, capped at 4),
  // so the line must print 26 GiB, not the freemem figure that would explain a count of 1.
  const { line, availableReads } = await sessionLine(26 * GiB);
  expect(line).toMatch(new RegExp(`^Editor sessions: 4; requested auto; available CPUs 32; available bytes ${26 * GiB}; startup \\d+\\.\\d{3} s\\.$`));
  // One reading serves both the count and the log, so the two cannot drift apart.
  expect(availableReads).toBe(1);
}, 30_000);

it('without process.availableMemory the line and the count both fall back to freemem', async () => {
  const { line } = await sessionLine(undefined);
  expect(line).toMatch(new RegExp(`^Editor sessions: 1; requested auto; available CPUs 32; available bytes ${2 * GiB}; startup `));
}, 30_000);
