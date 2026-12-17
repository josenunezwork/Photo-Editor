/**
 * Pure: whether Ask can say what the person chose before for photos held for the same reason as this one, and the
 * line it says. Read-only and suggestive; nothing here decides output.
 */
import { CONTEXT_OUTCOME_KINDS, type ContextNoteV1, type ContextOutcomeKind, type ProjectContextV1 } from '@/lib/automation/project/context/contextTypes';
import { reasonPhrase } from '@/lib/automation/project/context/contextWhyCopy';
import {
  DENIED_ADJUSTMENT_REASONS, MIN_PHOTOS_TO_RELAX, MIN_RUNS_TO_RELAX, type ProjectAdjustmentV1,
} from '@/lib/automation/project/context/projectInference';
import { ASK_PROJECT_EARLIER_COPY } from './askProjectEarlierCopy';

/** The project needs at least this many decisions for the reason (the same bar `projectInference` relaxes at)... */
export const ASK_EARLIER_MIN_DECISIONS = MIN_PHOTOS_TO_RELAX;
/** ...across at least this many runs, so one batch alone never speaks for the project. */
export const ASK_EARLIER_MIN_RUNS = MIN_RUNS_TO_RELAX;

export interface AskProjectEarlierInput {
  /** This photo's note from its newest Method run; null when it was not held there. */
  readonly photoNote: ContextNoteV1 | null;
  readonly context: ProjectContextV1;
  readonly adjustments: readonly ProjectAdjustmentV1[];
}

/** The outcome most decisions chose; a tie goes to the newest decision when it is one of the tied, else nothing. */
function topOutcome(outcomes: Readonly<Partial<Record<ContextOutcomeKind, number>>>, newest: ContextOutcomeKind): ContextOutcomeKind | null {
  let best = 0;
  let tied: ContextOutcomeKind[] = [];
  for (const kind of CONTEXT_OUTCOME_KINDS) {
    const n = outcomes[kind] ?? 0;
    if (n > best) { best = n; tied = [kind]; } else if (n === best && n > 0) tied.push(kind);
  }
  if (tied.length === 1) return tied[0]!;
  return tied.includes(newest) ? newest : null;
}

/**
 * One line, or null. A line shows only when this photo was held in its newest run for reason R, R is not a reason that
 * is never adjusted (people, logos, marks, print changes, unknown), the project has at least 3 decisions for R across
 * at least 2 runs, and one named choice is more than half of those decisions. Counts are decisions against decisions.
 */
export function askProjectEarlierLine({ photoNote, context, adjustments }: AskProjectEarlierInput): string | null {
  if (!photoNote) return null;
  const reason = photoNote.holdReason;
  if (DENIED_ADJUSTMENT_REASONS.has(reason)) return null;
  const entry = context.reasons.find(candidate => candidate.reason === reason);
  if (!entry) return null;
  const decisions = CONTEXT_OUTCOME_KINDS.reduce((sum, kind) => sum + (entry.outcomes[kind] ?? 0), 0);
  if (decisions < ASK_EARLIER_MIN_DECISIONS || entry.runs < ASK_EARLIER_MIN_RUNS) return null;
  // A default the project already learned names its choice; otherwise the clear majority does.
  const relax = adjustments.find(adjustment => adjustment.reason === reason && adjustment.kind === 'relax' && adjustment.override);
  const chosen = relax?.override ?? topOutcome(entry.outcomes, entry.newest);
  if (!chosen) return null;
  const count = entry.outcomes[chosen] ?? 0;
  if (count * 2 <= decisions) return null;
  const name = ASK_PROJECT_EARLIER_COPY.choice(chosen);
  return name ? ASK_PROJECT_EARLIER_COPY.line(name, count, decisions, reasonPhrase(reason)) : null;
}
