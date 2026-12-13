import { afterEach, expect, it, vi } from 'vitest';
import { createFallbackCataloguePorts, runRoleProgramPhoto, type StagedCataloguePorts } from './catalogueLayerRunner';
import type { Raster, Rgb } from './layerProgramTypes';
import { prepareProjectRoleSample, projectRoleProgram, runProjectRoleMethodPhoto, synthesizeProjectRoleMethod } from './projectMethodSynthesis';
import { buildCatalogueFramingRoleProgram } from './roleProgram';
import type { RoleProgram } from './roleProgramTypes';

const framing = buildCatalogueFramingRoleProgram({ name: 'Shop square', width: 1000, height: 1000, margin: 0.08, removeCornerMarks: true });
/** The commonest shop method: remove a corner mark (pre), frame to a square (reframe), match tone (post). */
const compound: RoleProgram = {
  ...framing,
  templateId: 'shop-compound',
  pre: [{ ...framing.pre[0]!, where: { role: 'corner-marks', selection: 'all' } }],
  post: [{ id: 'tone', kind: 'adjust', intent: 'Darken the product by 0.25 EV.', where: { role: 'subject' },
    node: { type: 'exposure', params: { exposure: -0.25, blackLevel: 0 } } }],
};

type Photo = Readonly<{ source: Raster; subjectMask: Uint8Array; peopleChecked: 'clear' }>;

function shopPhoto(index: number): Photo {
  const width = 420 + (index % 4) * 40;
  const height = 400 + ((index * 3) % 5) * 30;
  const bg: Rgb = [250 - (index % 3), 250 - (index % 2), 251 - (index % 4)];
  const level = 70 + (index % 5) * 4;
  const product: Rgb = [level, level + 20, level + 50];
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([...bg, 255], i * 4);
  const subjectMask = new Uint8Array(width * height);
  const left = Math.round(width * (0.2 + (index % 3) * 0.03));
  const top = Math.round(height * (0.15 + (index % 2) * 0.04));
  const right = left + Math.round(width * 0.48);
  const bottom = top + Math.round(height * 0.6);
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      subjectMask[y * width + x] = 255;
      data.set([...product, 255], (y * width + x) * 4);
    }
  }
  const badge: Rgb = [20 + index * 3, 40, 120];
  for (let y = Math.round(height * 0.88); y < Math.round(height * 0.96); y++) {
    for (let x = Math.round(width * 0.78); x < Math.round(width * 0.96); x++) data.set([...badge, 255], (y * width + x) * 4);
  }
  return { source: { width, height, data }, subjectMask, peopleChecked: 'clear' };
}

const photos = Array.from({ length: 10 }, (_, index) => shopPhoto(index));

async function approvedCompound() {
  // Samples span the darkest and lightest product of the set, as a person would pick them.
  const approvals = await Promise.all([0, 2, 4].map(index =>
    prepareProjectRoleSample(compound, { photoId: `sample-${index}`, ...photos[index]! })));
  expect(approvals.map(item => item.confidence.reasons)).toEqual([[], [], []]);
  const method = await synthesizeProjectRoleMethod(compound, approvals);
  if (!method) throw new Error('The compound method was refused.');
  return method;
}

/** A port that reports a one-pixel write outside the matte of one stage. */
function bleedingPorts(stage: 'pre' | 'post'): StagedCataloguePorts {
  const defaults = createFallbackCataloguePorts();
  const bleed = (raster: Raster): Raster => {
    const data = raster.data.slice();
    const p = (2 * raster.width + 2) * 4;
    data[p] = data[p]! > 128 ? data[p]! - 1 : data[p]! + 1;
    return { ...raster, data };
  };
  return { ...defaults, renderStages: async (...args) => {
    const staged = await defaults.renderStages!(...args);
    return stage === 'pre'
      ? { ...staged, preReframe: bleed(staged.preReframe!) }
      : { ...staged, raster: bleed(staged.raster) };
  } };
}

afterEach(() => vi.unstubAllGlobals());

it('approves the corner-mark, square-frame and tone method and replays it over 10 photos with no model calls', async () => {
  const fetch = vi.fn(() => { throw new Error('no network'); });
  vi.stubGlobal('fetch', fetch);
  expect(projectRoleProgram(compound)).not.toBeNull();
  const method = await approvedCompound();
  const results = await Promise.all(photos.map((photo, index) =>
    runProjectRoleMethodPhoto(method, { photoId: `photo-${index}`, ...photo })));
  for (const result of results) {
    expect(result.confidence.reasons).toEqual([]);
    expect(result.raster).toMatchObject({ width: 1000, height: 1000 });
  }
  // No 'outside-matte-delta' above means max(pre, post) was 0 on every photo; two photos show the reported pair.
  for (const index of [1, 9]) {
    const run = await runRoleProgramPhoto({ photoId: `photo-${index}`, ...photos[index]!, template: compound, strictProjectMethod: true });
    expect(run).toMatchObject({ tokensUsed: 0, providerCalls: 0, outsideMatteStageDeltas: { pre: 0, post: 0 },
      measurement: { outputWidth: 1000, outputHeight: 1000, outsideMatteMaxDelta: 0, cornerMarkResidual: 0 } });
    expect(run.raster.data).toEqual((results[index]!.raster as Raster).data);
  }
  expect(fetch).not.toHaveBeenCalled();
  console.log(`Compound method: 10 photos at 1000x1000, pre and post exterior deltas 0, ${fetch.mock.calls.length} model calls.`);
}, 240_000);

it.each(['pre', 'post'] as const)('holds a photo whose %s layer writes one pixel outside its matte', async stage => {
  const method = await approvedCompound();
  const ports = bleedingPorts(stage);
  const result = await runProjectRoleMethodPhoto(method, { photoId: `bleed-${stage}`, ...photos[4]!, ports });
  expect(result).toMatchObject({ raster: null, confidence: { tier: 'escalate', reasons: ['outside-matte-delta'] } });
  const run = await runRoleProgramPhoto({ photoId: stage, ...photos[4]!, ports, template: compound, strictProjectMethod: true });
  expect(run.outsideMatteStageDeltas).toEqual(stage === 'pre' ? { pre: 1, post: 0 } : { pre: 0, post: 1 });
  console.log(`Compound ${stage} bleed: held with outside-matte-delta, stage deltas ${JSON.stringify(run.outsideMatteStageDeltas)}.`);
}, 120_000);

it('holds a compound method when the port cannot report its stages', async () => {
  const method = await approvedCompound();
  const { renderStages: _unused, ...ports } = createFallbackCataloguePorts() as StagedCataloguePorts;
  const result = await runProjectRoleMethodPhoto(method, { photoId: 'unstaged', ...photos[5]!, ports });
  expect(result).toMatchObject({ raster: null, confidence: { reasons: ['outside-matte-delta'] } });
}, 120_000);

it('still refuses post layers without a frame; carries a set-median tone policy', () => {
  expect(projectRoleProgram({ ...compound, reframe: null })).toBeNull();
  expect(projectRoleProgram({ ...compound, policies: { ...compound.policies, toneSync: 'set-median' } })).not.toBeNull();
  expect(projectRoleProgram({ ...compound, post: [] })).not.toBeNull();
  expect(projectRoleProgram({ ...compound, pre: [] })).not.toBeNull();
});
