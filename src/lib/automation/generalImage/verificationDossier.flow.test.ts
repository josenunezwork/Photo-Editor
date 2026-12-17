import { expect, it } from 'vitest';
import type { CropPair, Doubt, Layer, ReviewOverview } from '@/lib/automation/generalImage/layerProgramTypes';
import type { ReviewCropPair } from '@/lib/automation/generalImage/criticCoverageKernel';
import { VERIFICATION_DOSSIER_MAX_CHARS } from '@/lib/automation/generalImage/verificationDossier';
import { runLayerProgramFlow, type LayerProgramFlowInput } from '@/automationRuntime/generalImage/layerProgramFlow';
import { createFixture, size } from '@/automationRuntime/generalImage/layerProgramFlow.unionPaid.fixture';

// The verification dossier through the real flow: a SAM-found removal target whose local draft the witness flags, with
// paid calls refused, so the critic reviews the local draft and a repair turn follows on its finding.

const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'lama' } };
const finding: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: { left: 3300, top: 3100, right: 6700, bottom: 4200 },
  from: 'review', gating: true, repairable: true, note: 'A flat brown smear remains where the cable was.' };
const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
  queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'white charging cable', count: 'one' as const } }],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };

type Draft = 'flat' | 'textured';

async function run(draft: Draft) {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  const surround = (i: number) => 120 + (i * 7) % 31;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const tone = surround(i);
    f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
  }
  const reviews: { overview: ReviewOverview; crops: readonly CropPair[] }[] = [];
  const repairMattes: (Uint8Array | undefined)[] = [];
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    imageServicesAllowed: false,
    atlas: { ...f.flowInput.atlas, getMarkCore: () => null },
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, unconfirmed: true as const, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [
      { id: 's1', kind: 'object', label: 'cable', reliable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } },
    ] },
    propose: async (context, _raster, _signal, evidence) => {
      if (context.mode === 'plan') return plan;
      if (context.mode === 'repair') repairMattes.push(evidence?.matteAlpha);
      return { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' };
    },
    review: async (overview, crops) => {
      reviews.push({ overview, crops });
      return draft === 'flat' ? { state: 'partial', doubts: [finding] } : { state: 'clean', doubts: [] };
    },
    runSource: (_operation, crop) => {
      const data = crop.data.slice();
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (!mask[at]) continue;
        const tone = surround(at);
        data.set(draft === 'textured' ? [tone, tone + 3, tone - 5, 255] : [92, 70, 50, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  };
  await runLayerProgramFlow(input);
  return { reviews, repairMattes, mask };
}

const dossierLines = (overview: ReviewOverview) => {
  const lines = overview.measurements ?? [];
  const start = lines.findIndex(line => line.startsWith('Verification dossier'));
  return start < 0 ? [] : lines.slice(start);
};

it('a flagged removal draft carries the verification dossier into the review measurements, within the budget', async () => {
  const { reviews } = await run('flat');
  expect(reviews.length).toBeGreaterThan(0);
  const lines = dossierLines(reviews[0]!.overview);
  console.log(`[dossier] ${lines.join(' | ')}`);
  expect(lines[0]).toMatch(/^Verification dossier \(device evidence, not a verdict/u);
  expect(lines.some(line => /^\[s1\] Removal witness flagged \(/u.test(line))).toBe(true);
  expect(lines.some(line => line.includes('seam/halo: seam step'))).toBe(true);
  expect(lines.join('\n').length).toBeLessThanOrEqual(VERIFICATION_DOSSIER_MAX_CHARS);
});

it('a removal review gets the 4x difference crop (cut to at most 341 px) and a crop seeded from the witness hotspot', async () => {
  const { reviews } = await run('flat');
  const crops = reviews[0]!.crops as readonly ReviewCropPair[];
  console.log(`[crops] ${crops.map(crop => `${crop.id}${crop.hotspot ? '(hotspot)' : ''}${crop.difference ? '(diff)' : ''}`).join(' ')}`);
  expect(crops.some(crop => crop.hotspot)).toBe(true);
  const diff = crops.filter(crop => crop.difference);
  expect(diff).toHaveLength(1);
  expect(diff[0]!.id).toMatch(/-diff$/u);
  expect(diff[0]!.roi.width).toBeLessThanOrEqual(341);
});

it('a clean removal draft adds no dossier line', async () => {
  const { reviews } = await run('textured');
  expect(reviews.length).toBeGreaterThan(0);
  for (const { overview } of reviews) expect(dossierLines(overview)).toEqual([]);
});

it('the repair turn on the reviewed finding gets the target layer matte on the draft grid', async () => {
  const { repairMattes, mask } = await run('flat');
  expect(repairMattes.length).toBeGreaterThan(0);
  const matte = repairMattes[0];
  expect(matte?.length).toBe(size.width * size.height);
  let inside = 0, overlap = 0;
  for (let i = 0; i < matte!.length; i++) {
    if (!matte![i]) continue;
    inside += 1;
    if (mask[i]) overlap += 1;
  }
  console.log(`[repair-matte] inside=${inside} overlapWithTarget=${overlap} target=${mask.filter(Boolean).length}`);
  expect(inside).toBeGreaterThan(0);
  expect(overlap / mask.filter(Boolean).length).toBeGreaterThan(0.9);
});
