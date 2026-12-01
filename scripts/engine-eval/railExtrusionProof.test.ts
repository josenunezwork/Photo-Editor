import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { expect, it, vi } from 'vitest';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import type { PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { proposeLayerCandidates, runLayerCompetition } from '@/lib/automation/generalImage/sources/compete';
import * as rail from '@/lib/automation/generalImage/sources/railExtrusion';
import { runSource } from '@/lib/automation/generalImage/sources/runSource';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources/types';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { readImageRgba, resizeRgbaBilinear, writePngRgba } from './imageIo';
import { offlineWorker, rehearseCase, rehearsalMaskMode, startOfflineRunner, type RehearsalCase, type RemovalIdentity } from './rehearseStructuredRemoval';
import { developmentPath, readPhysicsCases } from './removalPhysicsBank';
import hardTasks from './tasks.json';

const rawRoot = process.env.GIMPSHOP_RAIL_PROOF;
const proof = it.runIf(Boolean(rawRoot));
const layer = {
  id: 'planted-mark', kind: 'patch', where: { part: 'planted-mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none',
} as const;
const options = { inpaintDonorAvailable: false, inpaintLamaAvailable: false };

interface Score {
  readonly id: string;
  readonly family: string;
  readonly baseline: number;
  readonly candidate: number;
}
function maskedError(output: Raster, truth: Raster, support: Raster) {
  let sum = 0, count = 0;
  for (let i = 0; i < output.data.length; i += 4) {
    if (!support.data[i]) continue;
    for (let c = 0; c < 3; c++) sum += Math.abs(output.data[i + c]! - truth.data[i + c]!);
    count += 3;
  }
  return count ? sum / count : 0;
}
function exteriorWrites(before: Raster, after: Raster, alpha: Uint8Array) {
  let changed = 0;
  for (let i = 0; i < after.data.length; i++) {
    if ((!alpha[i >> 2] || i % 4 === 3) && after.data[i] !== before.data[i]) changed++;
  }
  return changed;
}
function paddedMaskRoi(alpha: Uint8Array, width: number, height: number): PixelRect {
  const pad = 12;
  let left = width, right = 0, top = height, bottom = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    const x = i % width, y = Math.floor(i / width);
    left = Math.min(left, x);
    right = Math.max(right, x + 1);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y + 1);
  }
  if (right <= left || bottom <= top) throw new Error('Expected a nonempty development permission.');
  const x = Math.max(left - pad, 0), y = Math.max(top - pad, 0);
  return { x, y, width: Math.min(right + pad, width) - x, height: Math.min(bottom + pad, height) - y };
}

function reportFamilies(rows: readonly Score[]) {
  return Object.fromEntries([...new Set(rows.map(row => row.family))].sort().map(family => {
    const cases = rows.filter(row => row.family === family);
    const average = (arm: 'baseline' | 'candidate') => cases.reduce((sum, row) => sum + row[arm], 0) / cases.length;
    return [family, { cases: cases.length, baseline: average('baseline'), candidate: average('candidate'),
      gains: cases.filter(row => row.candidate < row.baseline).length, losses: cases.filter(row => row.candidate > row.baseline).length }];
  }));
}
const fit = rail.fitRailExtrusion;
function watchFit() {
  const results = { calls: 0, accepted: 0, acceptedWithoutAnisotropy: 0, withinCropBudget: 0, milliseconds: [] as number[] };
  return {
    results,
    measure(crop: Parameters<typeof fit>[0], alpha: Uint8Array) {
      const start = performance.now();
      const result = fit(crop, alpha);
      results.milliseconds.push(performance.now() - start);
      results.calls++;
      if (crop.width * crop.height <= 256 * 256) results.withinCropBudget++;
      if (result) results.accepted++;
      if (result || fit(crop, alpha, false)) results.acceptedWithoutAnisotropy++;
      return result;
    },
  };
}

proof('compares routed extrusion on the real crossings and independent truth banks', { timeout: 480_000 }, async () => {
  const root = await developmentPath(rawRoot!);
  if (!root.startsWith(process.cwd() + sep)) throw new Error('Store proof inputs and outputs inside the worktree.');
  for (const name of ['crossings', 'independent']) {
    const bank = await developmentPath(join(root, name));
    const manifest = await developmentPath(join(bank, 'cases.json'));
    const cases = JSON.parse(await readFile(manifest, 'utf8')) as { id: string; family: string; baseline: boolean; split?: string }[];
    const rows = [];
    const tracked = watchFit();
    const spy = vi.spyOn(rail, 'fitRailExtrusion');
    try {
      for (const item of cases) {
        if (!/^[a-z0-9-]+$/.test(item.id)) throw new Error('Invalid development fixture ID.');
        const directory = await developmentPath(join(bank, item.id));
        const read = async (file: string) => readImageRgba(await developmentPath(join(directory, file + '.png')));
        const [before, truth, mask, support, worker] = await Promise.all([
          read('marked'), read('clean'), read('alpha'), read('support'), item.baseline ? read('baseline') : undefined,
        ]);
        const { width, height } = before;
        const allowed = Uint8Array.from({ length: width * height }, (_, i) => mask.data[i * 4]!);
        // The production matte resolver pads tight bounds before running a local fill.
        const roi = name === 'independent' ? paddedMaskRoi(allowed, width, height) : { x: 0, y: 0, width, height };
        const alpha = Uint8Array.from({ length: roi.width * roi.height }, (_, i) =>
          allowed[(roi.y + Math.floor(i / roi.width)) * width + roi.x + i % roi.width]!);
        const matte: ResolvedMatte = { roi, alpha,
          band: computeRing(alpha, roi.width, roi.height, 4), reliable: true, edge: 'bounded' };
        const workerCrop = worker && { ...roi, roi, data: sliceDestinationRoi(worker, roi) };
        const compare = () => runLayerCompetition({
          layer, intent: 'Remove the mark.', baseRaster: before, matte, sharePreviews: false, proposals: proposeLayerCandidates(layer, options),
          railExtrusion: {},
          runSource(source, ...args) {
            if ('op' in source) {
              if (workerCrop) return workerCrop;
              throw new SourceUnavailableError('op:remove-mark', 'No measured removal reply for the opaque crossing.');
            }
            return runSource(source, ...args);
          },
        });
        spy.mockReturnValue(null);
        const baseline = await compare();
        const start = performance.now();
        spy.mockImplementation(tracked.measure);
        const priorFits = tracked.results.accepted;
        const priorAblations = tracked.results.acceptedWithoutAnisotropy;
        const candidate = await compare();
        const wallMs = performance.now() - start;
        if (!baseline || !candidate) throw new Error(`No competition result for ${item.id}.`);
        spy.mockImplementation((crop, mask) => fit(crop, mask, false));
        const ablated = await compare();
        const winner = candidate.winner;
        const writes = exteriorWrites(before, winner.raster, allowed);
        const native = winner.nativeReplay?.kind === 'rail' ? applyRetainedMaskedPatch(before, {
          sourceSize: before, roi, patch: winner.crop, mask: winner.alpha, band: matte.band,
          detail: winner.proposal.detail, nativeReplay: winner.nativeReplay, preserveCoverage: true, featherPx: 0,
        }, allowed) : undefined;
        const baselineError = maskedError(baseline.winner.raster, truth, support);
        const candidateError = maskedError(winner.raster, truth, support);
        if (winner.nativeReplay?.kind === 'rail' && candidateError > baselineError) {
          await writePngRgba(await developmentPath(join(directory, 'routed-control.png'), true), baseline.winner.raster);
          await writePngRgba(await developmentPath(join(directory, 'routed-rail.png'), true), winner.raster);
        }
        rows.push({
          id: item.id, family: item.split ? `${item.split}/${item.family}` : item.family,
          baseline: baselineError,
          candidate: candidateError,
          withoutAnisotropy: maskedError(ablated!.winner.raster, truth, support),
          witnessed: tracked.results.accepted > priorFits,
          witnessedWithoutAnisotropy: tracked.results.acceptedWithoutAnisotropy > priorAblations,
          selected: candidate.winner.nativeReplay?.kind === 'rail',
          changed: !winner.raster.data.every((byte, i) => byte === baseline.winner.raster.data[i]),
          selectedWithoutAnisotropy: ablated!.winner.nativeReplay?.kind === 'rail',
          writes, nativeWrites: native ? exteriorWrites(before, native, allowed) : null, wallMs,
        });
      }
    } finally {
      spy.mockRestore();
    }
    const families = reportFamilies(rows);
    const out = await developmentPath(join(root, `${name}-score.json`), true);
    const timings = tracked.results.milliseconds.sort((a, b) => a - b);
    const summary = { ...tracked.results, milliseconds: undefined, medianFitMs: timings[Math.floor(timings.length / 2)], families, rows };
    await writeFile(out, JSON.stringify(summary, null, 2) + '\n');
    console.log(name, JSON.stringify({ ...summary, rows: undefined }));
    expect(rows).toHaveLength(name === 'independent' ? 168 : 90);
    expect(tracked.results.calls).toBe(rows.length);
    expect(tracked.results.withinCropBudget).toBeGreaterThan(0);
    expect(rows.filter(row => row.selected && (row.writes || row.nativeWrites)), 'new candidate exterior or alpha writes').toEqual([]);
  }
});

interface ArchivedScore {
  readonly id: string;
  readonly family: string;
  readonly baseline?: number;
  readonly candidate?: number;
  readonly baselineDigest?: string;
  readonly candidateDigest?: string;
  readonly changed: boolean;
  readonly winner?: string;
  readonly route?: string;
  readonly fitCalls: number;
  readonly witnessed: number;
  readonly witnessedWithoutAnisotropy: number;
}

proof('counts rail visits and measures routed truth on the archived removal banks', { timeout: 900_000 }, async () => {
  const root = await developmentPath(rawRoot!);
  if (!root.startsWith(process.cwd() + sep)) throw new Error('Store proof inputs and outputs inside the worktree.');
  const cases1 = JSON.parse(await readFile(await developmentPath(join(root, 'v1/cases.json')), 'utf8')) as RehearsalCase[];
  expect(cases1).toHaveLength(52);
  const cases2 = await readPhysicsCases<RehearsalCase>(join(root, 'v2'));
  const image = process.env.GIMPSHOP_RAIL_WORKER_IMAGE;
  if (!image || !/^sha256:[a-f0-9]{64}$/.test(image)) throw new Error('Supply a pinned local worker image.');
  const replyCache = await developmentPath(join(root, 'truth-worker-replies'), true);
  await mkdir(replyCache, { recursive: true });
  const backend = startOfflineRunner(image, 'colima-gimpshop-image-agent', '2048m', replyCache);
  const worker = offlineWorker(backend.runner);
  const tracked = watchFit();
  const spy = vi.spyOn(rail, 'fitRailExtrusion');
  const rows: ArchivedScore[] = [];
  try {
    const run = async (item: RehearsalCase, fixtureDir: string, samDir: string, retained?: string) => {
      const directory = await developmentPath(fixtureDir);
      const sourcePath = await developmentPath(retained ?? join(directory, 'marked.png'));
      const maskMode = retained ? { kind: 'classical' as const } : rehearsalMaskMode(item, await developmentPath(samDir));
      const render = async (enable: boolean) => {
        spy.mockImplementation(enable ? tracked.measure : () => null);
        let preview: Raster | undefined;
        const capture = {
          sourcePath,
          onRouted(value: Raster) { preview = value; },
          result: undefined as RemovalIdentity | undefined,
        };
        await rehearseCase(item, directory, worker, maskMode, capture, {
          railExtrusion: enable ? {} : undefined, signal: AbortSignal.timeout(180_000),
        }, { nativeKeep: false });
        backend.assertHealthy();
        return { preview, result: capture.result };
      };
      const before = await render(false);
      const prior = { ...tracked.results };
      const after = await render(true);
      const changed = before.result?.routedRgbaSha256 !== after.result?.routedRgbaSha256;
      const tile = after.preview ?? before.preview;
      let baseline: number | undefined;
      let candidate: number | undefined;
      if (!retained) {
        const [truth, support, marked] = await Promise.all(['clean', 'truth', 'marked'].map(async name =>
          readImageRgba(await developmentPath(join(directory, `${name}.png`)))));
        const grid = tile ?? marked!;
        const downsample = (source: Raster) => source.width === grid.width && source.height === grid.height
          ? source : { width: grid.width, height: grid.height,
            data: downsampleWholePhotoRgba(source.data, source.width, source.height, grid.width, grid.height) };
        const supportGrid = support!.width === grid.width && support!.height === grid.height
          ? support! : resizeRgbaBilinear(support!, grid.width, grid.height);
        const clean = downsample(truth!);
        baseline = maskedError(before.preview ?? downsample(marked!), clean, supportGrid);
        candidate = maskedError(after.preview ?? downsample(marked!), clean, supportGrid);
      }
      rows.push({ id: item.id, family: item.group, baseline, candidate, changed,
        baselineDigest: before.result?.routedRgbaSha256, candidateDigest: after.result?.routedRgbaSha256,
        winner: after.result?.removalMethod, route: after.result?.outcome,
        fitCalls: tracked.results.calls - prior.calls, witnessed: tracked.results.accepted - prior.accepted,
        witnessedWithoutAnisotropy: tracked.results.acceptedWithoutAnisotropy - prior.acceptedWithoutAnisotropy,
      });
      console.log('rail replay', item.id, rows.at(-1));
    };
    for (const item of cases1) await run(item, join(root, 'v1', item.id), 'scripts/engine-eval/rehearsal-sam-fixtures');
    for (const item of cases2) await run(item, join(root, 'v2', item.id), 'scripts/engine-eval/physics-v2-sam-fixtures');
    const saved = hardTasks.tasks.filter(task => /^T[345]-mailbox-text-/.test(task.id));
    expect(saved).toHaveLength(3);
    for (const task of saved) {
      const box = task.evaluationTargetBoxes?.[0];
      if (!box) throw new Error('A saved development overlay case is missing its target.');
      await run({ id: task.id, group: 'saved-live', grounding: 'find', erodedSam: false,
        seedBox: [box.x, box.y, box.x + box.width, box.y + box.height], noun: 'red promotional overlay text',
      }, root, '', join('scripts/generalImageWorker/__fixtures__/overlay-structure', task.id, 'source.png'));
    }
  } finally {
    spy.mockRestore();
    await backend.close();
  }
  const scored = rows.filter((row): row is typeof row & Score => row.baseline !== undefined && row.candidate !== undefined);
  await writeFile(await developmentPath(join(root, 'planted-score.json'), true), JSON.stringify({
    families: reportFamilies(scored), rows,
  }, null, 2) + '\n');
  expect(scored).toHaveLength(80);
});
