import { afterEach, expect, it, vi } from 'vitest';
import { createFallbackCataloguePorts, runRoleProgramPhoto, type StagedCataloguePorts } from './catalogueLayerRunner';
import type { Raster, Rgb } from './layerProgramTypes';
import { prepareProjectRoleSample, runProjectRoleMethodPhoto, synthesizeProjectRoleMethod } from './projectMethodSynthesis';
import { buildCatalogueFramingRoleProgram } from './roleProgram';
import type { RoleProgram } from './roleProgramTypes';

const framing = buildCatalogueFramingRoleProgram({ name: 'Shop square', width: 1000, height: 1000, margin: 0.08, removeCornerMarks: true });
/**
 * The stock `logos: remove` clean-up layer exactly as the builder emits it (optional, corner marks united with
 * learned brand marks), a 1000x1000 frame and a tone layer.
 */
const stock: RoleProgram = {
  ...framing,
  templateId: 'shop-compound-stock',
  pre: [framing.pre[0]!],
  post: [{ id: 'tone', kind: 'adjust', intent: 'Darken the product by 0.25 EV.', where: { role: 'subject' },
    node: { type: 'exposure', params: { exposure: -0.25, blackLevel: 0 } } }],
};

type Photo = Readonly<{ source: Raster; subjectMask: Uint8Array; peopleChecked: 'clear' }>;
type Badge = Readonly<{ x0: number; x1: number; y0: number; y1: number }>;
const bottomRight: Badge = { x0: 0.78, x1: 0.96, y0: 0.88, y1: 0.96 };
const topLeft: Badge = { x0: 0.03, x1: 0.18, y0: 0.03, y1: 0.1 };

function shopPhoto(index: number, badges: readonly Badge[]): Photo {
  const width = 420 + (index % 4) * 40;
  const height = 400 + ((index * 3) % 5) * 30;
  const bg: Rgb = [250 - (index % 3), 250 - (index % 2), 251 - (index % 4)];
  const level = 70 + (index % 5) * 4;
  const product: Rgb = [level, level + 20, level + 50];
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const at = i * 4;
    data[at] = bg[0];
    data[at + 1] = bg[1];
    data[at + 2] = bg[2];
    data[at + 3] = 255;
  }
  const subjectMask = new Uint8Array(width * height);
  const left = Math.round(width * (0.2 + (index % 3) * 0.03));
  const top = Math.round(height * (0.15 + (index % 2) * 0.04));
  const right = left + Math.round(width * 0.48);
  const bottom = top + Math.round(height * 0.6);
  for (let y = top; y < bottom; y++) {
    const row = y * width;
    for (let x = left; x < right; x++) {
      const idx = row + x, at = idx * 4;
      subjectMask[idx] = 255;
      data[at] = product[0];
      data[at + 1] = product[1];
      data[at + 2] = product[2];
      data[at + 3] = 255;
    }
  }
  const ink: Rgb = [20 + index * 3, 40, 120];
  for (const badge of badges) {
    for (let y = Math.round(height * badge.y0); y < Math.round(height * badge.y1); y++) {
      const row = y * width;
      for (let x = Math.round(width * badge.x0); x < Math.round(width * badge.x1); x++) {
        const at = (row + x) * 4;
        data[at] = ink[0];
        data[at + 1] = ink[1];
        data[at + 2] = ink[2];
        data[at + 3] = 255;
      }
    }
  }
  return { source: { width, height, data }, subjectMask, peopleChecked: 'clear' };
}

/** Five photos: three with an old corner mark (even indexes) and two clean ones (odd indexes); index 0, 1 and 4 are the approved samples. */
const photos = Array.from({ length: 5 }, (_, index) => shopPhoto(index, index % 2 === 0 ? [bottomRight] : []));

function bleedingPorts(): StagedCataloguePorts {
  const defaults = createFallbackCataloguePorts();
  return { ...defaults, renderStages: async (...args) => {
    const staged = await defaults.renderStages!(...args);
    const raster = staged.preReframe!;
    const data = raster.data.slice();
    const p = (2 * raster.width + 2) * 4;
    data[p] = data[p]! > 128 ? data[p]! - 1 : data[p]! + 1;
    return { ...staged, preReframe: { ...raster, data } };
  } };
}

afterEach(() => vi.unstubAllGlobals());

it('approves the stock optional clean-up method and passes 3 marked and 2 clean photos with no model calls', async () => {
  const fetch = vi.fn(() => { throw new Error('no network'); });
  vi.stubGlobal('fetch', fetch);
  // The same strict per-photo check the replay runs, before any method exists.
  const strict = await Promise.all(photos.map((photo, index) =>
    prepareProjectRoleSample(stock, { photoId: `strict-${index}`, ...photo })));
  console.log(`Stock compound strict check: ${strict.filter(item => item.raster === null).length} of ${photos.length} held (${
    JSON.stringify(strict.map(item => item.confidence.reasons))}).`);
  expect(strict.map(item => item.confidence.reasons)).toEqual(photos.map(() => []));
  // Reuse the already-prepared 1000x1000 renders for approved samples 0, 1, and 4 instead of recomputing them.
  const approvals = [strict[0]!, strict[1]!, strict[4]!];
  expect(approvals.map(item => item.confidence.reasons)).toEqual([[], [], []]);
  const method = await synthesizeProjectRoleMethod(stock, approvals);
  if (!method) throw new Error('The stock compound method was refused.');
  const results = await Promise.all(photos.map((photo, index) =>
    runProjectRoleMethodPhoto(method, { photoId: `photo-${index}`, ...photo })));
  const runs = await Promise.all(photos.map((photo, index) =>
    runRoleProgramPhoto({ photoId: `photo-${index}`, ...photo, template: stock, strictProjectMethod: true })));
  const holds = results.filter(result => result.raster === null).length;
  console.log(`Stock compound replay: ${holds} of ${photos.length} held, ${photos.length - holds} passed; stage deltas ${
    JSON.stringify(runs.map(run => run.outsideMatteStageDeltas))}; ${fetch.mock.calls.length} model calls.`);
  expect(results.map(result => result.confidence.reasons)).toEqual(photos.map(() => []));
  for (const [index, run] of runs.entries()) {
    const marked = index % 2 === 0;
    expect(run).toMatchObject({ tokensUsed: 0, providerCalls: 0, outsideMatteStageDeltas: { pre: 0, post: 0 },
      measurement: { outputWidth: 1000, outputHeight: 1000, outsideMatteMaxDelta: 0, cornerMarkResidual: 0 } });
    expect(run.verdict.doubts.filter(doubt => doubt.gating)).toEqual([]);
    expect(run.program.pre.map(layer => layer.id)).toEqual(marked ? ['remove-corner-marks'] : []);
    expect(run.raster.data).toEqual((results[index]!.raster as Raster).data);
  }
  expect(fetch).not.toHaveBeenCalled();
}, 240_000);

it('still holds a photo with an ambiguous mark on the same reason as before', async () => {
  // Two corner marks under a single-mark selection cannot be bound to one of them.
  const single: RoleProgram = { ...stock, pre: [{ ...stock.pre[0]!,
    where: { union: [{ role: 'corner-marks', selection: 'one' }, { role: 'learned-brand-marks' }] } }] };
  const photo = shopPhoto(3, [bottomRight, topLeft]);
  const run = await runRoleProgramPhoto({ photoId: 'ambiguous', ...photo, template: single, strictProjectMethod: true });
  expect(run.verdict.doubts.filter(doubt => doubt.gating).map(doubt => doubt.note))
    .toContain('The saved edit cannot be safely bound to "corner-marks" on this photo.');
  const held = await prepareProjectRoleSample(single, { photoId: 'ambiguous', ...photo });
  expect(held).toMatchObject({ raster: null, confidence: { tier: 'escalate', reasons: ['required-role-missing'] } });
}, 120_000);

it.each([0, 1])('still holds photo %i when the pre layer writes one pixel outside its matte', async index => {
  const ports = bleedingPorts();
  const result = await prepareProjectRoleSample(stock, { photoId: `bleed-${index}`, ...photos[index]!, ports });
  expect(result).toMatchObject({ raster: null, confidence: { tier: 'escalate', reasons: ['outside-matte-delta'] } });
  const run = await runRoleProgramPhoto({ photoId: 'bleed', ...photos[index]!, ports, template: stock, strictProjectMethod: true });
  expect(run.outsideMatteStageDeltas).toEqual({ pre: 1, post: 0 });
}, 120_000);

it('still holds a required clean-up layer whose roles are absent', async () => {
  const required: RoleProgram = { ...stock, pre: [{ ...stock.pre[0]!, optional: false }] };
  const held = await prepareProjectRoleSample(required, { photoId: 'clean-required', ...photos[1]! });
  expect(held).toMatchObject({ raster: null, confidence: { reasons: ['required-role-missing'] } });
}, 120_000);

it('still holds an optional mark layer when a mark was detected and did not bind to it', async () => {
  // The layer names only learned marks; the photo carries a detected corner mark the layer cannot reach.
  const learnedOnly: RoleProgram = { ...stock, pre: [{ ...stock.pre[0]!, where: { role: 'learned-brand-marks' } }] };
  const run = await runRoleProgramPhoto({ photoId: 'unbound-mark', ...photos[0]!, template: learnedOnly, strictProjectMethod: true });
  expect(run.verdict.doubts.filter(doubt => doubt.gating).map(doubt => doubt.note))
    .toContain('The saved edit cannot be safely bound to "remove-corner-marks" on this photo.');
  const held = await prepareProjectRoleSample(learnedOnly, { photoId: 'unbound-mark', ...photos[0]! });
  expect(held).toMatchObject({ raster: null, confidence: { tier: 'escalate', reasons: ['required-role-missing'] } });
  // On a clean photo the same layer is a clean no-op.
  const clean = await prepareProjectRoleSample(learnedOnly, { photoId: 'clean', ...photos[1]! });
  expect(clean.confidence.reasons).toEqual([]);
}, 120_000);
