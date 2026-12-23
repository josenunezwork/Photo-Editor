/**
 * Which results a run puts in its first row and in what order a person walks them. Pure: no randomness, no clock,
 * no window size, no storage. Uses the run's fixed sample untouched, precedes it with up to two results per
 * stated fact about what was done to the photo, and follows it with the spot checks a taught step still needs.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import { recordDigest } from './recordPrimitives';
import { TAUGHT_STEP_TOKEN } from './recordEvents';
import { TAUGHT_STEP_MIN_CLEAN_LOOKS, type ResultEvidenceV1 } from './resultEvidence';
import { SAMPLE_MAX, SAMPLE_MIN, SAMPLE_SHARE, sampleOf, sampleOrder } from './sampleOrder';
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

/** Each result's newest evidence row, by run ordinal. */
function newestRows(rows: readonly ResultEvidenceV1[]): ReadonlyMap<number, ResultEvidenceV1> {
  const latest = new Map<number, ResultEvidenceV1>();
  for (const row of rows) {
    if (row.ordinal === null) continue;
    const held = latest.get(row.ordinal);
    if (!held || rowWins(row, held)) latest.set(row.ordinal, row);
  }
  return latest;
}

/** For each taught step, the results it changed. A step with no digest is left out: no look counts for it. */
export function taughtStepResultsOf(rows: readonly ResultEvidenceV1[]): readonly (readonly number[])[] {
  const out = new Map<string, number[]>();
  for (const [ordinal, row] of newestRows(rows)) {
    for (const { stepId, stepDigest } of row.actedSteps) {
      if (stepDigest === null) continue;
      const key = `${stepId}:${stepDigest}`;
      out.set(key, [...out.get(key) ?? [], ordinal]);
    }
  }
  return [...out.values()];
}

/** The stated reasons each result carries, by run ordinal, read from its newest evidence row. */
export function firstRowFactsOf(rows: readonly ResultEvidenceV1[]): ReadonlyMap<number, readonly FirstRowReason[]> {
  const out = new Map<number, readonly FirstRowReason[]>();
  for (const [ordinal, row] of newestRows(rows)) {
    const reasons = reasonsOfRow(row);
    if (reasons.length > 0) out.set(ordinal, reasons);
  }
  return out;
}

export interface FirstRowEntryV1 {
  readonly ordinal: number;
  /** The reason captioned on the tile, or null for a plain spot check. */
  readonly reason: FirstRowReason | null;
  /** 0-based place among the run's spot checks; null when this result is not one. */
  readonly sampleIndex: number | null;
  /** In the run's sample. False for a spot check planned because a taught step changed it. */
  readonly sampled: boolean;
  /** What `result-looked.shownReasons` stores for a look at this entry: the reason token, then 'spot-check' or 'taught-step'. */
  readonly shownReasons: readonly string[];
}

export interface FirstRowPlanV1 {
  readonly v: 1;
  readonly jobId: string;
  readonly policyDigest: Sha256Hex;
  /** Spot checks planned: `sampleSize(resultOrdinals.length)`, and the ones taught steps need beyond those. */
  readonly sampleSize: number;
  /** Reason entries first, then every spot check not already listed: the sample in its order, then the taught steps'. The row shows the first FIRST_ROW_TILES that are still ready. */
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
    perTaughtStep: TAUGHT_STEP_MIN_CLEAN_LOOKS,
  });
}

export async function firstRowPlan(input: {
  readonly jobId: string;
  /** Every ordinal of the run that has a result (ready, set aside or kept). Person actions never move a result in or out of this list. */
  readonly resultOrdinals: readonly number[];
  readonly facts: ReadonlyMap<number, readonly FirstRowReason[]>;
  /**
   * For each taught step, the results it changed that a look can still count for: ready, or already spot-checked. The
   * plan holds the first TAUGHT_STEP_MIN_CLEAN_LOOKS of each in sample order, so a run that has that many can always
   * earn "Keep N". They stay out of the sample, which no fact about a result may enter.
   */
  readonly taught?: readonly (readonly number[])[];
}): Promise<FirstRowPlanV1> {
  const [sample, order, policyDigest] = await Promise.all([
    sampleOf(input.jobId, input.resultOrdinals),
    sampleOrder(input.jobId, input.resultOrdinals),
    firstRowPolicyDigest(),
  ]);
  const sampled = new Set(sample);
  const checks = new Set(sample);
  for (const changed of input.taught ?? []) {
    const ofStep = new Set(changed);
    for (const ordinal of order.filter(candidate => ofStep.has(candidate)).slice(0, TAUGHT_STEP_MIN_CLEAN_LOOKS)) checks.add(ordinal);
  }
  const checkIndexByOrdinal = new Map([...checks].map((ordinal, index) => [ordinal, index]));
  const checkToken = (ordinal: number) => (sampled.has(ordinal) ? SPOT_CHECK_TOKEN : TAUGHT_STEP_TOKEN);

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
      const sampleIndex = checkIndexByOrdinal.get(ordinal) ?? null;
      walk.push({
        ordinal,
        reason,
        sampleIndex,
        sampled: sampled.has(ordinal),
        shownReasons: sampleIndex === null ? [reason] : [reason, checkToken(ordinal)],
      });
    }
  }

  for (const [ordinal, sampleIndex] of checkIndexByOrdinal) {
    if (taken.has(ordinal)) continue;
    taken.add(ordinal);
    walk.push({
      ordinal,
      reason: null,
      sampleIndex,
      sampled: sampled.has(ordinal),
      shownReasons: [checkToken(ordinal)],
    });
  }

  return {
    v: FIRST_ROW_POLICY_V,
    jobId: input.jobId,
    policyDigest,
    sampleSize: checks.size,
    walk,
  };
}
