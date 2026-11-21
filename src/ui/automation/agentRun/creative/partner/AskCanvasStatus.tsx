import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';

import type { AskExperienceProps } from './askPresentationTypes';
import { ASK_CONTROL_CLASS, ASK_COPY, askCanvasStatusLine } from './askCopy';

export type AskCanvasStatusProps = Pick<AskExperienceProps, 'view' | 'onInput' | 'onRequestReview' | 'canAdmitCurrentPhoto'>;

/**
 * Whether there is work for Stop to stop. The lifecycle enables `stop` in every
 * state except an already-stopped one, because Stop is also how a person
 * abandons a settled assignment from inside Ask — but this strip is two
 * controls beside the photo, with no run on screen to abandon, so offering to
 * stop an idle assignment offers to stop nothing. Presentation only: the
 * column's Stop is untouched, and no availability is widened anywhere.
 */
export function askCanvasStatusStopVisibleV1(view: CreativeAssignmentViewV1): boolean {
  return view.actions.stop.enabled && view.execution !== 'idle';
}

/**
 * UX10 F1 — whether Ask needs the person, or has something to show them, while the
 * editor panels are shown: a question or decision waiting (`decision`, `awaiting-choice`,
 * `paused`), a request running, a failure or refusal (including a changed or missing
 * photo), or a draft ready to review. Ask merely ready for words ("Ready…") is none of
 * these, and then no card is drawn in the manual strip — the top bar's Ask button is
 * the way back. Read from the assignment view alone, the same view the card's sentence
 * is written from; presentation only.
 */
export function askCanvasStatusNeedsPersonV1(view: CreativeAssignmentViewV1): boolean {
  if (view.refusal !== null || view.decision !== null) return true;
  if (view.execution !== 'idle' && view.execution !== 'stopped') return true;
  if (view.publication !== 'none' && view.publication !== 'committed') return true;
  if (view.source !== null && view.sourceStatus !== 'current') return true;
  return view.presentation !== 'live-document';
}

/** Only this status seat moves into the existing peek portal. Keep stays in its one review slot. */
export function AskCanvasStatus({ view, onInput, onRequestReview, canAdmitCurrentPhoto = false }: AskCanvasStatusProps) {
  const needsAnswer = view.refusal === 'needs-clarification' || view.decision?.kind === 'clarification' || view.decision?.kind === 'constraint';
  return <section aria-label={ASK_COPY.title} data-ask-canvas-status="true" data-automation-workspace-host="true"
    className="grid gap-2 border-t border-border bg-panel px-3 pt-2 [padding-bottom:max(0.5rem,env(safe-area-inset-bottom))]">
    <p className="text-[12px] leading-5 text-primary" role="status" aria-atomic="true">{askCanvasStatusLine(view, canAdmitCurrentPhoto)}</p>
    <div className="flex flex-wrap gap-3">
      <button type="button" className={`${ASK_CONTROL_CLASS} flex-1`} onClick={onRequestReview}>{needsAnswer ? ASK_COPY.answerInAsk : ASK_COPY.openAsk}</button>
      {askCanvasStatusStopVisibleV1(view) ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => { onInput({ type: 'stop' }); }}>{ASK_COPY.stop}</button> : null}
    </div>
  </section>;
}
