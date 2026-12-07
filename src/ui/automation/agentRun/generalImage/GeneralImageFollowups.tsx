import { generalImageMoney } from './generalImageMoney';
import { generalImageModelMoney } from './generalImageSetupCopy';
import type { GeneralImageFollowupState, GeneralImageFollowups as Followups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { GENERAL_IMAGE_FOLLOWUP_COPY as COPY } from '@/automationRuntime/generalImage/generalImageFollowupCopy';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_COPY as ENGINE_COPY } from './generalImageCopy';
import { GENERAL_IMAGE_FOLLOWUP_CAUSE_COPY as CAUSE_COPY, generalImageFollowupCauseLine, isGeneralImageFollowupRouteCause } from './generalImageFollowupCauseCopy';
import { GeneralImagePaidHoldDisclosure } from './generalImagePaidDisclosure';

/**
 * The engine's word on whether a further image-service pass can run for this request. Until the follow-up snapshot
 * carries it (optional today), the paid fix offers stay hidden: an offer the engine has not admitted is a dead end.
 */
export type GeneralImageFollowupOfferState = GeneralImageFollowupState & { readonly imageRouteAvailable?: boolean };

export function GeneralImageFollowups({
  session,
  keptUndone = false,
  paidHoldSummary = null,
  imageSpentMicros = null,
  framed = false,
  failureReason = null,
}: Readonly<{ session: Followups; keptUndone?: boolean; paidHoldSummary?: string | null; imageSpentMicros?: number | null; framed?: boolean; failureReason?: string | null }>) {
  const state: GeneralImageFollowupOfferState = session.snapshot();
  if (!state.count) return null;
  const routeOffered = state.imageRouteAvailable === true;
  const contextual = /\b(remove|erase|clean up)\b/iu.test(state.goal) ? COPY.removal
    : /\b(replace|change|swap)\b[^.!?;]*\bbackground\b/iu.test(state.goal) ? COPY.background
      : /\b(add|adjust|soften|relight|brighten)\b[^.!?;]*\b(light|lighting|sunlight|rays|beams)\b|\brelight\b/iu.test(state.goal) ? COPY.lighting : COPY.detail;
  // A pass that gave nothing keepable says why from the engine's closed cause on the snapshot. A closed image route
  // is not helped by rewording, so it gets no "try another way"; an unknown or absent cause adds no reason at all.
  // `failureReason` is read only for a session whose snapshot carries no cause field.
  const cause = state.failureCause;
  const causeLine = cause === undefined ? null : generalImageFollowupCauseLine(cause);
  const failedNotice = cause === undefined ? (failureReason ? `${failureReason} ${COPY.unsupportedNext}` : state.notice)
    : causeLine === null ? state.notice
      : `${causeLine} ${isGeneralImageFollowupRouteCause(cause) ? CAUSE_COPY.stillHere : COPY.unsupportedNext}`;
  const notice = keptUndone && state.notice === COPY.kept ? null : state.notice === COPY.unsupported ? failedNotice : state.notice;
  const strengthAvailable = state.strengthAvailable ?? !framed;
  // On a lone first step the strip and Undo only lead back to the original, so they wait; they return
  // once there is a second step or the person has stepped back (for example by typing "undo that"),
  // which keeps Step 1 one click away.
  const loneStepShown = state.count < 2 && state.selected === state.count;
  const chips = [contextual, ...(strengthAvailable ? [COPY.less] : []), COPY.retry, ...(loneStepShown ? [] : [COPY.undo])];
  return <section data-general-image-followups="true" aria-label={COPY.followup} className="grid gap-2 border-t border-border pt-2">
    {loneStepShown ? null : <div role="group" aria-label={COPY.steps} className="flex items-center gap-1 overflow-x-auto pb-1">
      {Array.from({ length: state.count + 1 }, (_, index) => <span key={index} className="flex shrink-0 items-center gap-1">
        {index > 0 ? <span aria-hidden="true" className="text-secondary">{COPY.stepArrow}</span> : null}
        <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 ${state.selected === index ? 'border-action-border bg-accent-surface' : ''}`} aria-pressed={state.selected === index} disabled={state.busy} onClick={() => session.select(index)}>{index === 0 ? COPY.original : COPY.step(index)}</button>
      </span>)}
    </div>}
    {strengthAvailable ? <label className="grid gap-1 text-[12px] text-primary">{COPY.strength}
      <input type="range" min={0} max={100} step={1} value={Math.round(state.strength * 100)} disabled={state.busy || state.selected === 0} onChange={event => void session.strength(Number(event.target.value) / 100)} />
    </label> : null}
    {routeOffered ? <>
      <GeneralImagePaidHoldDisclosure entry="followup-chips" summary={paidHoldSummary ? ENGINE_COPY.possibleFollowupHold(paidHoldSummary) : null} />
      <div className="grid grid-cols-2 gap-1">
        {chips.map(text => <button key={text} type="button" className={`${ASK_CONTROL_CLASS} min-h-9 px-2 py-1`} disabled={state.busy} onClick={() => void session.send(text)}>{text}</button>)}
      </div>
      <p className="text-[11px] leading-4 text-secondary">{COPY.cost(generalImageModelMoney(state.remainingModelCostMicros, 'left'), generalImageModelMoney(state.remainingImageCostMicros, 'left'))}
        {imageSpentMicros === null ? null : <span data-general-image-spent="true">{imageSpentMicros > 0 ? ` · ${generalImageMoney(imageSpentMicros)} charged so far` : ' · nothing charged yet'}</span>}</p>
    </> : null}
    {notice ? <p role="status" className="text-[12px] leading-5 text-primary">{notice}</p> : null}
  </section>;
}
