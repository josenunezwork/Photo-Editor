import type { RemovalDraftSignalVector } from '@/lib/automation/generalImage/sources/removalDraftSignals';

/** One removal draft as the match-ring seam veto reads it: only $0 measurements the competition already makes. */
export interface TailVetoDraft {
  readonly id: string;
  /** Text after the last colon of the candidate id, for example `match-ring` or `donor`. */
  readonly route: string;
  readonly hardChecks: boolean;
  /** The physical ranking's penalty (lower is better); null when the path does not record it. */
  readonly physicalPenalty: number | null;
  readonly signals: Pick<RemovalDraftSignalVector, 'seam'>;
}

/** Seam step (levels) at which a match-ring fill no longer meets its surround. */
export const MATCH_RING_SEAM_VETO = 15;
/** A replacement must have at most this share of the vetoed draft's seam. */
export const MATCH_RING_SEAM_REPLACEMENT_SHARE = 0.5;

/**
 * Study rule R1 of q1-tailveto (offline only; not wired into the competition). When the chosen draft is a match-ring
 * fill whose boundary seam is at least 15 levels and another hardChecks draft has at most half that seam, returns the
 * replacement with the lowest physical penalty (list order breaks ties and stands in for a missing penalty).
 * Returns null when the rule does not fire, so the chosen draft stays.
 */
export function matchRingSeamVeto(chosen: TailVetoDraft, drafts: readonly TailVetoDraft[]): TailVetoDraft | null {
  if (chosen.route !== 'match-ring' || chosen.signals.seam < MATCH_RING_SEAM_VETO) return null;
  let replacement = null as TailVetoDraft | null;
  for (const draft of drafts) {
    if (draft === chosen || draft.id === chosen.id || !draft.hardChecks) continue;
    if (draft.signals.seam > MATCH_RING_SEAM_REPLACEMENT_SHARE * chosen.signals.seam) continue;
    const penalty = draft.physicalPenalty ?? Number.POSITIVE_INFINITY;
    if (!replacement || penalty < (replacement.physicalPenalty ?? Number.POSITIVE_INFINITY)) replacement = draft;
  }
  return replacement;
}
