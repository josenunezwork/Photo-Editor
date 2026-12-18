/**
 * Which results a run puts in its first row and in what order a person walks them. Pure: no randomness, no clock,
 * no window size, no storage. Uses the run's fixed sample untouched and precedes it with up to two results per
 * stated fact about what was done to the photo.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import { recordDigest } from './recordPrimitives';
import type { ResultEvidenceV1 } from './resultEvidence';
import { SAMPLE_MAX, SAMPLE_MIN, SAMPLE_SHARE, sampleOf, sampleOrder, sampleSize } from './sampleOrder';
import { headroomOf } from './verifierResult';

export const FIRST_ROW_POLICY_V = 1;
/** The captioned first row appears from this many ready results. */
export const FIRST_ROW_MIN_READY = 24;
/** "Look Through the N" appears from this many ready results. */
export const WALK_MIN_READY = 7;
/** Tiles in the first row. Fixed, so the row is the same at every window width. */
export const FIRST_ROW_TILES = 10;
export const FIRST_ROW_REASONS = ['usual-choice', 'logo-removed', 'enlarged', 'just-passed'] as const;
export type FirstRowReason = typeof FIRST_ROW_REASONS[number];
export const SPOT_CHECK_TOKEN = 'spot-check';
export const REASON_PER_KIND_MAX = 2;
export const REASON_COMMON_SHARE = 0.25;
export const JUST_PASSED_HEADROOM = 0.15;

function rowWins(candidate: ResultEvidenceV1, current: ResultEvidenceV1): boolean {
  if (candidate.stage !== current.stage) return candidate.stage === 'full-size';
  return candidate.writtenAt >= current.writtenAt;
}

function reasonsOfRow(row: ResultEvidenceV1): FirstRowReason[] {
  const reasons: FirstRowReason[] = [];
  if (row.appliedFixes.length > 0) reasons.push('usual-choice');
  if (row.verifiers.some(v => v.id === 'logo-residual')) reasons.push('logo-removed');
  if (row.verifiers.some(v => v.id === 'enlargement' && typeof v.value === 'number' && Number.isFinite(v.value) && v.value > 1)) {
    reasons.push('enlarged');
  }
  if (row.verifiers.some(v => {
    if (!v.required || v.status !== 'pass') return false;
    const headroom = headroomOf(v.value, v.limit);
    return headroom !== null && headroom < JUST_PASSED_HEADROOM;
  })) {
    reasons.push('just-passed');
  }
  return reasons;
}

/** The stated reasons each result carries, by run ordinal, read from its newest evidence row. */
export function firstRowFactsOf(rows: readonly ResultEvidenceV1[]): ReadonlyMap<number, readonly FirstRowReason[]> {
  const latest = new Map<number, ResultEvidenceV1>();
  for (const row of rows) {
    if (row.ordinal === null) continue;
    const held = latest.get(row.ordinal);
    if (!held || rowWins(row, held)) latest.set(row.ordinal, row);
  }
  const out = new Map<number, readonly FirstRowReason[]>();
  for (const [ordinal, row] of latest) {
    const reasons = reasonsOfRow(row);
    if (reasons.length > 0) out.set(ordinal, reasons);
  }
  return out;
}

export interface FirstRowEntryV1 {
  readonly ordinal: number;
  /** The reason captioned on the tile, or null for a plain spot check. */
  readonly reason: FirstRowReason | null;
  /** 0-based place in the run's sample order; null when this result is not a spot check. */
  readonly sampleIndex: number | null;
  /** What `result-looked.shownReasons` stores for a look at this entry: the reason token and/or 'spot-check'. */
  readonly shownReasons: readonly string[];
}

export interface FirstRowPlanV1 {
  readonly v: 1;
  readonly jobId: string;
  readonly policyDigest: Sha256Hex;
  /** `sampleSize(resultOrdinals.length)`. */
  readonly sampleSize: number;
  /** Reason entries first, then every spot check not already listed, in sample order. The row shows the first FIRST_ROW_TILES that are still ready. */
  readonly walk: readonly FirstRowEntryV1[];
}

export function firstRowPolicyDigest(): Promise<Sha256Hex> {
  return recordDigest('policy', {
    v: FIRST_ROW_POLICY_V,
    reasons: [...FIRST_ROW_REASONS],
    perKindMax: REASON_PER_KIND_MAX,
    commonShare: REASON_COMMON_SHARE,
    justPassedHeadroom: JUST_PASSED_HEADROOM,
    tiles: FIRST_ROW_TILES,
    sampleMin: SAMPLE_MIN,
    sampleMax: SAMPLE_MAX,
    sampleShare: SAMPLE_SHARE,
  });
}

export async function firstRowPlan(input: {
  readonly jobId: string;
  /** Every ordinal of the run that has a result (ready, set aside or kept). Person actions never move a result in or out of this list. */
  readonly resultOrdinals: readonly number[];
  readonly facts: ReadonlyMap<number, readonly FirstRowReason[]>;
}): Promise<FirstRowPlanV1> {
  const [sample, order, policyDigest] = await Promise.all([
    sampleOf(input.jobId, input.resultOrdinals),
    sampleOrder(input.jobId, input.resultOrdinals),
    firstRowPolicyDigest(),
  ]);
  const sampleIndexByOrdinal = new Map<number, number>();
  sample.forEach((ordinal, index) => {
    sampleIndexByOrdinal.set(ordinal, index);
  });

  const taken = new Set<number>();
  const walk: FirstRowEntryV1[] = [];
  const total = input.resultOrdinals.length;

  for (const reason of FIRST_ROW_REASONS) {
    const carrying = order.filter(ordinal => input.facts.get(ordinal)?.includes(reason) ?? false);
    if (carrying.length > REASON_COMMON_SHARE * total) continue;
    let picked = 0;
    for (const ordinal of carrying) {
      if (picked >= REASON_PER_KIND_MAX) break;
      if (taken.has(ordinal)) continue;
      taken.add(ordinal);
      picked += 1;
      const sampleIndex = sampleIndexByOrdinal.get(ordinal) ?? null;
      walk.push({
        ordinal,
        reason,
        sampleIndex,
        shownReasons: sampleIndex === null ? [reason] : [reason, SPOT_CHECK_TOKEN],
      });
    }
  }

  for (let sampleIndex = 0; sampleIndex < sample.length; sampleIndex += 1) {
    const ordinal = sample[sampleIndex]!;
    if (taken.has(ordinal)) continue;
    taken.add(ordinal);
    walk.push({
      ordinal,
      reason: null,
      sampleIndex,
      shownReasons: [SPOT_CHECK_TOKEN],
    });
  }

  return {
    v: FIRST_ROW_POLICY_V,
    jobId: input.jobId,
    policyDigest,
    sampleSize: sampleSize(total),
    walk,
  };
}
