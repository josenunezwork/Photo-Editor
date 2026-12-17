import type { LayerEffectMeasurement } from '@/lib/automation/generalImage/measuredVerification';
import type { CandidateRankerFn, Doubt, Raster, ResolvedMatte, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';
import { buildCandidateContactSheet } from '@/lib/automation/generalImage/reviewContract';
import type { RemovalDraftDefectWitness } from '@/lib/automation/generalImage/sources/removalFloorTrigger';

/**
 * A reviewer claim that a removed target is still there, checked against the measurements before it may fail a draft.
 *
 * Live 2026-12-10 (a corner logo removed cleanly, 0 pixels changed outside the matte, witness clean): the critic twice
 * failed the draft with "still shows the full ... logo" (once as an `intent` finding, once as `edit-effect`), apparently
 * reading the before panel. One run gave up as cannot-meet, the other spent a paid call before accepting. The check
 * runs only when the measurements contradict the claim, and then asks one relative, order-balanced question on the
 * target alone; the finding is dropped only when both orders say the draft no longer shows the target.
 */

/** Wording of a finding that says the target was left in place, as opposed to a seam, smear or ghost of it. */
const STILL_PRESENT_NOTE = /\b(?:still (?:shows?|showing|visible|present|there|in place|in the|appears?|contains?|has)|remains? (?:fully |clearly )?(?:visible|present|in place)|(?:was|were|is|are|has|have) not (?:been )?(?:removed|applied|erased)|unchanged|untouched)\b/iu;
/** A note naming a partial leftover keeps today's path: the check is for "the target is there", not "a trace is". */
const PARTIAL_LEFTOVER_NOTE = /\b(?:ghost|faint|trace|residue|residual|outline|halo|smudge|smear|partially|partial|remnant|shadow|edge of)\b/iu;
/** Share of the target matte that must have changed for the measurement to contradict "the target is still there". */
export const CLAIM_CHECK_MIN_CHANGED_FRACTION = 0.5;

/** A gating review finding on a layer that says the target was not removed at all. */
export function isStillPresentClaim(doubt: Doubt): boolean {
  return doubt.from === 'review' && doubt.gating
    && (doubt.primitive === 'intent' || doubt.primitive === 'edit-effect')
    && STILL_PRESENT_NOTE.test(doubt.note) && !PARTIAL_LEFTOVER_NOTE.test(doubt.note);
}

/**
 * Whether the measurements contradict a still-present claim on a removal layer: the removal witness reads clean
 * (no defect kind, no advisory local hotspot such as a small retained object) AND most of the target matte changed.
 * Either alone is not enough: an untouched target can leave a clean witness, and a large change can leave a ghost.
 */
export function measurementsContradictStillPresent(
  witness: RemovalDraftDefectWitness | null | undefined,
  effect: LayerEffectMeasurement | null | undefined,
): boolean {
  if (!witness || witness.defect || witness.kinds.length > 0 || (witness.localHotspots?.length ?? 0) > 0) return false;
  return Boolean(effect && effect.mattePixels > 0 && effect.changedFraction >= CLAIM_CHECK_MIN_CHANGED_FRACTION);
}

/** Centre of the matte's set pixels on the full grid, or null for an empty matte. */
export function matteCentre(matte: ResolvedMatte): Readonly<{ x: number; y: number }> | null {
  const { roi, alpha } = matte;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < roi.height; y += 1) for (let x = 0; x < roi.width; x += 1) {
    if (alpha[y * roi.width + x]! < 128) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : Object.freeze({ x: roi.x + Math.round((x0 + x1) / 2), y: roi.y + Math.round((y0 + y1) / 2) });
}

export interface StillPresentRecheck {
  /** True only when both orders picked the draft over the original and did not reject it. */
  readonly disagrees: boolean;
  readonly calls: number;
}

/**
 * Re-asks a still-present claim once, as two order-balanced pairwise picks on the target alone: a contact sheet of the
 * original, the original and the draft as A/B in both orders, and the 4x difference, centred on the target. The
 * finding is contradicted only when the draft wins both orders and is never rejected; an error, an abort, a split or
 * a rejected draft keeps the claim (today's path).
 */
export async function recheckStillPresentClaim(input: Readonly<{
  before: Raster;
  draft: Raster;
  matte: ResolvedMatte;
  layerId: string;
  /** What the person asked of this layer (its intent sentence, or "Remove the <noun>."). */
  request: string;
  rank: CandidateRankerFn;
  signal: AbortSignal;
}>): Promise<StillPresentRecheck> {
  const { before, draft, matte, layerId, request, rank, signal } = input;
  const centre = matteCentre(matte);
  if (!centre || signal.aborted || before.width !== draft.width || before.height !== draft.height) return { disagrees: false, calls: 0 };
  const intent = `${request.trim()} Pick the tile in which nothing of the removed object is left, and reject any tile that still shows it.`;
  let wins = 0, calls = 0;
  for (const draftFirst of [true, false]) {
    if (signal.aborted) break;
    const candidates = draftFirst
      ? [{ id: 'draft', label: 'A' as const, raster: draft }, { id: 'original', label: 'B' as const, raster: before }]
      : [{ id: 'original', label: 'A' as const, raster: before }, { id: 'draft', label: 'B' as const, raster: draft }];
    const expected = draftFirst ? 'A' : 'B';
    const other = draftFirst ? 'B' : 'A';
    const sheet = buildCandidateContactSheet({ before, matte, candidates, disagreementAt: centre });
    calls += 1;
    try {
      const decision = await rank({
        layerId, intent, contactSheet: sheet.sheet, cropNormRect: sheet.cropNormRect, pairwise: true,
        candidates: candidates.map(({ id, label }) => ({
          candidateId: id, label, sourceKind: 'patch', measuredScore: 0, summary: 'Check whether the removed object is still there.',
        })),
      });
      if (decision?.winner === expected && decision.ranking[0] === expected && decision.ranking[1] === other
        && !decision.rejected?.includes(expected)) wins += 1;
      else break;
    } catch {
      break;
    }
  }
  return { disagrees: wins === 2 && !signal.aborted, calls };
}

/**
 * The review verdict without the contradicted findings. Its state follows what is left: still `partial` while a
 * gating finding remains, else `look` with advisory findings, else `clean`. Unchanged (same object) when none is dropped.
 */
export function withoutContradictedClaims(verdict: Verdict, dropped: ReadonlySet<Doubt>): Verdict {
  if (!dropped.size) return verdict;
  const doubts = verdict.doubts.filter(doubt => !dropped.has(doubt));
  if (doubts.length === verdict.doubts.length) return verdict;
  const state = doubts.some(doubt => doubt.gating) ? verdict.state : doubts.length ? 'look' : 'clean';
  return { ...verdict, state, doubts };
}
