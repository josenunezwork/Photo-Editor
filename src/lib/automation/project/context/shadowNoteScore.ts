/**
 * Scores shadow notes against what the person then did. Pure: a note says what the project's history would have done
 * to a held photo; this joins it to the person's later decision on the same job and ordinal and counts agreement.
 * No thresholds and nothing here decides output; it only counts.
 */
import type { ContextHoldReason, ContextNoteV1, ContextOutcomeKind } from './contextTypes';

/** A note and when it was recorded (epoch ms). Without `recordedAt` no decision can be shown to follow it. */
export interface ScoredNoteInput extends ContextNoteV1 {
  readonly recordedAt?: number;
}

/** A decision as `readProjectContextEvents` returns it, plus the photo's document ref when the source has one. */
export interface ScoredDecisionInput {
  readonly jobId: string;
  readonly ordinal: number;
  readonly outcome: ContextOutcomeKind;
  readonly at: number;
  readonly documentRefId?: string;
}

export interface ShadowScoreCounts {
  readonly notes: number;
  /** `wouldApply !== 'none'`. */
  readonly fired: number;
  /** Fired and the person chose that outcome. */
  readonly agreed: number;
  /** Fired and the person chose another outcome. */
  readonly contrary: number;
  /** No decision after the note (or an ambiguous one). Counts fired and unfired notes. */
  readonly undecided: number;
  /** Did not fire and the person chose an outcome. */
  readonly missed: number;
  /** Did not fire and the person has not decided. */
  readonly quietUndecided: number;
  /** agreed / (agreed + contrary); null when neither happened. */
  readonly precision: number | null;
}

export interface ShadowScore {
  readonly total: ShadowScoreCounts;
  readonly byHoldReason: Readonly<Record<string, ShadowScoreCounts>>;
  readonly byWouldApply: Readonly<Record<string, ShadowScoreCounts>>;
  /** Notes whose matching decisions named different photos; counted undecided, never agreed. */
  readonly ambiguous: number;
}

interface Tally { notes: number; fired: number; agreed: number; contrary: number; undecided: number; missed: number; quietUndecided: number }
const blank = (): Tally => ({ notes: 0, fired: 0, agreed: 0, contrary: 0, undecided: 0, missed: 0, quietUndecided: 0 });

const seal = (t: Tally): ShadowScoreCounts => ({
  ...t, precision: t.agreed + t.contrary === 0 ? null : t.agreed / (t.agreed + t.contrary),
});

const joinKey = (jobId: string, ordinal: number) => JSON.stringify([jobId, ordinal]);

type Verdict = 'agreed' | 'contrary' | 'undecided' | 'missed' | 'quiet';

export function scoreShadowNotes(notes: readonly ScoredNoteInput[], events: readonly ScoredDecisionInput[]): ShadowScore {
  const byPhoto = new Map<string, ScoredDecisionInput[]>();
  for (const event of events) {
    const key = joinKey(event.jobId, event.ordinal);
    const list = byPhoto.get(key);
    if (list) list.push(event); else byPhoto.set(key, [event]);
  }
  const total = blank();
  const reasons = new Map<ContextHoldReason, Tally>();
  const applies = new Map<string, Tally>();
  let ambiguous = 0;
  const bump = (map: Map<string, Tally>, key: string): Tally => {
    let t = map.get(key);
    if (!t) { t = blank(); map.set(key, t); }
    return t;
  };

  for (const note of notes) {
    const fired = note.wouldApply !== 'none';
    // Only decisions strictly later than the note count; a note with no time has nothing provably after it.
    const later = typeof note.recordedAt === 'number'
      ? (byPhoto.get(joinKey(note.jobId, note.ordinal)) ?? []).filter(e => e.at > (note.recordedAt as number))
      : [];
    const refs = new Set(later.map(e => e.documentRefId).filter((r): r is string => typeof r === 'string'));
    const isAmbiguous = refs.size > 1;
    if (isAmbiguous) ambiguous++;
    const latest = isAmbiguous ? undefined : later.reduce<ScoredDecisionInput | undefined>(
      (best, e) => (!best || e.at > best.at ? e : best), undefined);

    let verdict: Verdict;
    if (!latest) verdict = fired ? 'undecided' : 'quiet';
    else if (!fired) verdict = 'missed';
    else verdict = latest.outcome === note.wouldApply ? 'agreed' : 'contrary';

    for (const t of [total, bump(reasons as Map<string, Tally>, note.holdReason), bump(applies, note.wouldApply)]) {
      t.notes++;
      if (fired) t.fired++;
      if (verdict === 'agreed') t.agreed++;
      else if (verdict === 'contrary') t.contrary++;
      else if (verdict === 'missed') t.missed++;
      else if (verdict === 'quiet') t.quietUndecided++;
      if (verdict === 'undecided' || verdict === 'quiet') t.undecided++;
    }
  }
  const sealed = (map: Map<string, Tally>) => Object.fromEntries(
    [...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, t]) => [k, seal(t)]));
  return { total: seal(total), byHoldReason: sealed(reasons as Map<string, Tally>), byWouldApply: sealed(applies), ambiguous };
}
