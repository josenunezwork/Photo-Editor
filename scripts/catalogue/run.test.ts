import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSource } from '../graphicsPack/decode';
import { BatchJournal, batchInput, refuseHeldOutPath } from './batchJournal';
import { PersistentPhotoWorker } from './batchSupervisor';
import * as editorSession from './editorSession';
import { hash, parseListings, type Listing } from './identity';
import * as framing from './presentationFrameProgram';
import * as qualifyPool from './releaseQualifyWorkerPool';
import type { ImageRow } from './report';
import { runCatalogue } from './run';
import { builtinStages, StageFailure } from './stages';
import { parseArgs, prepareConcurrency } from './args';
import { SRGB_PROFILE } from '@/lib/image/documentColorSettings';
import { checkMarketplaceImage, MARKETPLACE_PROFILES } from '@/lib/marketplace';
import { frameSubjectOnBackground } from '@/lib/selection/subjectBackgroundFill';
import { NO_HARDWARE_EVIDENCE } from './hardwareTone';

vi.mock('node:os', async importOriginal => {
  const os = await importOriginal<typeof import('node:os')>();
  return { ...os, availableParallelism: vi.fn(os.availableParallelism) };
});

// One real headless editor session (Vite loopback server + Chromium) for the whole file. The editor separation stage
// starts one per image when no session is passed in, and several cases here run it over four to ten images, so each
// start is a browser launch. Cases share the one session through a wrapper whose close() is a no-op; afterAll closes
// the real one. Its caches are keyed by the source sha, and every case that counts analysis or render calls does it on
// its own wrapper around this session, so what a case asserts does not depend on what an earlier case warmed.
const realStartEditorSession = editorSession.startCatalogueEditorSession;
let sharedEditorSession = null as Promise<editorSession.CatalogueEditorSession> | null;
beforeEach(() => {
  vi.spyOn(editorSession, 'startCatalogueEditorSession').mockImplementation(async () => {
    const pending = sharedEditorSession ??= realStartEditorSession();
    const session = await pending.catch(error => { if (sharedEditorSession === pending) sharedEditorSession = null; throw error; });
    return { ...session, close: async () => {} };
  });
});
afterAll(async () => {
  const pending = sharedEditorSession;
  sharedEditorSession = null;
  if (pending) await (await pending.catch(() => null))?.close();
});

const fixtures = resolve('scripts/catalogue/fixtures');
const fixturePath = (name: string) => batchInput(join(fixtures, name));

async function catalogueFixture(root: string, ids: string[], imagesPerListing = Infinity) {
  const options = {
    listings: join(root, 'listings.json'), assets: join(root, 'assets'), spec: join(root, 'spec.json'),
    out: join(root, 'out'), resume: false, dryRun: false, only: [], shard: null, concurrency: 1,
  };
  const listings = parseListings(JSON.parse(await readFile(await fixturePath('listings.json'), 'utf8')))
    .filter(listing => ids.includes(listing.id))
    .map(listing => ({ ...listing, images: listing.images.slice(0, imagesPerListing) }));
  await mkdir(join(options.assets, 'inputs'), { recursive: true });
  for (const { images } of listings) for (const image of images) {
    await copyFile(await fixturePath(image.path), join(options.assets, image.path));
  }
  await copyFile(await fixturePath('shop-mark.png'), join(root, 'shop-mark.png'));
  await copyFile(await fixturePath('shop-presentation.json'), options.spec);
  const writeListings = (current: Listing[]) => writeFile(options.listings, JSON.stringify({ listings: current }));
  await writeListings(listings);
  return { options, listings, writeListings };
}

const parallelFrame: editorSession.CatalogueEditorSession['renderCandidate'] = async input => {
  const source = await decodeSource(Buffer.from(input.bytes));
  const subject = new Uint8Array(source.width * source.height);
  for (let y = 80; y < 240; y++) subject.fill(255, y * source.width + 80, y * source.width + 200);
  const renderedSizes: editorSession.RenderedSizePayload[] = [];
  for (const size of input.sizes) {
    const { continuation, evidence } = await framing.runPresentationFrame({
      source, sourceSha256: input.cacheKey, subject, ...size,
      margin: input.margin, background: [255, 255, 255], shadow: 'remove', toneSync: 'preserve', mark: input.markBinding,
      render(raster, plan) {
        const evidence = frameSubjectOnBackground({
          ...raster, rgba: raster.data, subjectAlpha: subject, shadow: 'none',
          targetSize: plan, targetFill: 1 - 2 * input.margin,
        });
        return { raster: { width: evidence.width, height: evidence.height, data: evidence.rgba }, evidence };
      },
    });
    const profile = MARKETPLACE_PROFILES.shopify;
    const checked = checkMarketplaceImage({
      output: { width: size.width, height: size.height, data: evidence.rgba }, alpha: evidence.alpha,
      resampledSource: evidence.resampledSource, profiles: [profile],
    });
    renderedSizes.push({
      ...size, continuation, rgba: evidence.rgba, canvasAlpha: evidence.alpha, shadowFootprint: evidence.shadowFootprint,
      marketplaceOutput: {
        profileId: profile.id, path: size.name, format: 'png', presetHash: input.cacheKey,
        metrics: checked.metrics, verdict: checked.verdicts[0]!,
      },
    });
  }
  return {
    width: source.width, height: source.height, sizes: renderedSizes, colorProfile: SRGB_PROFILE,
    segmentationStatus: 'ok', segmentationReason: null, cutoutMethod: 'alpha-input', sourceBorderContact: 0,
    sourceCutoutCoverage: null, sourceCutoutNormBbox: null, sourceEnvelope: null,
    timingsMs: { decodeMs: 0, cutoutMs: 0, gpuRefineMs: 0, toneMs: 0, compositeMs: 0 },
  };
};

async function parallelFixture(root: string) {
  const fixture = await catalogueFixture(root, []);
  const spec = JSON.parse(await readFile(fixture.options.spec, 'utf8'));
  await writeFile(fixture.options.spec, JSON.stringify({ ...spec, mark: null, blockingQc: [],
    sizes: [{ name: 'shop', width: 64, height: 64 }], stages: { separation: 'editor', tone: 'match' } }));
  const names = Array.from({ length: 6 }, (_, i) => `parallel-${i}.png`);
  for (const [index, name] of names.entries()) {
    const data = new Uint8Array(320 * 320 * 4).fill(255);
    for (let y = 80; y < 240; y++) for (let x = 80; x < 200; x++) data.set([40 + index * 10, 70, 90, 255], (y * 320 + x) * 4);
    await writeFile(join(fixture.options.assets, name), encodeRgba8Png({ width: 320, height: 320, data }));
  }
  await fixture.writeListings(names.map(path => ({ id: path, title: 'Product', images: [{ path }] })));
  return fixture.options;
}

// Concurrent Prepare starts one child process per slot to qualify outputs. Spawning and warming those children
// dominates these tests under load; the pool's fallback is the in-process qualifier, which yields identical bytes,
// so only the test that asserts the off-thread path starts real children.
// `together` holds the first calls until that many sessions work at once. How far the photos overlap otherwise depends on
// the machine's I/O, so a peak of 4 cannot be expected without it; when fewer can ever overlap, the test times out.
function parallelSessions(reverse: boolean, failName?: string, inProcessQualify = true, together = 0) {
  if (inProcessQualify) {
    vi.spyOn(qualifyPool, 'startQualifyWorker').mockImplementation(() => ({ ...qualifyPool.inProcessQualifier, warm: async () => {} }));
  }
  const analysis = new Map<string, number>();
  const names = new Map<string, string>();
  const rendered: { name: string; session: number }[] = [];
  const closed: number[] = [], completed: string[] = [];
  let created = 0, active = 0, peak = 0;
  const settled: string[] = [];
  const waiting: { name: string; resolve: () => void }[] = [];
  let allTogether = () => {};
  const barrier = together > 0 ? new Promise<void>(resolve => { allTogether = resolve; }) : Promise.resolve();
  const rendezvous = async (name: string) => {
    if (!reverse || created !== 3) return;
    await new Promise<void>(resolve => {
      waiting.push({ name, resolve });
      if (waiting.length === 3) {
        const group = waiting.splice(0).sort((a, b) => b.name.localeCompare(a.name));
        queueMicrotask(() => { for (const entry of group) entry.resolve(); });
      }
    });
  };
  vi.spyOn(editorSession, 'verifyHeadlessEditorAvailable').mockResolvedValue();
  vi.spyOn(editorSession, 'startSupervisedCatalogueEditorSession').mockImplementation(async () => {
    const session = created++;
    let busy = false;
    const invoke = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
      expect(busy).toBe(false);
      busy = true; active++; peak = Math.max(peak, active);
      if (active === together) allTogether();
      try { await barrier; const result = await fn(); await rendezvous(name); settled.push(name); return result; }
      finally { busy = false; active--; }
    };
    return {
      startupMs: 0,
      analyzeSource: input => invoke(input.fileName, async () => {
        analysis.set(input.cacheKey, session);
        names.set(input.cacheKey, input.fileName);
        return { width: 320, height: 320, originalWidth: 320, originalHeight: 320,
          colorProfile: SRGB_PROFILE, segmentationStatus: 'ok', segmentationReason: null,
          cutoutMethod: 'alpha-input', sourceBorderContact: 0, sourceEnvelope: null,
          toneSample: { id: input.fileName, subjectLuminance: 0.3, neutralPoint: [1, 1, 1],
            neutralSource: 'identity', p99ChannelLinear: 0.8, sampledPixels: 100 },
          ...(input.hardwareTone ? { anchorEvidence: NO_HARDWARE_EVIDENCE } : {}),
          timingsMs: { decodeMs: 0, cutoutMs: 0 } };
      }),
      renderCandidate: input => invoke(names.get(input.cacheKey) ?? input.cacheKey, async () => {
        rendered.push({ name: input.cacheKey, session });
        if (failName && names.get(input.cacheKey) === failName) throw new Error('row-scoped synthetic render failure');
        const result = await parallelFrame(input);
        completed.push(input.fileName);
        return result;
      }),
      close: async () => { closed.push(session); },
    };
  });
  return { analysis, rendered, closed, completed, settled, stats: () => ({ created, peak }) };
}

it('prepare concurrency accepts integers 1 through 8 and rejects invalid values', () => {
  const args = ['--listings', 'l.json', '--assets', 'assets', '--spec', 's.json', '--out', 'out', '--local-only', '--on-error', 'report-and-continue'];
  for (const value of ['1', '3', '8']) expect(parseArgs([...args, '--concurrency', value])).toMatchObject({ concurrency: Number(value) });
  for (const value of ['0', '9', '1.5', '-1', 'NaN', 'Infinity', '3x']) expect(() => parseArgs([...args, '--concurrency', value])).toThrow();
  expect(() => parseArgs([...args, '--concurrency'])).toThrow();
  expect(() => parseArgs([...args, '--concurrency', '2', '--concurrency', '3'])).toThrow();
});

it('prepare concurrency defaults to the machine and direct API validation precedes writes', async () => {
  const machine = { parallelism: () => 18, availableBytes: () => 20 * 1024 ** 3, env: {} };
  expect(prepareConcurrency(undefined, machine)).toBe(4);
  expect(prepareConcurrency(8, machine)).toBe(8);
  for (const concurrency of [0, 9, 1.5, NaN, Infinity, -1]) {
    await expect(runCatalogue({ listings: 'missing', assets: 'missing', spec: 'missing', out: 'missing',
      resume: false, dryRun: false, only: [], shard: null, concurrency }, () => {})).rejects.toThrow('--concurrency');
  }
});

it('parallel prepare runs no-tone renders concurrently without creating analysis requests', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-parallel-no-tone-'));
  try {
    const options = await parallelFixture(root);
    const spec = JSON.parse(await readFile(options.spec, 'utf8'));
    await writeFile(options.spec, JSON.stringify({ ...spec, stages: { separation: 'editor', tone: 'none' } }));
    const sessions = parallelSessions(true);
    const result = (await runCatalogue({ ...options, concurrency: 3 }, () => {}))!;
    expect(sessions.stats()).toEqual({ created: 3, peak: 3 });
    expect(sessions.analysis.size).toBe(0);
    expect(result.rows.flatMap(row => row.outputs)).toHaveLength(6);
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 30_000);

it.each([{ only: [] }, { only: ['parallel-1.png'] }])('parallel prepare keeps CPU separation serial even with selection $only', async ({ only }) => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-parallel-cpu-'));
  try {
    const options = await parallelFixture(root);
    const spec = JSON.parse(await readFile(options.spec, 'utf8'));
    await writeFile(options.spec, JSON.stringify({ ...spec, stages: { separation: 'marketplace-cpu', tone: 'match' } }));
    const sessions = parallelSessions(false);
    let active = 0, peak = 0, rows = 0;
    vi.spyOn(builtinStages.separation.get('marketplace-cpu')!, 'run').mockImplementation(async () => {
      active++; rows++; peak = Math.max(peak, active);
      try { await new Promise<void>(resolve => setImmediate(resolve)); throw new StageFailure('marketplace', 'synthetic CPU refusal', null); }
      finally { active--; }
    });
    await runCatalogue({ ...options, concurrency: 3, only }, () => {});
    expect(sessions.stats()).toEqual({ created: 1, peak: 1 });
    expect({ rows, peak }).toEqual({ rows: only.length || 6, peak: 1 });
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 30_000);

it('parallel prepare balances a sparse no-tone selection across sessions', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-parallel-sparse-'));
  try {
    const options = await parallelFixture(root);
    const spec = JSON.parse(await readFile(options.spec, 'utf8'));
    await writeFile(options.spec, JSON.stringify({ ...spec, stages: { separation: 'editor', tone: 'none' } }));
    const sessions = parallelSessions(false);
    const result = (await runCatalogue({ ...options, concurrency: 2,
      only: ['parallel-0.png', 'parallel-2.png', 'parallel-4.png'] }, () => {}))!;
    expect(result.rows.flatMap(row => row.outputs)).toHaveLength(3);
    expect(new Set(sessions.rendered.map(row => row.session)).size).toBe(2);
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 30_000);

it('parallel prepare serial escape stops before admitting another row on publication failure', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-parallel-serial-stop-'));
  try {
    const options = await parallelFixture(root);
    const sessions = parallelSessions(false);
    vi.spyOn(BatchJournal.prototype, 'append').mockRejectedValue(new Error('publication failed'));
    await expect(runCatalogue(options, () => {})).rejects.toThrow('publication failed');
    expect(sessions.rendered).toHaveLength(1);
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 30_000);

it('parallel prepare drains an active worker after a fatal row error without publishing beyond the hole', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-parallel-fatal-'));
  let releaseOther = () => {};
  try {
    const options = await parallelFixture(root);
    const sessions = parallelSessions(false);
    const first = hash(await readFile(join(options.assets, 'parallel-0.png')));
    const second = hash(await readFile(join(options.assets, 'parallel-1.png')));
    let announceOther!: () => void;
    const otherStarted = new Promise<void>(resolve => { announceOther = resolve; });
    let announceFatal!: () => void;
    const fatalReached = new Promise<void>(resolve => { announceFatal = resolve; });
    const otherReleased = new Promise<void>(resolve => { releaseOther = resolve; });
    const tone = builtinStages.tone.get('match')!;
    const original = tone.run;
    const stage = vi.spyOn(tone, 'run').mockImplementation(async (source, context) => {
      if (context.sourceSha256 === first) {
        await otherStarted;
        announceFatal();
        throw Object.assign(new Error('synthetic disk full'), { code: 'ENOSPC' });
      }
      if (context.sourceSha256 === second) { announceOther(); await otherReleased; }
      return original(source, context);
    });
    let settled = false;
    const pending = runCatalogue({ ...options, concurrency: 3 }, () => {}).finally(() => { settled = true; });
    const rejected = expect(pending).rejects.toThrow('synthetic disk full');
    await fatalReached;
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(settled).toBe(false);
    expect(sessions.closed).toEqual([]);
    releaseOther();
    await rejected;
    expect(sessions.closed.sort()).toEqual([0, 1, 2]);
    const journal = await readFile(join(options.out, 'rows.ndjson'), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    });
    expect(journal).toBe('');
    stage.mockRestore();
    const resumed = (await runCatalogue({ ...options, concurrency: 3, resume: true }, () => {}))!;
    expect(resumed.rows.flatMap(row => row.outputs)).toHaveLength(6);
  } finally { releaseOther(); vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 30_000);

// Real worker processes that die, around the synthetic frame: 'parallel-1' loses its first worker, 'parallel-2' every one.
const LOSSY_WORKER = `
  import { existsSync, writeFileSync } from 'node:fs';
  process.on('message', ({ work }) => {
    const seen = import.meta.dirname + '/seen';
    if (work === 'parallel-2.png') process.exit(13);
    if (work === 'parallel-1.png' && !existsSync(seen)) { writeFileSync(seen, ''); process.exit(14); }
    process.send({ result: work });
  });
  process.on('disconnect', () => process.exit(0));
`;

it('finishes a batch around dying workers, then continues it on the same arguments with only the unfinished photos', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-lossy-'));
  try {
    const options = { ...await parallelFixture(root), concurrency: 2 };
    const script = resolve(root, 'worker.mjs');
    await writeFile(script, LOSSY_WORKER);
    parallelSessions(false);
    let rendered: string[] = [];
    vi.spyOn(editorSession, 'startSupervisedCatalogueEditorSession').mockImplementation(async losses => {
      const worker = new PersistentPhotoWorker<string, string>('editor', 30_000, script, losses);
      let photo = '';
      return {
        startupMs: 0, beginPhoto: name => { photo = name; }, workerRetries: () => worker.retryCount, close: () => worker.close(),
        analyzeSource: async input => ({ width: 320, height: 320, originalWidth: 320, originalHeight: 320,
          colorProfile: SRGB_PROFILE, segmentationStatus: 'ok', segmentationReason: null, cutoutMethod: 'alpha-input',
          sourceBorderContact: 0, sourceEnvelope: null, timingsMs: { decodeMs: 0, cutoutMs: 0 },
          toneSample: { id: input.fileName, subjectLuminance: 0.3, neutralPoint: [1, 1, 1], neutralSource: 'identity',
            p99ChannelLinear: 0.8, sampledPixels: 100 } }),
        renderCandidate: async input => {
          rendered.push(photo);
          await worker.request(photo, photo);
          return parallelFrame(input);
        },
      };
    });
    const ledger = async () => (await readFile(join(options.out, 'rows.ndjson'), 'utf8')).split('\n').filter(Boolean)
      .map(line => JSON.parse(line) as { result: ImageRow; retries?: number });
    const files = async () => (await readdir(join(options.out, 'candidates'), { recursive: true, withFileTypes: true }))
      .filter(entry => entry.isFile()).map(entry => entry.name).sort();
    const logs: string[] = [];
    const first = (await runCatalogue(options, line => logs.push(line)))!;
    const rows = await ledger();
    expect(rows.map(row => [row.result.sourceImage, row.result.status === 'error', row.retries ?? 0])).toEqual([
      ['parallel-0.png', false, 0], ['parallel-1.png', false, 1], ['parallel-2.png', true, 2],
      ['parallel-3.png', false, 0], ['parallel-4.png', false, 0], ['parallel-5.png', false, 0]]);
    expect(rows[2]!.result.exceptions.at(-1)?.reason).toContain('exited (13)');
    expect(await files()).toEqual(first.rows.flatMap(row => row.outputs.map(output => basename(output.path))).sort());
    expect(await files()).toHaveLength(5);
    expect(logs.at(-1)).toMatch(/Done: 4\n {2}Retried and done: 1\n {4}parallel-1\.png\n {2}Failed: 1\n {4}parallel-2\.png: .*exited \(13\)/u);

    // Power lost while parallel-5 was in flight: half a journal line, no row.json, a partial candidate. parallel-0 is then edited.
    const last = rows.at(-1)!.result;
    const journal = await readFile(join(options.out, 'rows.ndjson'), 'utf8');
    await writeFile(join(options.out, 'rows.ndjson'), journal.slice(0, -40));
    await rm(join(options.out, 'manifest.json'));
    await rm(join(options.out, last.evidenceDirectory, 'row.json'));
    await writeFile(join(options.out, last.outputs[0]!.path), 'partial');
    await copyFile(join(options.assets, 'parallel-3.png'), join(options.assets, 'parallel-0.png'));
    rendered = [];
    const second = (await runCatalogue(options, line => logs.push(line)))!;
    expect(rendered.sort()).toEqual(['parallel-0.png', 'parallel-2.png', 'parallel-5.png']);
    expect(second.rows[5]!.outputs.map(output => output.sha256)).toEqual(last.outputs.map(output => output.sha256));
    expect(logs.at(-1)).toContain('Already done, skipped: 3');

    const spec = await readFile(options.spec, 'utf8');
    await writeFile(options.spec, JSON.stringify({ ...JSON.parse(spec), background: '#eeeeee' }));
    await expect(runCatalogue(options, () => {})).rejects.toThrow('--out holds a run with different settings');
    await writeFile(options.spec, spec);
    rendered = [];
    await runCatalogue({ ...options, fresh: true }, () => {});
    expect(rendered).toHaveLength(6);
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 90_000);

it('runs a photo again when the CPU cutout process dies on it', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-cpu-loss-'));
  try {
    const options = await parallelFixture(root);
    const spec = JSON.parse(await readFile(options.spec, 'utf8'));
    await writeFile(options.spec, JSON.stringify({ ...spec, stages: { separation: 'marketplace-cpu', tone: 'none' } }));
    const listings = JSON.parse(await readFile(options.listings, 'utf8')) as { listings: Listing[] };
    await writeFile(options.listings, JSON.stringify({ listings: listings.listings.slice(0, 1) }));
    const run = vi.spyOn(builtinStages.separation.get('marketplace-cpu')!, 'run')
      .mockRejectedValueOnce(new StageFailure('marketplace', 'marketplace cutout child exited (code null, signal SIGKILL)', null));
    const [row] = (await runCatalogue(options, () => {}))!.rows;
    expect(run).toHaveBeenCalledTimes(2);
    expect(row).toMatchObject({ workerRetries: 1, outputs: [expect.anything()] });
    expect(row!.status).not.toBe('error');
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 60_000);
