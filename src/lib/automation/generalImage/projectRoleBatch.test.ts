import { describe, expect, it } from 'vitest';
import type { Raster, Rgb } from './layerProgramTypes';
import { prepareProjectRoleSample, synthesizeProjectRoleMethod } from './projectMethodSynthesis';
import { previewRoleSample, runProjectRoleBatch, type ProjectRoleBatchRow } from './projectRoleBatch';
import { buildCatalogueFramingRoleProgram } from './roleProgram';
import type { RoleProgram } from './roleProgramTypes';

const base = buildCatalogueFramingRoleProgram({ name: 'Tone', width: 400, height: 400, margin: 0.08, removeCornerMarks: false });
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
const photos = [photo(110, 0), photo(120, 1), photo(130, 2), photo(115, 3), photo(125, 4)];
const ids = photos.map((_, i) => `p${i}`);
const read = async (id: string) => {
  const found = photos[ids.indexOf(id)];
  if (!found) throw new Error('missing');
  return found;
};

describe('runProjectRoleBatch visit source', () => {
  it('hands each rendered row the source it read, and the raster a per-row preview would render', async () => {
    const approvals = await Promise.all([0, 1, 2].map(i => prepareProjectRoleSample(tone, { photoId: `s${i}`, ...photos[i]! })));
    const method = await synthesizeProjectRoleMethod(tone, approvals);
    if (!method) throw new Error('refused');
    const visits: { row: ProjectRoleBatchRow; raster: Raster | null; source: Raster | null }[] = [];
    await runProjectRoleBatch(method, [...ids, 'gone'], read, (row, raster, source) => { visits.push({ row, raster, source }); });

    const ready = visits.filter(visit => visit.row.output);
    expect(ready.length).toBeGreaterThan(0);
    for (const { row, raster, source } of ready) {
      expect(source).toBe(photos[ids.indexOf(row.photoId)]!.source);
      const preview = await previewRoleSample(method.program, row.photoId, read, row.setSummary);
      expect(preview.before).toBe(source);
      expect(raster && { width: raster.width, height: raster.height }).toEqual(
        preview.sample.raster && { width: preview.sample.raster.width, height: preview.sample.raster.height });
      expect(Buffer.from(raster!.data).equals(Buffer.from(preview.sample.raster!.data))).toBe(true);
    }
    const gone = visits.find(visit => visit.row.photoId === 'gone')!;
    expect(gone).toMatchObject({ raster: null, source: null, row: { output: null, confidence: { reasons: ['source-unavailable'] } } });
  });

  it('computes the tone-set summary over options.toneSetPhotoIds when continuing a partial batch', async () => {
    const approvals = await Promise.all([0, 1, 2].map(i => prepareProjectRoleSample(tone, { photoId: `s${i}`, ...photos[i]! })));
    const method = await synthesizeProjectRoleMethod(tone, approvals);
    if (!method) throw new Error('refused');

    const fullRows: ProjectRoleBatchRow[] = [];
    await runProjectRoleBatch(method, ids, read, row => { fullRows.push(row); });

    const continuedRows: ProjectRoleBatchRow[] = [];
    await runProjectRoleBatch(method, ids.slice(3), read, row => { continuedRows.push(row); }, undefined, { toneSetPhotoIds: ids });

    expect(continuedRows).toHaveLength(2);
    expect(continuedRows).toEqual(fullRows.slice(3));
    expect(continuedRows[0]!.setSummary).toBeDefined();
  });

  it('runs an approved sample to the bytes the person approved when the run matches no brightness', async () => {
    const approvals = await Promise.all([0, 1].map(i => previewRoleSample(tone, ids[i]!, read)));
    const method = await synthesizeProjectRoleMethod(tone, approvals.map(({ sample }) => sample));
    if (!method) throw new Error('refused');
    const rows = new Map<string, { row: ProjectRoleBatchRow; raster: Raster | null }>();
    // No photo but the samples: nobody votes on the set's brightness, so there is no summary to match.
    await runProjectRoleBatch(method, ids.slice(0, 2), read, (row, raster) => { rows.set(row.photoId, { row, raster }); }, undefined, { toneSetPhotoIds: [] });
    for (const [i, { sample }] of approvals.entries()) {
      const { row, raster } = rows.get(ids[i]!)!;
      expect(row.setSummary).toBeUndefined();
      expect(row.output).toEqual({ sourceDigest: method.proof.samples[i]!.sourceDigest, outputDigest: method.proof.samples[i]!.outputDigest });
      expect(Buffer.from(raster!.data).equals(Buffer.from(sample.raster!.data))).toBe(true);
    }
  });

  it('adds approved samples to a brightness-matched run without changing any other photo', async () => {
    const approvals = await Promise.all([0, 1].map(i => previewRoleSample(tone, ids[i]!, read)));
    const method = await synthesizeProjectRoleMethod(tone, approvals.map(({ sample }) => sample));
    if (!method) throw new Error('refused');
    const others = ids.slice(2);
    const collect = async (run: readonly string[], voters?: readonly string[]) => {
      const rows: ProjectRoleBatchRow[] = [];
      await runProjectRoleBatch(method, run, read, row => { rows.push(row); }, undefined, voters && { toneSetPhotoIds: voters });
      return rows;
    };
    const without = await collect(others);
    const withSamples = await collect(ids, others);
    expect(without.some(row => row.setSummary)).toBe(true);
    expect(withSamples.map(row => row.photoId)).toEqual(ids);
    expect(withSamples.slice(2)).toEqual(without);
    // The samples follow the set's brightness, so their pixels are not the approved ones: the screen says so (samplesMatched).
    for (const [i, sample] of method.proof.samples.entries()) {
      expect(withSamples[i]!.output).not.toBeNull();
      expect(withSamples[i]!.output!.outputDigest).not.toBe(sample.outputDigest);
    }
  });
});
