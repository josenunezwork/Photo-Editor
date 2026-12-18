/**
 * Turns a person's repeated choices into a default. Pure: reads a project context record, returns a short list of
 * adjustments. It can only relax to an override kind the person is already offered, or ask for a check first; it
 * never invents a new action.
 */
import { contextWhySentence } from './contextWhyCopy';
import type {
  ContextHoldReason, ContextOutcomeKind, ContextWhyV1, PhotoContextV1, ProjectContextReasonV1, ProjectContextV1,
} from './contextTypes';

/** The override kinds a person is already offered for a hold (`ProjectMethodReviewOverride`). */
export type ProjectAdjustmentOutcome = 'keep-size' | 'smaller-result' | 'margin-text-leave-out';

export interface ProjectAdjustmentV1 {
  readonly version: 1;
  readonly reason: ContextHoldReason;
  /** `relax` applies the person's repeated override; `check-first` holds the photo for a look. */
  readonly kind: 'relax' | 'check-first';
  /** The override to apply; absent for `check-first`. */
  readonly override?: ProjectAdjustmentOutcome;
  readonly why: ContextWhyV1;
}

/** The same outcome must have been chosen on at least this many photos (one per decision) before it becomes a default. */
export const MIN_PHOTOS_TO_RELAX = 3;
/** ...and the reason must have shown up in at least this many separate runs, so one batch alone never decides. */
export const MIN_RUNS_TO_RELAX = 2;
/** This many photos released for a reason and later fixed by hand or in Ask make the reason check-first. */
export const MIN_FIXES_TO_TIGHTEN = 2;

/** Reasons that are never adjusted, whatever the counts: people, logos, marks and print changes, and anything unrecognised. */
export const DENIED_ADJUSTMENT_REASONS: ReadonlySet<string> = new Set([
  'person-or-animal', 'logo-uncertain', 'mark-overlap', 'product-print-changed', 'unknown',
]);

/** Which hold reason offers which override. Nothing else can be relaxed. */
export const RELAXABLE: Readonly<Partial<Record<ContextHoldReason, readonly ProjectAdjustmentOutcome[]>>> = {
  'source-enlargement-required': ['keep-size', 'smaller-result'],
  'margin-text': ['margin-text-leave-out'],
};

/** Outcomes that mean a person or Ask corrected a released photo. */
const FIXES: readonly ContextOutcomeKind[] = ['fixed-by-hand', 'fixed-in-ask'];

const tally = (entry: ProjectContextReasonV1, kinds: readonly ContextOutcomeKind[]) =>
  kinds.reduce((sum, kind) => sum + (entry.outcomes[kind] ?? 0), 0);
const total = (entry: ProjectContextReasonV1) => tally(entry, Object.keys(entry.outcomes) as ContextOutcomeKind[]);

function adjustmentsFor(entry: ProjectContextReasonV1): ProjectAdjustmentV1[] {
  if (DENIED_ADJUSTMENT_REASONS.has(entry.reason)) return [];
  const fixes = tally(entry, FIXES);
  if (fixes >= MIN_FIXES_TO_TIGHTEN) {
    const outcome = entry.outcomes['fixed-by-hand'] ? 'fixed-by-hand' : 'fixed-in-ask';
    return [{
      version: 1, reason: entry.reason, kind: 'check-first',
      why: { sentence: contextWhySentence({ outcome, reason: entry.reason, photos: fixes, runs: entry.runs, tighten: true }),
        evidence: { outcome, reason: entry.reason, photos: fixes, runs: entry.runs } },
    }];
  }
  if (entry.runs < MIN_RUNS_TO_RELAX) return [];
  const out: ProjectAdjustmentV1[] = [];
  for (const override of RELAXABLE[entry.reason] ?? []) {
    const n = entry.outcomes[override] ?? 0;
    // Newest choice must be this one, and it must beat everything else combined: a tie or a newer contrary outcome gives nothing.
    if (n < MIN_PHOTOS_TO_RELAX || entry.newest !== override || n <= total(entry) - n) continue;
    out.push({
      version: 1, reason: entry.reason, kind: 'relax', override,
      why: { sentence: contextWhySentence({ outcome: override, reason: entry.reason, photos: n, runs: entry.runs, tighten: false }),
        evidence: { outcome: override, reason: entry.reason, photos: n, runs: entry.runs } },
    });
  }
  return out;
}

/** The adjustments a project's history supports, sorted by reason then override so input order never shows. */
export function inferProjectAdjustments(context: ProjectContextV1): ProjectAdjustmentV1[] {
  const all = context.reasons.flatMap(adjustmentsFor);
  return all.sort((a, b) => (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0)
    || (a.kind === b.kind ? 0 : a.kind === 'check-first' ? -1 : 1)
    || ((a.override ?? '') < (b.override ?? '') ? -1 : (a.override ?? '') > (b.override ?? '') ? 1 : 0));
}

/** At most one adjustment for a photo: the one for its hold (or refusal) reason, check-first before relax. */
export function adjustmentFor(photo: PhotoContextV1, adjustments: readonly ProjectAdjustmentV1[]): ProjectAdjustmentV1 | null {
  const reason = photo.holdReason ?? photo.refusalReason;
  if (!reason || DENIED_ADJUSTMENT_REASONS.has(reason)) return null;
  return adjustments.find(a => a.reason === reason && a.kind === 'check-first')
    ?? adjustments.find(a => a.reason === reason) ?? null;
}
