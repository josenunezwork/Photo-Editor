import { afterEach, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import * as runner from './catalogueLayerRunner';
import {
  createFallbackCataloguePorts, prepareRoleProgramCatalogue, runRoleProgramCatalogue, runRoleProgramPhoto,
} from './catalogueLayerRunner';
import { measureSourceExposureLog2, summarizeCatalogueSet } from './catalogueSetSummary';
import type { Raster, Rgb } from './layerProgramTypes';
import { prepareProjectRoleSample, runProjectRoleMethodPhoto, synthesizeProjectRoleMethod } from './projectMethodSynthesis';
import { renderApprovedRolePhoto, reproduceApprovedRoleOutput, runProjectRoleBatch, type ProjectRoleBatchRow } from './projectRoleBatch';
import { buildCatalogueFramingRoleProgram, digestRoleProgram } from './roleProgram';
import type { RoleProgram } from './roleProgramTypes';

const base = buildCatalogueFramingRoleProgram({ name: 'Tone', width: 400, height: 400, margin: 0.08, removeCornerMarks: false });
/** "Match brightness": a tone layer bound to the set median. */
const tone: RoleProgram = {
  ...base,
  templateId: 'tone-sync',
  pre: [],
  policies: { ...base.policies, toneSync: 'set-median' },
  post: [{ id: 'tone', kind: 'adjust', intent: 'Match brightness.', where: { role: 'subject' },
    node: { type: 'exposure', params: { exposure: 0, blackLevel: 0 } },
    toneSync: { mode: 'set-median', maxExposureEv: 1, matchWhiteBalance: false, direction: 'neutral' } }],
};
/** The same program with no tone sync: a fixed darkening, the program as recorded. */
const plain: RoleProgram = {
  ...base,
  templateId: 'plain',
  pre: [],
  post: [{ id: 'tone', kind: 'adjust', intent: 'Darken.', where: { role: 'subject' },
    node: { type: 'exposure', params: { exposure: -0.25, blackLevel: 0 } } }],
};

type Photo = Readonly<{ source: Raster; subjectMask: Uint8Array; peopleChecked: 'clear' }>;
function photo(level: number, index: number): Photo {
  const width = 300 + index * 20;
  const height = 280 + index * 10;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([248, 249, 250, 255], i * 4);
  const subjectMask = new Uint8Array(width * height);
  const product: Rgb = [level, level + 12, Math.min(255, level + 30)];
  for (let y = Math.round(height * 0.2); y < Math.round(height * 0.8); y++) {
    for (let x = Math.round(width * 0.25); x < Math.round(width * 0.7); x++) {
      subjectMask[y * width + x] = 255;
      data.set([...product, 255], (y * width + x) * 4);
    }
  }
  return { source: { width, height, data }, subjectMask, peopleChecked: 'clear' };
}
const photos = [photo(60, 0), photo(110, 1), photo(170, 2), photo(95, 3)];
const ids = photos.map((_, i) => `p${i}`);
const read = async (id: string) => photos[ids.indexOf(id)]!;

async function approve(program: RoleProgram) {
  const approvals = await Promise.all([0, 1, 2].map(i => prepareProjectRoleSample(program, { photoId: `s${i}`, ...photos[i]! })));
  const method = await synthesizeProjectRoleMethod(program, approvals);
  if (!method) throw new Error(`refused ${JSON.stringify(approvals.map(a => a.confidence.reasons))}`);
  return method;
}

async function batch(method: Awaited<ReturnType<typeof approve>>, photoIds: readonly string[]) {
  const rows: ProjectRoleBatchRow[] = [];
  const rasters: (Raster | null)[] = [];
  await runProjectRoleBatch(method, photoIds, read, (row, raster) => { rows.push(row); rasters.push(raster); });
  return { rows, rasters };
}

function subjectExposure(raster: Raster, index: number): number {
  return measureSourceExposureLog2(raster, photos[index]!.subjectMask)!;
}

afterEach(() => vi.restoreAllMocks());

it('summarizeRoleProgramToneSet equals the old inline pre-pass', async () => {
  const ports = createFallbackCataloguePorts('browser-only');
  const inputs = photos.map((p, i) => ({ photoId: ids[i]!, source: p.source, subjectMask: p.subjectMask }));
  const exposures: number[] = [];
  for (const p of inputs) {
    const atlas = await ports.buildAtlas(p.source, await sha256Bytes(p.source.data), { subjectMask: p.subjectMask });
    exposures.push(measureSourceExposureLog2(p.source, atlas.getMask({ part: 'subject' }, 'working'))!);
  }
  const old = summarizeCatalogueSet({ templateDigest: await digestRoleProgram(tone), photos: exposures.map((exposureLog2, index) => ({
    measurement: { photoId: `pre-${index}`, sourceSha256: '0'.repeat(64), width: 1, height: 1, outputWidth: 1, outputHeight: 1,
      subjectFound: true, subjectReliable: true, touchesBorder: false, personDetected: false, fill: null, center: null, margins: null,
      backgroundRgb: [255, 255, 255], backgroundResidualRms: 0, exposureLog2, whiteBalanceLog2: null, enlargementScale: null,
      outsideMatteMaxDelta: 0, cornerMarkResidual: 0, cornerMarksDetected: 0 },
    verdict: { state: 'clean', doubts: [] },
  })) });
  const helper = await runner.summarizeRoleProgramToneSet(tone, ports, inputs.length, () => inputs);
  expect(JSON.stringify(helper)).toBe(JSON.stringify(old));
  const context = await prepareRoleProgramCatalogue({ template: tone }, ports, inputs.length, () => inputs);
  expect(JSON.stringify(context.preSetSummary)).toBe(JSON.stringify(old));
  expect(await runner.summarizeRoleProgramToneSet(tone, ports, 2, () => inputs.slice(0, 2))).toBeUndefined();
  expect(await runner.summarizeRoleProgramToneSet(plain, ports, inputs.length, () => inputs)).toBeUndefined();
});

it('a tone-synced project batch converges to the set median and equals Try on for the same photos', async () => {
  const method = await approve(tone);
  // Photos the 1 EV move cap can bring to the set median; one it cannot reach is held (projectRoleBatch.review2.test.ts).
  const reach = [1, 2, 3];
  const reachIds = reach.map(i => ids[i]!);
  const reachPhotos = reach.map(i => photos[i]!);
  const spy = vi.spyOn(runner, 'summarizeRoleProgramToneSet');
  const { rows, rasters } = await batch(method, reachIds);
  expect(spy).toHaveBeenCalledTimes(1);
  expect(rows.map(r => r.confidence.tier)).toEqual(['auto-pass', 'auto-pass', 'auto-pass']);
  const tryOn = await runRoleProgramCatalogue({ template: tone, learnBrandMarks: false,
    photos: reachPhotos.map((p, i) => ({ photoId: reachIds[i]!, source: p.source, subjectMask: p.subjectMask })) });
  const summary = (await prepareRoleProgramCatalogue({ template: tone }, createFallbackCataloguePorts('browser-only'), reachPhotos.length,
    () => reachPhotos.map((p, i) => ({ photoId: reachIds[i]!, source: p.source, subjectMask: p.subjectMask })))).preSetSummary;
  expect(summary).toBeDefined();
  for (let i = 0; i < reach.length; i++) {
    // Same summary through the project's strict route: pixel-equal.
    const expected = await runRoleProgramPhoto({ photoId: reachIds[i]!, ...reachPhotos[i]!, template: tone, strictProjectMethod: true, setSummary: summary });
    expect(await sha256Bytes(rasters[i]!.data)).toBe(expected.outputSha256);
    expect(await sha256Bytes(tryOn.photos[i]!.raster.data)).toBe(expected.outputSha256);
  }
  const before = reachPhotos.map((p, i) => subjectExposure(p.source, reach[i]!));
  const after = rasters.map((r, i) => subjectExposure(r!, reach[i]!));
  const spread = (v: number[]) => Math.max(...v) - Math.min(...v);
  expect(spread(after)).toBeLessThan(spread(before) * 0.5);
  // Review and reproduce get the same summary (carried on the row, no recompute) and the same bytes.
  spy.mockClear();
  for (let i = 0; i < rows.length; i++) {
    const again = await reproduceApprovedRoleOutput(method, rows[i]!, read);
    expect(again && await sha256Bytes(again.data)).toBe(await sha256Bytes(rasters[i]!.data));
  }
  const review = await renderApprovedRolePhoto(method, reachIds[0]!, read, rows[0]!.setSummary);
  expect(review.raster && await sha256Bytes(review.raster.data)).toBe(await sha256Bytes(rasters[0]!.data));
  expect(spy).not.toHaveBeenCalled();
});

it('fewer than 3 photos and programs without tone sync run exactly as recorded', async () => {
  const cases: [RoleProgram, readonly string[]][] = [[tone, ids.slice(0, 2)], [plain, ids]];
  for (const [program, photoIds] of cases) {
    const method = await approve(program);
    const { rows, rasters } = await batch(method, photoIds);
    for (let i = 0; i < photoIds.length; i++) {
      const recorded = await runProjectRoleMethodPhoto(method, { photoId: photoIds[i]!, ...photos[i]! });
      expect(JSON.stringify(rows[i]!.confidence)).toBe(JSON.stringify(recorded.confidence));
      expect(rasters[i] && await sha256Bytes(rasters[i]!.data)).toBe(recorded.raster && await sha256Bytes(recorded.raster.data));
    }
  }
});

it('Try on output is unchanged by the extraction (digest)', async () => {
  const result = await runRoleProgramCatalogue({ template: tone, learnBrandMarks: false,
    photos: photos.map((p, i) => ({ photoId: ids[i]!, source: p.source, subjectMask: p.subjectMask })) });
  const digests = await Promise.all(result.photos.map(p => sha256Bytes(p.raster.data)));
  expect(await sha256Bytes(new TextEncoder().encode(JSON.stringify({ digests, summary: result.summary })))).toMatchInlineSnapshot(`"212a0ca90ccb7c376d4179b5efd25c5084763bf05b14360d2bf86727e8bf1829"`);
});
