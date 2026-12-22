import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import { classifyPatchFeasibility } from '@/lib/automation/generalImage/feasibilityClassifier';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { analyzePartSurface, buildScenePartBounds } from '@/lib/automation/generalImage/sceneModel';
import { createScenePartMaskHandle } from '@/lib/automation/generalImage/sceneModelBuilder';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { encodePngBytes, readImageRgba } from '../engine-eval/imageIo';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import type { SingleCallPayload } from '../engine-eval/imggenCoreFlowPilot';
import { outsideWrites } from '../engine-eval/removalMaskAtlas';
import { collectCatalogueBatch, removeCatalogueClassCascade, routeCatalogueRemoval } from './catalogueRemovalCascade';
import * as maskIO from './cohortMaskIO';
import * as engine from './cohortMaskEngine';
import * as spend from './generatedCleanPlateSpend';
import { cleanPlateDigest } from './generatedCleanPlateReview';
import * as plate from './generatedCleanPlate';
import * as batchService from '../generalImageWorker/geminiBatchImageService';
import { skipWithoutPillow } from './pillow.testFixture';
import * as throughInk from './throughInkPrint';

const execute = promisify(execFile);
const pixel: Raster = { width: 1, height: 1, data: Uint8Array.of(10, 20, 30, 255) };
const feasible = classifyPatchFeasibility({ sourceLongest: 800 });
const impossible = classifyPatchFeasibility({ sourceLongest: 320, enlargement: 3 });
const noTransport = async (): Promise<never> => { throw new Error('Offline catalogue test has no model transport.'); };
const testRunner = { available: async () => true, experiment: noTransport, cancel: noTransport };

it.each([
  ['Class H', impossible, true, true, true, []],
  ['sibling pass', feasible, true, true, true, ['sibling']],
  ['local pass', feasible, false, true, true, ['sibling', 'cohort']],
  ['local-only hold', feasible, false, false, null, ['sibling', 'cohort']],
  ['paid pass', feasible, false, false, true, ['sibling', 'cohort', 'clean-plate']],
  ['paid rubric hold', feasible, false, false, false, ['sibling', 'cohort', 'clean-plate']],
] as const)('%s executes only the allowed stages in order', async (_name, feasibility, sibling, local, paid, expected) => {
  const stepped: string[] = [];
  const stage = (name: string, accept: boolean | null) => async () => {
    stepped.push(name);
    return { draft: pixel, accepted: accept === true };
  };
  const result = await routeCatalogueRemoval(feasibility, {
    sibling: stage('sibling', sibling), local: stage('cohort', local),
    paid: paid === null ? undefined : stage('clean-plate', paid),
  });
  const selected = impossible === feasibility ? null : sibling ? 'sibling' : local ? 'cohort' : paid ? 'clean-plate' : null;
  expect(stepped).toEqual(expected);
  expect(Object.keys(result.decision.attempts)).toEqual(expected);
  expect(result.decision).toMatchObject({ selected, status: selected ? 'completed'
    : feasibility === impossible ? 'needs-clean-source' : 'review' });
  if (selected) expect(result.draft).toBe(pixel);
  if (feasibility === impossible) expect(result.draft).toBeUndefined();
});

it('leaves the clean-plate stage untouched on an invalid local result', async () => {
  const paid = vi.fn(async () => ({ draft: pixel, accepted: true }));
  await expect(routeCatalogueRemoval(feasible, {
    sibling: async () => ({}), local: async () => { throw new Error('Locked pixels changed.'); }, paid,
  })).rejects.toThrow('Locked pixels changed.');
  expect(paid).not.toHaveBeenCalled();
});

const mainFlags = ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/consistencyCli.ts',
  '--input', 'development-input', '--out', 'new-output', '--remove-shared-overlay', '--text-census', 'census.json',
  '--text-artwork', 'example-text', '--cohort-mask-engine', 'local-test'];

it.concurrent.each([
  [['--paid'], 'require --class-cascade'],
  [['--paid', '--spend-cap', '0.05'], 'require --class-cascade'],
  [['--no-paid'], 'require --class-cascade'],
  [['--class-cascade', '--no-paid', '--spend-cap', '0.05'], 'cannot be combined'],
  [['--paid-batch'], 'requires --class-cascade'],
  [['--class-cascade', '--paid-batch', '--no-paid'], 'cannot be combined'],
  [['--class-cascade', '--paid', '--spend-cap', '3.001'], 'spend cap must be within'],
  [['--class-cascade', '--spend-cap', '3.001'], 'spend cap must be within'],
])('keeps paid admission capped and tied to the cascade for %j', async (flags, error) => {
  await expect(execute(process.execPath, [...mainFlags, ...flags], { timeout: 20_000 })).rejects.toThrow(error);
});

it('reaches the native catalogue runner with registered cases and preserves all unpublished originals', async context => {
  skipWithoutPillow(context);
  await mkdir('.tmp', { recursive: true });
  const base = await mkdtemp(join(process.cwd(), '.tmp', 'class-cascade-test-'));
  const input = join(base, 'input'), out = join(base, 'out'), census = join(base, 'census.json');
  const worker: GeneralImageWorkerPort = {
    runLayerSource: async request => ({ kind: 'refused', sourceKind: request.kind, reason: 'No sandbox response for this plant.' }),
    status: noTransport, propose: noTransport, experiment: noTransport, imageEdit: noTransport, cancel: noTransport,
  };
  const assertHealthy = vi.fn();
  const close = vi.fn(async () => {});
  const resolveWorker = vi.spyOn(maskIO, 'resolveLocalRemovalWorker').mockResolvedValue('local-test');
  const start = vi.spyOn(maskIO, 'startCatalogueWorker').mockReturnValue({ worker, assertHealthy, close,
    runner: testRunner, maxPackedCharacters: () => 0 });
  const run = vi.spyOn(engine, 'runCatalogueRemoval');
  const ledger = vi.spyOn(spend, 'openCleanPlateLedger');
  try {
    await execute(resolveIsolatedPython(), ['-B', 'scripts/catalogue/cohortTextTests.py', '--prepare', base], { timeout: 10_000 });
    // Only the named census inputs are eligible, even when the input directory holds other material.
    await writeFile(join(input, 'unlisted.png'), 'not a census image');
    const result = await removeCatalogueClassCascade(input, out, census, 'example-text', 'local-test');
    const report = JSON.parse(await readFile(join(out, 'cohort-removal.json'), 'utf8'));
    const route = JSON.parse(await readFile(join(out, 'cascade-routing.json'), 'utf8'));
    const triage = JSON.parse(await readFile(join(out, 'triage.json'), 'utf8'));
    expect(result.feasibilityCounts).toMatchObject({ reached: 6, classH: 0 });
    expect(Object.keys(route.cases)).toHaveLength(6);
    expect(run).toHaveBeenCalledTimes(6);
    expect(assertHealthy).toHaveBeenCalledTimes(6);
    expect(close).toHaveBeenCalledOnce();
    expect(resolveWorker).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledOnce();
    expect(ledger).not.toHaveBeenCalled();
    expect(report).toMatchObject({ providerRequests: 0, localOnly: true, spend: { settledMicros: 0 } });
    expect(triage).toMatchObject({ providerRequests: 0, providerSpend: 0 });
    expect(report.rows).toHaveLength(7);
    for (const args of run.mock.calls) {
      expect(args[6]).toMatchObject({ railExtrusion: true, ghostSuppression: true, toneHarmonisation: true });
      expect(args[6]?.shopReadyReview).toBe(args[4]);
    }
    for (const row of report.rows) {
      if (!row.approvedForRelease) {
        expect(await readFile(join(out, row.output))).toEqual(await readFile(join(input, row.path)));
        continue;
      }
      const dir = join(out, 'cases', row.case.id);
      const source = await readImageRgba(join(dir, 'source.png'));
      const packed = await readImageRgba(join(dir, 'cohort-mask.png'));
      const permission = Uint8Array.from({ length: source.width * source.height }, (_, i) =>
        packed.data[4 * i + 3] === 255 && (packed.data[4 * i] || packed.data[4 * i + 1]) ? 255 : 0);
      expect(outsideWrites(source, await readImageRgba(join(out, row.output)), permission)).toBe(0);
    }
    console.info(`Catalogue cascade classified=${result.feasibilityCounts.reached} Class H=${result.feasibilityCounts.classH} local=${run.mock.calls.length} paid=${result.providerRequests} totals=${JSON.stringify(report.totals)}`);
  } finally {
    vi.restoreAllMocks();
    await rm(base, { recursive: true, force: true });
  }
}, 75_000);

/** `opaqueSource` drops the one translucent source pixel, so the photo can take the Nano Banana 3 hard-mask crop. */
async function routesFixture(opaqueSource = false, nativeRoiAudit = false) {
  await mkdir('.tmp', { recursive: true });
  const base = await mkdtemp(join(process.cwd(), '.tmp', 'class-cascade-routes-'));
  const input = join(base, 'input'), out = join(base, 'out'), census = join(base, 'census.json');
  const realHelper = maskIO.cohortMaskPython;
  const realGround = engine.groundCatalogueRemoval;
  const realRemoval = engine.runCatalogueRemoval;
  const realLedger = spend.openCleanPlateLedger;
  const ids = ['v2-catalogue-mask-0000', 'v2-catalogue-mask-0001', 'v2-catalogue-mask-0002'];
  const [opaque, sibling, localFailure] = ids;
  const inkRgb = [224, 36, 23] as const;
  // Floors: the hard-mask crop is a 512 px window that must be at most half the photo (generatedCleanPlate
  // prepareHardMaskPlate); the native-group case replays on a 1024 px working grid (rehearsalWorkingRaster), so the long
  // edge must pass 1024 for the preview and native grids to differ (gridsFinished 2). Only the case that pins the
  // 'roi-native' audit asks for more than shopReadyRubric's 2,000,000 working pixels, so it alone keeps the large scene.
  const [width, height] = nativeRoiAudit ? [1600, 1280] : [1100, 640];
  const seedBox = [44, 24, 124, 96] as const;
  const cohorts = { opaque: { inkRgb, opacity: 1 }, translucent: { inkRgb, opacity: 0.64 } };
  const worker: GeneralImageWorkerPort = {
    runLayerSource: async request => ({ kind: 'refused', sourceKind: request.kind, reason: 'Saved worker refusal.' }),
    status: noTransport, propose: noTransport, experiment: noTransport, imageEdit: noTransport, cancel: noTransport,
  };
  let siblingDigest = '', sourceDigest = '', maskDigest = '';
  const rgba = () => ({ width, height, data: new Uint8Array(width * height * 4) });
  const draft = rgba(), packed = rgba();
  const makeRow = async (id: string, cohort: keyof typeof cohorts) => {
    const source = rgba();
    const inkEvidence = rgba();
    const opacity = cohorts[cohort].opacity;
    const pigment = inkRgb.map(value => Math.round(value * opacity + 153 * (1 - opacity)));
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      const permitted = x >= 48 && x < 121 && y >= 30 && y < 91;
      const printed = x >= 55 && x < 113 && y >= 38 && y < 83;
      const knownOpaquePlate = cohort === 'opaque' && x >= 74 && x < 88 && y >= 54 && y < 65;
      const protectedPixel = (x === 63 && y === 47) || knownOpaquePlate;
      const translucentPixel = !opaqueSource && x === 64 && y === 47;
      const touchingColour = x >= 121 && x < 126 && y >= 38 && y < 50;
      const alpha = translucentPixel ? 113 : 255;
      const original = [...(printed || touchingColour ? pigment : [153, 153, 153]), alpha];
      source.data.set(original, offset);
      packed.data.set([printed && !knownOpaquePlate ? 255 : 0, permitted && !printed ? 255 : 0,
        printed ? 255 : 0, protectedPixel ? 0 : 255], offset);
      inkEvidence.data.set([printed && !translucentPixel ? 255 : 0, 0, 0, 255], offset);
      draft.data.set(permitted && !protectedPixel && !translucentPixel ? [153, 153, 153, 255] : original, offset);
    }
    const path = id + '.png';
    const directory = join(out, 'cases', id);
    const bytes = encodePngBytes(source), mask = encodePngBytes(packed), classification = encodePngBytes(inkEvidence);
    await mkdir(directory);
    await Promise.all([writeFile(join(input, path), bytes), writeFile(join(directory, 'source.png'), bytes),
      writeFile(join(directory, 'cohort-mask.png'), mask), writeFile(join(directory, 'cohort-ink-evidence.png'), classification)]);
    const group = id === localFailure ? 'native' : 'cohort-text';
    return { path, sha: cleanPlateDigest(bytes), labelled: true, cohort, case: { id, seedBox, group,
      grounding: 'mark-stroke', erodedSam: false }, sourcePngSha256: cleanPlateDigest(bytes), maskSha256: cleanPlateDigest(mask),
      inkEvidenceSha256: cleanPlateDigest(classification) };
  };
  const helper = vi.spyOn(maskIO, 'cohortMaskPython').mockImplementation(async args => {
    if (args[0] === 'prepare') {
      await mkdir(join(out, 'cases'), { recursive: true });
      await mkdir(join(out, 'images'));
      const rows = [await makeRow(opaque!, 'opaque'), await makeRow(sibling!, 'translucent'), await makeRow(localFailure!, 'translucent')];
      sourceDigest = rows[1]!.sha;
      maskDigest = rows[1]!.maskSha256;
      const donor = encodePngBytes(draft);
      siblingDigest = cleanPlateDigest(donor);
      await writeFile(join(input, 'sibling.png'), donor);
      await writeFile(join(out, 'mask-plan.json'), JSON.stringify({
        rows: [...rows, { path: 'sibling.png', sha: siblingDigest, labelled: false }], cohorts,
      }));
      return '';
    }
    if (args[0] === 'siblings') {
      expect(JSON.parse(await readFile(join(out, 'cascade-eligible.json'), 'utf8'))).toEqual([sibling, localFailure]);
      const dir = join(out, 'siblings');
      await mkdir(dir);
      await writeFile(join(dir, sibling + '.png'), encodePngBytes(draft));
      await writeFile(join(dir, 'sibling-fill.json'), JSON.stringify({ rows: [{
        id: sibling, candidateSha256: siblingDigest, sourceSha256: sourceDigest, maskSha256: maskDigest,
        nativeRingP90: 1, noiseFloor: 1,
      }] }));
      return '';
    }
    return realHelper(args);
  });
  vi.spyOn(engine, 'groundCatalogueRemoval').mockImplementation(async (...args) => {
    const ground = await realGround(...args);
    if (args[0].id !== opaque) return ground;
    const box = { x: 74, y: 54, width: 14, height: 11 };
    const alpha = new Uint8Array(width * height);
    for (let y = box.y; y < box.y + box.height; y++) alpha.fill(255, y * width + box.x, y * width + box.x + box.width);
    ground.scene.registerPart({ name: 'serial', kind: 'label', label: 'Serial plate', tier: 1,
      confidence: 0.95, scoreKind: 'predicted-iou', coverage: box.width * box.height / alpha.length,
      bounds: buildScenePartBounds(box, ground.working, ground.native), provenance: 'tier1-sam',
      surface: analyzePartSurface(ground.working, alpha, box),
      mask: createScenePartMaskHandle({ workingAlpha: alpha, working: ground.working, native: ground.native }) });
    return ground;
  });
  const run = vi.spyOn(engine, 'runCatalogueRemoval').mockImplementation(async (...args) => {
    const result = await realRemoval(...args);
    return { ...result, stats: { ...result.stats, hardChecks: false } };
  });
  const close = vi.fn(async () => {});
  vi.spyOn(maskIO, 'resolveLocalRemovalWorker').mockResolvedValue('local-test');
  vi.spyOn(maskIO, 'startCatalogueWorker').mockReturnValue({ worker, close, assertHealthy() {},
    runner: testRunner, maxPackedCharacters: () => 0 });
  const send = vi.fn(async (payload: SingleCallPayload) => ({ ok: true as const, mimeType: 'image/png' as const,
    imageBase64: payload.sourcePngBase64, chargedMicros: 20_000, costStatus: 'actual' as const }));
  const reserve = vi.fn<Awaited<ReturnType<typeof realLedger>>['generate']>();
  vi.spyOn(spend, 'openCleanPlateLedger').mockImplementation(async (...args) => {
    const ledger = await realLedger(...args);
    reserve.mockImplementation((id, quote, payload) => ledger.generate(id, quote, payload, send));
    return { ...ledger, generate: reserve };
  });
  const finish = vi.spyOn(plate, 'finishCleanPlate');
  return { base, input, out, census, helper, run, close, send, reserve, finish, draft, width, height, sibling, localFailure };
}

it('holds an opaque plate, publishes a native sibling and sends only the remaining full-size failure to the stubbed carrier', async context => {
  skipWithoutPillow(context);
  const { base, input, out, census, helper, run, close, send, reserve, finish, draft, width, height, sibling, localFailure } = await routesFixture(false, true);
  try {
    await mkdir(input);
    await writeFile(census, '[]');
    const summary = await removeCatalogueClassCascade(input, out, census, 'example-text', 'local-test', '0.50');
    const report = JSON.parse(await readFile(join(out, 'cohort-removal.json'), 'utf8'));
    const triage = JSON.parse(await readFile(join(out, 'triage.json'), 'utf8'));
    expect(summary, JSON.stringify(report.rows[2].routing.reason)).toMatchObject({ feasibilityCounts: { reached: 3, classH: 1, classE: 2 },
      needsCleanSource: 1, providerRequests: 1, spend: { settledMicros: 20_000, openReservedMicros: 0 } });
    expect(report.rows[0]).toMatchObject({ approvedForRelease: false, routing: { status: 'needs-clean-source',
      reason: 'occluded-text-plate', attempts: {} } });
    expect(report.rows[1]).toMatchObject({ approvedForRelease: true, selected: 'sibling', routing: { attempts: { sibling: {
      accepted: true, evidence: { native: { outsideWrites: 0, alphaChanges: 0 }, preview: { outsideWrites: 0, alphaChanges: 0 } },
    } } } });
    expect(await readFile(join(out, report.rows[1].output))).toEqual(Buffer.from(encodePngBytes(draft)));
    expect(triage).toMatchObject({ counts: { 'needs-clean-source': 1 }, providerRequests: 1, providerSpend: 0.02 });
    expect(await readFile(join(out, report.rows[0].output))).toEqual(await readFile(join(input, report.rows[0].path)));
    expect(helper.mock.calls.map(([args]) => args[0])).toEqual(['prepare', 'siblings', 'publish']);
    expect(run.mock.calls.map(([row]) => row.id)).toEqual([localFailure]);
    expect(reserve.mock.calls.map(([id]) => id)).toEqual([localFailure]);
    expect(send).toHaveBeenCalledOnce();
    // This photo has a translucent pixel beside the mark, so no opaque hard-mask crop exists: the earlier envelope is sent.
    expect(send.mock.calls[0]![0]).toMatchObject({ model: 'gemini-nano-banana-2.1', imageSize: '1K' });
    expect(send.mock.calls[0]![0].hardMask).toBeUndefined();
    expect(report.rows[2].routing.attempts['clean-plate'].plate).toMatchObject({ route: 'envelope', model: 'gemini-nano-banana-2.1',
      envelopeReason: 'no-hard-mask-window' });
    expect(close).toHaveBeenCalledOnce();
    expect(finish).toHaveBeenCalledOnce();
    const checked = await finish.mock.results[0]!.value;
    expect(checked.metrics.gridsFinished).toBe(2);
    expect(checked.metrics.shopReady.native).toMatchObject({ auditMode: 'roi-native', reached: 1,
      final: { outsideWrites: 0, alphaChanges: 0 } });
    expect(checked.metrics.shopReady.preview).toMatchObject({ reached: 1, final: { outsideWrites: 0, alphaChanges: 0 } });

    const unsafe = { ...draft, data: draft.data.slice() };
    unsafe.data[(47 * width + 63) * 4] = 1;
    const unsafeBytes = encodePngBytes(unsafe);
    await writeFile(join(out, 'cases', sibling!, 'accepted.png'), unsafeBytes);
    const checkPublication = `
import sys
from pathlib import Path
sys.path.insert(0, 'scripts/catalogue')
from cohortMaskBatch import cascade_candidate, load
out, candidate_hash = Path(sys.argv[1]), sys.argv[2]
row = load(out / 'mask-plan.json')['rows'][1]
decision = load(out / 'cascade-routing.json')['cases'][row['case']['id']]
cascade_candidate(out, row, dict(decision, candidateSha256=candidate_hash))
`;
    await expect(execute(resolveIsolatedPython(), ['-I', '-B', '-c', checkPublication, out, cleanPlateDigest(unsafeBytes)]))
      .rejects.toThrow('Cascade candidate changed locked native pixels');
    console.info(`Cascade reach: 1 Class H hold, 1 sibling publication, 1 local failure, 1 mocked plate audited at ${width * height} pixels, 1 protected-pixel publication rejection`);
  } finally {
    vi.restoreAllMocks();
    await rm(base, { recursive: true, force: true });
  }
}, 75_000);

const batchUsage = { promptTokenCount: 1165, candidatesTokenCount: 1372, totalTokenCount: 2537,
  promptTokensDetails: [{ modality: 'IMAGE', tokenCount: 1120 }, { modality: 'TEXT', tokenCount: 45 }],
  candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1120 }] };
const emptyUsage = { promptTokenCount: 1165, candidatesTokenCount: 0, totalTokenCount: 1165 };
const batchRunner = (state: 'succeeded' | 'failed' | 'empty-first') => ({ run: vi.fn(async (spec: batchService.BatchJobSpec): Promise<batchService.BatchJobOutcome> => {
  if (state === 'failed') return { state, jobName: 'batches/test', latencyMs: 4 };
  if (state === 'empty-first' && spec.jsonlPath.endsWith('batch-requests.jsonl')) {
    const rows = (await readFile(spec.jsonlPath, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line));
    return { state: 'succeeded', jobName: 'batches/empty', latencyMs: 2, results: rows.map(row => ({ key: row.key, response: {
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'no image' }] } }], usageMetadata: emptyUsage } })) };
  }
  const rows = (await readFile(spec.jsonlPath, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line));
  return { state: 'succeeded', jobName: 'batches/test', latencyMs: 4, results: rows.map(row => {
    const source = row.request.contents[0].parts.find((part: { inlineData?: unknown }) => part.inlineData).inlineData;
    return { key: row.key, response: { candidates: [{ finishReason: 'STOP', content: { parts: [{ inlineData: source }] } }], usageMetadata: batchUsage } };
  }) };
}) });

async function batchRun(runner: ReturnType<typeof batchRunner>, cap: string, paidBatch = true, opaqueSource = false) {
  const fixture = await routesFixture(opaqueSource);
  const { base, input, out, census, send, reserve, finish } = fixture;
  const ensure = vi.spyOn(batchService, 'createAiKeysBatchRunner');
  try {
    await mkdir(input);
    await writeFile(census, '[]');
    const summary = await removeCatalogueClassCascade(input, out, census, 'example-text', 'local-test', cap,
      paidBatch ? { paidBatch: true, batchRunner: runner } : {});
    const report = JSON.parse(await readFile(join(out, 'cohort-removal.json'), 'utf8'));
    const route = JSON.parse(await readFile(join(out, 'cascade-routing.json'), 'utf8'));
    const calls = { send: send.mock.calls.length, reserve: reserve.mock.calls.length, runner: runner?.run.mock.calls.length ?? 0,
      defaultRunner: ensure.mock.calls.length, finish: finish.mock.calls.length };
    return { summary, report, route, calls, out, sent: send.mock.calls.map(([payload]) => payload), requests: await readFile(join(out, 'batch-requests.jsonl'), 'utf8').catch(() => '') };
  } finally {
    vi.restoreAllMocks();
    await rm(base, { recursive: true, force: true });
  }
}

it('refuses every stage\'s draft that changed the product print seen through the ink, and publishes nothing', async context => {
  skipWithoutPillow(context);
  const { base, input, out, census, run, send, sibling, localFailure } = await routesFixture();
  // Any non-null read stands for print found under the ink; every check says it changed. Reverting a stage's guard
  // lets that stage's draft through unchanged, which this test sees.
  const read = vi.spyOn(throughInk, 'readThroughInkPrint').mockImplementation(() => ({ printPixels: 64 }) as throughInk.ThroughInkPrint);
  const check = vi.spyOn(throughInk, 'checkThroughInkPrint').mockReturnValue({ printPixels: 64, keptPixels: 0, keptShare: 0,
    besidePrintPixels: 0, keptBesideShare: 1, unreadable: false, largestLoss: 64, addedEdgePixels: 0, addedInkUnder: 0,
    addedInkBeside: 0, kept: false });
  run.mockImplementation(async () => ({ result: { width: 1, height: 1, data: new Uint8Array(4) },
    stats: { hardChecks: true, shopReady: { native: { final: { shopReady: true, gates: { scopeAndAlpha: true } } },
      preview: { final: { shopReady: true, gates: { scopeAndAlpha: true } } } } } }) as never);
  try {
    await mkdir(input);
    await writeFile(census, '[]');
    await removeCatalogueClassCascade(input, out, census, 'example-text', 'local-test', '0.50');
    const report = JSON.parse(await readFile(join(out, 'cohort-removal.json'), 'utf8'));
    const route = JSON.parse(await readFile(join(out, 'cascade-routing.json'), 'utf8'));
    // The refused sibling falls through to the local and paid stages, so both photos send one plate.
    expect(send).toHaveBeenCalledTimes(2);
    const refused = { accepted: false, reason: 'product-print-changed' };
    expect(route.cases[sibling!].attempts).toMatchObject({ sibling: refused, cohort: refused, 'clean-plate': refused });
    expect(route.cases[localFailure!].attempts).toMatchObject({ cohort: refused, 'clean-plate': refused });
    expect(route.cases[localFailure!]).toMatchObject({ status: 'review', reason: 'product-print-changed' });
    expect(check).toHaveBeenCalledTimes(5);
    for (const row of report.rows) {
      expect(row.approvedForRelease).toBe(false);
      expect(await readFile(join(out, row.output))).toEqual(await readFile(join(input, row.path)));
    }
    // Only the ink (packed 255) is read through, never the shadow band (packed 128) beside it.
    for (const [, footprint] of read.mock.calls) {
      expect(footprint.every(value => value === 0 || value === 1)).toBe(true);
      expect(footprint.reduce((sum, value) => sum + value, 0)).toBe(58 * 45);
    }
  } finally {
    vi.restoreAllMocks();
    await rm(base, { recursive: true, force: true });
  }
}, 75_000);

it('batches the paid clean plate: one job, half-rate settlement from usage, result composed by the unchanged path, no synchronous call', async context => {
  skipWithoutPillow(context);
  const runner = batchRunner('succeeded');
  const { summary, report, route, calls, requests } = await batchRun(runner, '0.50');
  expect(calls).toEqual({ send: 0, reserve: 0, runner: 1, defaultRunner: 0, finish: 1 });
  expect(summary).toMatchObject({ providerRequests: 1, spend: { settledMicros: 42_908, openReservedMicros: 0 } });
  // The stub returns the unedited carrier, so the audit rightly holds it; what matters is that the unchanged path ran on it.
  expect(report.rows[2].routing).toMatchObject({ status: 'review', reason: 'shop-ready-review', attempts: { 'clean-plate': {
    accepted: false, evidence: { spend: { micros: 42_908, status: 'estimated-batch-rate-unconfirmed', batchRateMicros: 21_454, jobName: 'batches/test' },
      finish: { gridsFinished: 2 } } } } });
  expect(route.cases['v2-catalogue-mask-0002'].candidateSha256).toMatch(/^[0-9a-f]{64}$/u);
  expect(route.paidBatch).toMatchObject({ state: 'succeeded', jobName: 'batches/test' });
  expect(requests.split('\n').filter(Boolean)).toHaveLength(1);
  // The translucent pixel keeps this photo on the envelope; the reason survives the replan that composes the reply.
  expect(requests.includes('imageMetadata')).toBe(false);
  expect(report.rows[2].routing.attempts['clean-plate'].plate).toMatchObject({ route: 'envelope', envelopeReason: 'no-hard-mask-window' });
}, 75_000);

it('sends an opaque photo as the Nano Banana 3 hard mask, synchronously and in a batch, and composes the native reply', async context => {
  skipWithoutPillow(context);
  const sync = await batchRun(batchRunner('succeeded'), '0.50', false, true);
  expect(sync.calls).toMatchObject({ send: 1, runner: 0, finish: 1 });
  expect(sync.sent[0]).toMatchObject({ model: 'gemini-nano-banana-3', hardMask: true, imageSize: '1K' });
  expect(Math.min(sync.sent[0]!.carrierWidth, sync.sent[0]!.carrierHeight)).toBeGreaterThanOrEqual(512);
  const plate = sync.report.rows[2].routing.attempts['clean-plate'].plate;
  expect(plate).toMatchObject({ route: 'hard-mask', model: 'gemini-nano-banana-3', sent: { width: sync.sent[0]!.carrierWidth, height: sync.sent[0]!.carrierHeight } });
  expect(sync.report.rows[2].routing.attempts['clean-plate'].evidence.finish).toMatchObject({ gridsFinished: 2 });

  const inner = batchRunner('succeeded');
  const models: string[] = [];
  const runner = { run: vi.fn(async (spec: batchService.BatchJobSpec) => { models.push(spec.model); return inner.run(spec); }) };
  const batch = await batchRun(runner, '0.50', true, true);
  expect(batch.calls).toEqual({ send: 0, reserve: 0, runner: 1, defaultRunner: 0, finish: 1 });
  expect(models).toEqual(['gemini-nano-banana-3']);
  // The batch carries the tagged base and mask and no output cap; the reply is composed on the same native crop.
  expect(batch.requests.includes('"imageMetadata":{"referenceType":"BASE_IMAGE"}')).toBe(true);
  expect(batch.requests.includes('"imageMetadata":{"referenceType":"MASK"}')).toBe(true);
  expect(batch.requests.includes('maxOutputTokens')).toBe(false);
  expect(batch.report.rows[2].routing.attempts['clean-plate']).toMatchObject({ plate: { route: 'hard-mask', sent: plate.sent },
    evidence: { spend: { jobName: 'batches/test' }, finish: { gridsFinished: 2 } } });
}, 120_000);

it.for([false, true])('collects a pending batch on the route it was sent with: an envelope batch is composed as an envelope after the default moved (saved request deleted: %s)', { timeout: 75_000 }, async (requestsDeleted, context) => {
  skipWithoutPillow(context);
  // An opaque photo: today's planner would choose the hard mask, so only the saved request says it was an envelope.
  const { base, input, out, census } = await routesFixture(true);
  try {
    await mkdir(input);
    await writeFile(census, '[]');
    const models: string[] = [];
    const pending = { run: vi.fn(async (spec: batchService.BatchJobSpec, hooks?: batchService.BatchJobHooks): Promise<batchService.BatchJobOutcome> => {
      models.push(spec.model);
      await hooks?.onJob('batches/pending');
      return { state: 'timeout', jobName: 'batches/pending', latencyMs: 1 };
    }) };
    const summary = await removeCatalogueClassCascade(input, out, census, 'example-text', 'local-test', '0.50',
      { paidBatch: true, batchRunner: pending, cleanPlateRoute: 'envelope' });
    expect(summary).toMatchObject({ pendingBatchJob: 'batches/pending' });
    const requests = await readFile(join(out, 'batch-requests.jsonl'), 'utf8');
    expect(requests.includes('imageMetadata')).toBe(false);
    expect(requests.includes('"maxOutputTokens":3072')).toBe(true);
    expect(models).toEqual(['gemini-nano-banana-2.1']);
    // Collected with no route option: the saved request, not today's default, decides how the reply is registered.
    // With that file gone, the reservation in the ledger does: the paid reply is still composed, never dropped.
    if (requestsDeleted) await rm(join(out, 'batch-requests.jsonl'));
    const finished = { run: vi.fn(async (spec: batchService.BatchJobSpec): Promise<batchService.BatchJobOutcome> => ({
      state: 'succeeded', jobName: spec.existingJobName, latencyMs: 2, results: requests.split('\n').filter(Boolean).map(line => {
        const row = JSON.parse(line);
        const source = row.request.contents[0].parts.find((part: { inlineData?: unknown }) => part.inlineData).inlineData;
        return { key: row.key, response: { candidates: [{ finishReason: 'STOP', content: { parts: [{ inlineData: source }] } }], usageMetadata: batchUsage } };
      }) })) };
    const collected = await collectCatalogueBatch(input, out, 'all-pending', { batchRunner: finished });
    expect(collected).toMatchObject({ collected: 1, stillPending: 0, spend: { settledMicros: 42_908, openReservedMicros: 0 } });
    const route = JSON.parse(await readFile(join(out, 'cascade-routing.json'), 'utf8'));
    expect(route.cases['v2-catalogue-mask-0002'].attempts['clean-plate']).toMatchObject({
      plate: { route: 'envelope', model: 'gemini-nano-banana-2.1', envelopeReason: 'forced' }, evidence: { finish: { gridsFinished: 2 } } });
  } finally {
    vi.restoreAllMocks();
    await rm(base, { recursive: true, force: true });
  }
});

it('keeps the on-device result and pays nothing when the batch job fails, never calling the provider synchronously', async context => {
  skipWithoutPillow(context);
  const runner = batchRunner('failed');
  const { summary, report, calls } = await batchRun(runner, '0.50');
  expect(calls).toEqual({ send: 0, reserve: 0, runner: 1, defaultRunner: 0, finish: 0 });
  // A failed job holds the reservation (it may still have billed) and stops further paid work.
  expect(summary.spend).toMatchObject({ openReservedMicros: 0, stopped: true });
  expect(summary.spend.settledMicros).toBeGreaterThan(0);
  expect(report.rows[2].routing).toMatchObject({ status: 'review', selected: null, reason: 'clean-plate-batch-failed',
    attempts: { cohort: expect.anything(), 'clean-plate': { reason: 'clean-plate-batch-failed' } } });
  expect(report.rows[2].approvedForRelease).toBe(false);
}, 75_000);

it('trims a batch the remaining cap cannot hold: nothing is submitted and the cap is not touched', async context => {
  skipWithoutPillow(context);
  const runner = batchRunner('succeeded');
  const { summary, report, calls } = await batchRun(runner, '0.00001');
  expect(calls).toEqual({ send: 0, reserve: 0, runner: 0, defaultRunner: 0, finish: 0 });
  expect(summary).toMatchObject({ providerRequests: 0, spend: { settledMicros: 0, openReservedMicros: 0 } });
  expect(report.rows[2].routing).toMatchObject({ status: 'review', attempts: { 'clean-plate': { reason: 'clean-plate-reservation-denied' } } });
}, 75_000);

it('retries an empty batch reply once, as a second batch inside the same cap, and records both spends', async context => {
  skipWithoutPillow(context);
  const runner = batchRunner('empty-first');
  const { summary, report, calls } = await batchRun(runner, '0.50');
  expect(calls).toMatchObject({ send: 0, reserve: 0, runner: 2, finish: 1 });
  expect(summary).toMatchObject({ providerRequests: 2, spend: { settledMicros: 1_748 + 42_908, openReservedMicros: 0, stopped: false } });
  expect(report.rows[2].routing.attempts['clean-plate'].evidence.spend.attempts).toHaveLength(2);
}, 75_000);

it('makes zero batch calls by default: the synchronous paid path runs and no batch object is built', async context => {
  skipWithoutPillow(context);
  const runner = batchRunner('succeeded');
  const { summary, calls } = await batchRun(runner, '0.50', false);
  expect(calls).toEqual({ send: 1, reserve: 1, runner: 0, defaultRunner: 0, finish: 1 });
  expect(summary).toMatchObject({ providerRequests: 1, spend: { settledMicros: 20_000 } });
}, 75_000);

it.each([
  ['empty then success', 'empty', false, 500_000, 2],
  ['two empties', 'empty', true, 500_000, 2],
  ['safety', 'safety', false, 500_000, 1],
  ['upper-bound', 'upper-bound', false, 500_000, 1],
  ['zero', 'zero', false, 500_000, 1],
  ['cap', 'empty', false, 150_000, 1],
] as const)('clean-plate retry: %s', async (_name, mode, twice, cap, dispatches) => {
  const { tryCleanPlate } = await import('./catalogueRemovalCascade');
  const { openCleanPlateLedger } = await import('./generatedCleanPlateSpend');
  await mkdir('.tmp', { recursive: true });
  const dir = await mkdtemp(join(process.cwd(), '.tmp', 'cascade-retry-'));
  const ledger = await openCleanPlateLedger(join(dir, 'spend.jsonl'), cap);
  const native: Raster = { width: 180, height: 180, data: new Uint8Array(180 * 180 * 4) };
  const permission = new Uint8Array(180 * 180);
  for (let y = 0; y < 180; y++) for (let x = 0; x < 180; x++) {
    const i = y * 180 + x; const tone = y % 10 < 4 ? 48 : 196;
    native.data.set([tone, tone, tone, 255], i * 4);
    if (x >= 65 && x < 95 && y >= 65 && y < 95) permission[i] = 255;
  }
  const send = vi.fn(async (payload: SingleCallPayload) => {
    if (send.mock.calls.length === 1 || twice) return { ok: false, errorClass: 'invalid-envelope' as const,
      costStatus: mode === 'upper-bound' ? 'upper-bound' as const : 'actual' as const,
      chargedMicros: mode === 'zero' ? 0 : 32_547, ...(mode === 'safety' ? { finishReason: 'IMAGE_SAFETY' } : {}) };
    return { ok: true, mimeType: 'image/png' as const, imageBase64: payload.sourcePngBase64, chargedMicros: 51_357, costStatus: 'actual' as const };
  });
  const generate: typeof ledger.generate = (id, quote, payload, _dispatch, options) => ledger.generate(id, quote, payload, send, options);
  try {
    const result = await tryCleanPlate('v2-catalogue-mask-0534', {
      ground: { native, working: native },
      support: { ink: { rgb: [215, 30, 80], opacity: 0.7 }, protectedPixels: new Uint8Array(permission.length), footprint: permission },
      atlas: { limit: permission, work: permission, workProtected: new Uint8Array(permission.length) },
      matte: { roi: { x: 0, y: 0, width: 180, height: 180 }, alpha: permission, band: permission.map(value => value ? 0 : 255), reliable: true },
    }, async () => ({ ...ledger, generate }));
    expect(send).toHaveBeenCalledTimes(dispatches);
    expect(ledger.snapshot().attempted).toBe(dispatches);
    if (dispatches === 2) {
      expect(ledger.snapshot().settledMicros).toBe(twice ? 65_094 : 83_904);
      const evidence = result.evidence as { spend?: { attempts: unknown[] }; attempts?: unknown[] };
      expect(evidence.spend?.attempts ?? evidence.attempts).toHaveLength(2);
    }
    if (result.draft) expect(outsideWrites(native, result.draft, permission)).toBe(0);
  } finally { await ledger.close(); await rm(dir, { recursive: true, force: true }); }
});
