import { afterEach, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import * as runner from './catalogueLayerRunner';
import { runRoleProgramCatalogue } from './catalogueLayerRunner';
import type { Raster, Rgb } from './layerProgramTypes';
import { prepareProjectRoleSample, runProjectRoleMethodPhoto, synthesizeProjectRoleMethod } from './projectMethodSynthesis';
import { runProjectRoleBatch, type ProjectRoleBatchRow } from './projectRoleBatch';
import { buildCatalogueFramingRoleProgram } from './roleProgram';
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
const photos = [photo(60, 0), photo(110, 1), photo(170, 2), photo(95, 3), photo(200, 4), photo(215, 5), photo(230, 6), photo(222, 7)];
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

afterEach(() => vi.restoreAllMocks());

const tryOnDigests = async (program: RoleProgram, idx: number[]) => {
  const r = await runRoleProgramCatalogue({ template: program, learnBrandMarks: false,
    photos: idx.map(i => ({ photoId: ids[i]!, source: photos[i]!.source, subjectMask: photos[i]!.subjectMask })) });
  return Promise.all(r.photos.map(p => sha256Bytes(p.raster.data)));
};

it('A: a cancelled batch reads no photo', async () => {
  const method = await approve(tone);
  let reads = 0;
  const controller = new AbortController();
  controller.abort();
  await expect(runProjectRoleBatch(method, ids.slice(0, 4), async id => { reads++; return read(id); }, () => {}, controller.signal)).rejects.toThrow();
  expect(reads).toBe(0);
});

it('B: a second run over the same photos equals Try on after a photo became readable', async () => {
  const method = await approve(tone);
  // Every photo here is within Match brightness's move cap of the run median, so each reaches the set and passes.
  const set = [ids[1]!, ids[2]!, ids[3]!, ids[4]!];
  let offline = true;
  const flaky = async (id: string) => { if (offline && id === 'p4') throw new Error('offline'); return read(id); };
  await runProjectRoleBatch(method, set, flaky, () => {});
  offline = false;
  const rasters: (Raster | null)[] = [];
  await runProjectRoleBatch(method, set, flaky, (_row, raster) => { rasters.push(raster); });
  const expected = await tryOnDigests(tone, [1, 2, 3, 4]);
  const got = await Promise.all(rasters.map(r => r ? sha256Bytes(r.data) : 'held'));
  expect(got).toEqual(expected);
});

it('C: the review preview of a row shows the pixels the batch produced', async () => {
  const method = await approve(tone);
  const set = ids.slice(0, 4);
  const { rows, rasters } = await batch(method, set);
  const { previewRoleSample } = await import('./projectRoleBatch');
  const preview = await previewRoleSample(method.program, 'p3', read, rows[3]!.setSummary);
  expect(preview.sample.raster && await sha256Bytes(preview.sample.raster.data)).toBe(await sha256Bytes(rasters[3]!.data));
});

it('D: with a set summary, rows near the run median pass and rows the capped move cannot reach are held', async () => {
  const dark = [photo(60, 0), photo(64, 1), photo(68, 2)];
  const approvals = await Promise.all(dark.map((p, i) => prepareProjectRoleSample(tone, { photoId: `d${i}`, ...p })));
  const method = (await synthesizeProjectRoleMethod(tone, approvals))!;
  const extra = [photo(62, 0), photo(66, 1)];
  const pool: Record<string, Photo> = { q0: extra[0]!, q1: extra[1]!, p2: photos[2]!, p4: photos[4]!, p5: photos[5]! };
  const set = Object.keys(pool);
  const reader = async (id: string) => pool[id]!;
  const recorded = await Promise.all(set.map(async id => (await runProjectRoleMethodPhoto(method, { photoId: id, ...pool[id]! })).confidence.tier));
  const rows: ProjectRoleBatchRow[] = [];
  await runProjectRoleBatch(method, set, reader, row => { rows.push(row); });
    expect(recorded.slice(0, 2)).toEqual(['auto-pass', 'auto-pass']);
  // Rows Match brightness brings to the run median pass; the dark ones its capped move cannot reach are held for review.
  expect(rows.slice(2).map(r => r.confidence.tier)).toEqual(['auto-pass', 'auto-pass', 'auto-pass']);
  for (const r of rows.slice(0, 2)) {
    expect(r.confidence.tier).toBe('review-warn');
    expect(r.confidence.reasons).toContain('outside-set-median:exposureLog2');
  }
});

it('E: a pre-pass that throws is not recomputed for every photo', async () => {
  const method = await approve(tone);
  const set = ids.slice(0, 6);
  let reads = 0;
  const bad = async (id: string) => { reads++; const p = await read(id);
    return id === 'p5' ? { ...p, subjectMask: new Uint8Array(3) } : p; };
  const spy = vi.spyOn(runner, 'summarizeRoleProgramToneSet');
  const rows: ProjectRoleBatchRow[] = [];
  await runProjectRoleBatch(method, set, bad, row => { rows.push(row); });
    expect(spy.mock.calls.length).toBe(1);
  expect(reads).toBe(6);
  // Brightness could not be matched, so no row passes as if it had been.
  expect(rows.every(r => r.confidence.tier !== 'auto-pass' && r.confidence.reasons.includes('tone-set-unavailable'))).toBe(true);
});
