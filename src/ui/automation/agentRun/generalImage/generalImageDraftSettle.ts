import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';
import { isCurrentGeneralImageReview } from './generalImageRecoveryContext';

/**
 * Where the draft in view stands. Keep stays available on every draft (ADR 0107), but it is the accent action only
 * on a settled draft: while its check or a repair round is still running, or when the check flagged it, the accent
 * would invite keeping a draft the engine has not finished with.
 */
export type GeneralImageDraftSettleState = 'settled' | 'checking' | 'working' | 'flagged';

export interface GeneralImageDraftSettle {
  /** The draft's 1-based number in arrival order, as the person reads "draft 2". */
  readonly number: number;
  readonly state: GeneralImageDraftSettleState;
  /** One line naming the draft in view and why Keep waits; null when the draft is settled or flagged (flags carry their own line). */
  readonly note: string | null;
  /** Another draft of this request that passed its current check, offered when the one in view has not. */
  readonly checkedAlternative: Readonly<{ id: string; number: number }> | null;
  /** True only when Keep should carry the accent. */
  readonly keepPrimary: boolean;
}

const WORKING = new Set<GeneralImageTaskView['phase']>(['planning', 'experimenting', 'reviewing']);
const SELECTABLE = new Set<GeneralImageTaskView['phase']>(['ready', 'partial']);

function draftNumber(view: GeneralImageTaskView, id: string): number {
  const index = view.candidates.findIndex(candidate => candidate.id === id);
  return index < 0 ? 1 : index + 1;
}

export function generalImageDraftSettle(view: GeneralImageTaskView | null, selected: GeneralImageCandidate | null): GeneralImageDraftSettle | null {
  if (!view || !selected) return null;
  const number = draftNumber(view, selected.id);
  const state: GeneralImageDraftSettleState = WORKING.has(view.phase) ? 'working'
    : selected.review === 'pending' || view.selectedKeepCheck === 'pending' ? 'checking'
      : selected.hardChecks === 'failed' || view.selectedKeepCheck === 'failed' || selected.review === 'revise' || selected.review === 'rejected' ? 'flagged'
        : 'settled';
  const currentPass = isCurrentGeneralImageReview(selected, view);
  // The controller selects only between settled drafts (selectCandidate refuses while a round runs).
  const alternative = !currentPass && state !== 'working' && SELECTABLE.has(view.phase)
    ? [...view.candidates].reverse().find(candidate => candidate.id !== selected.id && !candidate.localVariant && isCurrentGeneralImageReview(candidate, view)) ?? null
    : null;
  const checkedAlternative = alternative ? Object.freeze({ id: alternative.id, number: draftNumber(view, alternative.id) }) : null;
  const note = state === 'working' ? COPY.draftStillWorking(number) : state === 'checking' ? COPY.draftChecking(number) : null;
  return Object.freeze({ number, state, note, checkedAlternative, keepPrimary: state === 'settled' && checkedAlternative === null });
}
