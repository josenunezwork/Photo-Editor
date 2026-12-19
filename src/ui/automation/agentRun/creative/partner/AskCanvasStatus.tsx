import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { EDITOR_NOTICE_CLASS, EDITOR_NOTICE_MESSAGE_CLASS } from '@/ui/layout/EditorNoticeSeat';

import type { AskExperienceProps } from './askPresentationTypes';
import { ASK_COPY, askCanvasStatusLine, askUnavailableFollowUpHint } from './askCopy';
import { AskOutcomeMark, askOutcomeKindForRefusal } from './AskOutcomeMark';
import { AskStopControl } from './AskStopControl';
import { EnergyMark } from '@/ui/primitives/energyEdge';
import { askEnergyForPanelStage } from './askEnergy';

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

const STATUS_BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press pointer-events-auto h-8 shrink-0 rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11';

export function AskCanvasStatus({ view, onInput, onRequestReview, canAdmitCurrentPhoto = false }: AskCanvasStatusProps) {
  const needsAnswer = view.decision?.kind === 'clarification' || view.decision?.kind === 'constraint'
    || (view.refusal === 'needs-clarification' && askUnavailableFollowUpHint(view) === null);
  const markStage = view.execution === 'paused' ? 'paused'
    : view.execution === 'interpreting' || view.execution === 'proposing' || view.execution === 'rendering' || view.execution === 'evaluating' ? 'working' : null;
  return <section aria-label={ASK_COPY.title} data-ask-canvas-status="true" data-automation-workspace-host="true"
    className={EDITOR_NOTICE_CLASS + (view.refusal !== null ? ' border-border' : ' border-ask') + ' bg-panel'}>
    {view.refusal !== null ? <span className="inline-flex shrink-0 text-secondary"><AskOutcomeMark kind={askOutcomeKindForRefusal(view.refusal)} /></span> : null}
    {markStage === null ? null : <span data-ask-canvas-status-mark="true" className="inline-flex shrink-0"><EnergyMark view={askEnergyForPanelStage(markStage)} /></span>}
    <p className={EDITOR_NOTICE_MESSAGE_CLASS} role="status" aria-atomic="true">{askCanvasStatusLine(view, canAdmitCurrentPhoto)}</p>
    <button type="button" className={STATUS_BUTTON_CLASS} onClick={onRequestReview}>{needsAnswer ? ASK_COPY.answerInAsk : ASK_COPY.openAsk}</button>
    {askCanvasStatusStopVisibleV1(view) ? <AskStopControl label={ASK_COPY.stop} stoppingLabel={ASK_COPY.stopping} onStop={() => { onInput({ type: 'stop' }); }} /> : null}
  </section>;
}
