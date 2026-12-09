// The verification dossier on a paid removal draft: the critic reading the paid draft gets the removal witness and the
// 4x difference view (and any hotspot crop), read on the footprint the paid comparison used. Synthetic pixels only.
import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import * as removalFloorTrigger from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import type { ReviewCropPair } from '@/lib/automation/generalImage/criticCoverageKernel';
import type { CropPair, DeltaReviewRequest, Doubt, Layer, ReviewOverview, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';
import { buildRepairFindingEvidence, runDeltaReview } from './generalImageProgramTask';
import { runLayerProgramFlow, type LayerProgramFlowInput, type LayerProgramFlowOutcome } from './layerProgramFlow';
import { createFixture, size } from './layerProgramFlow.unionPaid.fixture';

// The removal matte `s1` is rect(32, 30, 32, 10) on a 96 x 96 photo; the cable under it is dark.
const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
const plan = { kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [removal],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };
const finding: Doubt = { layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, repairable: true,
  note: 'cable left as flat brown silhouette' };
const textured = (i: number) => 120 + (i * 7) % 31;
// The planted ghost: the cable's outline left faintly inside the matte by the paid patch (columns 36..59, rows 33..36).
const GHOST = { x: 36, y: 33, width: 24, height: 4 };
const inGhost = (at: number) => {
  const x = at % size.width, y = Math.floor(at / size.width);
  return x >= GHOST.x && y >= GHOST.y && x < GHOST.x + GHOST.width && y < GHOST.y + GHOST.height;
};
afterEach(() => { vi.restoreAllMocks(); });

// The reframed-draft test plants one advisory hotspot on the ghost (working grid), as a seam-local read would; every other
// test reads the real witness.
const planted = vi.hoisted(() => ({ hotspot: null as null | { x: number; y: number; width: number; height: number } }));
vi.mock('@/lib/automation/generalImage/sources/removalFloorTrigger', async importOriginal => {
  const actual = await importOriginal<typeof removalFloorTrigger>();
  return {
    ...actual,
    measureRemovalDraftDefects: (...args: Parameters<typeof actual.measureRemovalDraftDefects>) => {
      const witness = actual.measureRemovalDraftDefects(...args);
      if (!planted.hotspot || args[1]?.advisory !== true) return witness;
      return { ...witness, localHotspots: [...(witness.localHotspots ?? []),
        { kind: 'seam-local' as const, box: planted.hotspot, score: 0.9, threshold: 0.3, advisory: true }] };
    },
  };
});

type Review = Readonly<{ overview: ReviewOverview; crops: readonly CropPair[]; paid: boolean; delta?: DeltaReviewRequest; instructions?: string }>;

async function runPaid(paidDraft: 'ghost' | 'clean', feasibility: 'off' | 'production' = 'off') {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const tone = textured(i);
    f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
  }
  // The paid draft wins its comparison (as live w15-watch's did); the dossier must not change that or anything after it.
  vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({ winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better' });
  const dispatches: unknown[] = [];
  const reviews: Review[] = [];
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [{ id: 's1', kind: 'mark', label: 'cable', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } }] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    // Off: a full review of the paid draft (a delta review of a tracked finding sends no crops). Production: left unset,
    // so the repair review is the delta review the task's default review function sends to the critic.
    ...(feasibility === 'off' ? { repairFindingFeasibility: false } : {}),
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
    // The critic flags the local draft (so the regional paid call runs) and calls the paid draft clean. A delta review
    // goes through the task's runDeltaReview, as the default review function does, to capture what the critic is sent.
    review: async (overview, crops, _intent, _grounding, _unconfirmed, delta) => {
      const paid = dispatches.length > 0;
      if (delta) {
        let instructions = '';
        const verdict: Verdict = await runDeltaReview({ overview, delta, paired: true, layerKinds: {}, proposeReview: async context => {
          instructions = context.instructions;
          return { kind: 'layer-program-review', findings: [], resolutions: delta.affected.map(({ findingId }) => ({ findingId, status: 'resolved' as const })) } as never;
        } });
        reviews.push({ overview, crops, paid, delta, instructions });
        return verdict;
      }
      reviews.push({ overview, crops, paid });
      return paid ? { state: 'clean', doubts: [] } : { state: 'partial', doubts: [finding] };
    },
    runSource: (operation, crop) => {
      const generative = 'generative' in operation;
      if (generative) dispatches.push(operation);
      const data = crop.data.slice();
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (!mask[at]) continue;
        const v = textured(at);
        // Both drafts continue the surround's texture; the paid one leaves the ghost when asked to.
        data.set(generative && paidDraft === 'ghost' && inGhost(at) ? [62, 66, 58, 255] : generative ? [v + 1, v + 4, v - 4, 255] : [v, v + 3, v - 5, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  };
  const outcome = await runLayerProgramFlow(input);
  return { outcome, reviews, dispatches };
}

const dossierLines = (overview: ReviewOverview) => {
  const lines = overview.measurements ?? [];
  const start = lines.findIndex(line => line.startsWith('Verification dossier'));
  return start < 0 ? [] : lines.slice(start);
};
const paidReview = (reviews: readonly Review[]) => {
  const review = reviews.find(item => item.paid);
  expect(review, `reviews ${reviews.map(item => item.paid).join()}`).toBeDefined();
  return review!;
};
const verdictOf = (outcome: LayerProgramFlowOutcome) => 'verdict' in outcome ? outcome.verdict : undefined;
const outcomeSummary = (outcome: LayerProgramFlowOutcome) => JSON.stringify({ status: outcome.status,
  state: verdictOf(outcome)?.state, doubts: verdictOf(outcome)?.doubts, attempts: outcome.program?.attempts.map(a => `${a.rung}/${a.outcome}/${a.reason ?? ''}`) });
/** A stable digest of what the critic received for one review: the overview text and every crop's ids, boxes and pixels. */
const payloadDigest = ({ overview, crops }: Review) => {
  const hash = createHash('sha256');
  const bytes = (value: unknown): unknown => value instanceof Uint8Array || value instanceof Uint8ClampedArray
    ? createHash('sha256').update(value).digest('hex') : value;
  const plain = (value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value;
    if (value instanceof Uint8Array || value instanceof Uint8ClampedArray) return bytes(value);
    if (Array.isArray(value)) return value.map(plain);
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, plain(item)]));
  };
  hash.update(JSON.stringify(plain({ overview, crops })));
  return hash.digest('hex');
};

it('a paid removal draft with a ghost inside the matte gets a dossier witness line and the 4x difference view', async () => {
  const { reviews, dispatches, outcome } = await runPaid('ghost');
  expect(dispatches).toHaveLength(1);
  const review = paidReview(reviews);
  const lines = dossierLines(review.overview);
  const crops = review.crops as readonly ReviewCropPair[];
  console.log(`[paid-dossier] ${lines.join(' | ')}`);
  console.log(`[paid-crops] ${crops.map(crop => `${crop.id}${crop.hotspot ? '(hotspot)' : ''}${crop.difference ? '(diff)' : ''}`).join(' ')}`);
  console.log(`[paid-dossier-bytes] lines=${lines.length} chars=${lines.join('\n').length}`);
  expect(lines[0]).toMatch(/^Verification dossier \(device evidence, not a verdict/u);
  expect(lines.some(line => /^\[s1\] Removal witness flagged \(/u.test(line))).toBe(true);
  expect(crops.filter(crop => crop.difference)).toHaveLength(1);
  // Evidence only: the critic's clean call stands, no doubt is added and no further paid call follows.
  expect(verdictOf(outcome)?.state).toBe('clean');
  expect(verdictOf(outcome)?.doubts).toEqual([]);
  // The local retry, then the one paid call, and nothing after it. The finding has no box, so the retry runs as the
  // plain whole-layer host step and its measured check rolls it back (it no longer stops at the scoped fallback).
  expect(outcomeSummary(outcome)).toBe(JSON.stringify({ status: 'completed', state: 'clean', doubts: [], attempts: [
    'host:retry-source:inpaint:lama/superseded/The repair leaves the same pixels at full size.', 'source:generative/applied/'] }));
});

it('a clean paid removal draft gets no dossier, and the critic receives the same payload as main', async () => {
  const { reviews, dispatches, outcome } = await runPaid('clean');
  expect(dispatches).toHaveLength(1);
  const review = paidReview(reviews);
  const crops = review.crops as readonly ReviewCropPair[];
  expect(dossierLines(review.overview)).toEqual([]);
  expect(crops.some(crop => crop.hotspot || crop.difference)).toBe(false);
  const digest = payloadDigest(review);
  console.log(`[clean-paid-payload] ${digest} ${outcomeSummary(outcome)}`);
  // Captured on main (f1aa56cb9) with this fixture.
  expect(digest).toBe('d0f9a84feb238eeedd2729a235a182e115393016c2f0ae0b1b2d5fc66c38acbb');
});

it('the repair note on a ghosted paid draft keeps the dossier witness within 400 characters', async () => {
  const { reviews } = await runPaid('ghost');
  const review = paidReview(reviews);
  const measurements = review.overview.measurements ?? [];
  const note = 'Slight smudged, blotchy texture where the plug was removed; the old cable outline still shows along the top edge.';
  // On the 96 px fixture any padded finding box passes a quarter of the frame; the draft is read on a 200 px canvas.
  const canvas = (raster: typeof review.overview.before) => {
    const data = new Uint8Array(200 * 200 * 4).fill(128);
    for (let y = 0; y < raster.height; y++) data.set(raster.data.subarray(y * raster.width * 4, (y + 1) * raster.width * 4), y * 200 * 4);
    return { width: 200, height: 200, data };
  };
  const evidence = buildRepairFindingEvidence({
    doubt: { layerId: 's1', box: { left: 1800, top: 1650, right: 3000, bottom: 1850 }, note },
    before: canvas(review.overview.before), after: canvas(review.overview.after), measurements,
  });
  expect(evidence).not.toBeNull();
  console.log(`[paid-repair-note] ${evidence!.note.length} ${evidence!.note}`);
  expect(evidence!.note.length).toBeLessThanOrEqual(400);
  expect(evidence!.note).toMatch(/\[s1\] (?:Removal witness|Witness hotspot) /u);
});

it('the repair review of a ghosted paid draft at the production feasibility setting sends the critic the dossier witness', async () => {
  const { reviews, dispatches } = await runPaid('ghost', 'production');
  expect(dispatches).toHaveLength(1);
  const review = paidReview(reviews);
  expect(review.delta, 'the repair review is a delta review').toBeDefined();
  const lines = dossierLines(review.overview);
  const witness = lines.find(line => /^\[s1\] Removal witness flagged \(/u.test(line));
  expect(witness).toBeDefined();
  const instructions = review.instructions!;
  const sent = lines.filter(line => instructions.includes(line));
  console.log(`[delta-dossier-reach] sent ${sent.length}/${lines.length} lines, +${sent.reduce((total, line) => total + 1 + line.length, 0)} chars`);
  expect(instructions).toContain(lines[0]!);
  expect(instructions).toContain(witness!);
  expect(lines.some(line => line.startsWith('[local-removal] ')), lines.join(' | ')).toBe(false);
});

/** A local removal that leaves the ghost, followed by a crop of the right part of the frame; the critic sees the crop. */
async function runReframedRemoval() {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const tone = textured(i);
    f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
  }
  const reviews: Review[] = [];
  const cropPlan = { ...plan, reframe: { kind: 'crop' as const, box: { left: 2500, top: 1500, right: 10_000, bottom: 8500 },
    width: 72, height: 67, margin: 0.06, padding: 'auto' as const } };
  planted.hotspot = GHOST;
  try {
    const outcome = await runLayerProgramFlow({
      ...f.flowInput,
      goal: 'Remove the cable and crop to the right.',
      scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [{ id: 's1', kind: 'mark', label: 'cable', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } }] },
      hasImageServiceCapacity: () => false, imageServicesAllowed: false,
      propose: async context => context.mode === 'plan' ? cropPlan as never
        : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
      review: async (overview, crops) => { reviews.push({ overview, crops, paid: false }); return { state: 'clean', doubts: [] }; },
      runSource: (_operation, crop) => {
        const data = crop.data.slice();
        for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
          const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
          if (!mask[at]) continue;
          const v = textured(at);
          data.set(inGhost(at) ? [62, 66, 58, 255] : [v, v + 3, v - 5, 255], (y * crop.width + x) * 4);
        }
        return { ...crop, data };
      },
    });
    return { outcome, reviews };
  } finally {
    planted.hotspot = null;
  }
}

it('a flagged removal under a crop reframe names its hotspot box on the grid of the draft the critic is shown', async () => {
  const { outcome, reviews } = await runReframedRemoval();
  expect(reviews.length, outcomeSummary(outcome)).toBeGreaterThan(0);
  const { overview, crops } = reviews[0]!;
  const after = overview.after;
  expect([after.width, after.height]).toEqual([72, 67]);
  const lines = dossierLines(overview);
  console.log(`[reframed-dossier] ${lines.join(' | ')}`);
  const spot = lines.map(line => /^\[s1\] Witness hotspot seam-local at (\d+),(\d+),(\d+),(\d+) /u.exec(line)).find(Boolean);
  expect(spot, lines.join(' | ')).toBeDefined();
  const [left, top, right, bottom] = spot!.slice(1).map(Number) as [number, number, number, number];
  const box = { x0: left / 10_000 * after.width, y0: top / 10_000 * after.height, x1: right / 10_000 * after.width, y1: bottom / 10_000 * after.height };
  // The ghost's dark pixels in the reviewed draft all lie inside the named box (on the working grid they would not).
  let ghost = 0, outside = 0;
  for (let y = 0; y < after.height; y++) for (let x = 0; x < after.width; x++) {
    if (after.data[(y * after.width + x) * 4]! >= 90) continue;
    ghost += 1;
    if (x + 0.5 < box.x0 - 1 || x + 0.5 > box.x1 + 1 || y + 0.5 < box.y0 - 1 || y + 0.5 > box.y1 + 1) outside += 1;
  }
  console.log(`[reframed-hotspot] box ${left},${top},${right},${bottom} ghost=${ghost} outside=${outside}`);
  expect(ghost).toBeGreaterThan(0);
  expect(outside).toBe(0);
  // The removal crop on a reframed (unpaired) review is not cut to the difference window and carries no difference.
  expect((crops as readonly ReviewCropPair[]).some(crop => crop.difference || crop.id.endsWith('-diff'))).toBe(false);
});
