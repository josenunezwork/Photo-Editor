import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { ASK_ARIA_KEYS, askComposerEnterKeeps, askEscapeClosesOverlay, askKeyAction, askKeyEndsBefore, askKeyTitle } from '@/lib/shell/askKeys';
import type { KeyboardEvent } from 'react';
import type { GeneralImageCandidate, GeneralImageTaskPhase, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_STEP_COPY } from '@/ui/automation/agentRun/creative/partner/askStepCopy';
import { AskTip } from '@/ui/automation/agentRun/creative/partner/AskTip';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from './generalImageCanvasResultCopy';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from './generalImageActionCopy';
import { generalImagePresentedPhase, requiresGeneralImageFreshTask } from './generalImageRecoveryContext';
import type { GeneralImageActionBarProps } from './generalImageWorkspaceTypes';
import type { GeneralImageCanvasReview, GeneralImageCheckedAlternative } from './GeneralImageCanvasResult';
import { GeneralImagePaidHoldDisclosure } from './generalImagePaidDisclosure';
import { GeneralImageQueuedDirection } from './GeneralImageQueuedDirection';
import { canKeepGeneralImageSelection } from './generalImageKeepable';

export { canKeepGeneralImageSelection };

const ACTIVE_PHASES = new Set<GeneralImageTaskPhase>(['planning', 'experimenting', 'reviewing']);
const CONTINUATION_PHASES = new Set<GeneralImageTaskPhase>(['published', 'stopped', 'expired']);
const RESULT_PHASES = new Set<GeneralImageTaskPhase>(['ready', 'partial', 'unsupported']);

interface ReviewControls {
  readonly canvasReviewRef?: RefObject<GeneralImageCanvasReview | null>;
  readonly onSelectOption?: (step: 1 | -1) => void;
}

/** A draft that cost money, or a run longer than this, asks for a second Esc when its discard cannot be brought back. */
export const GENERAL_IMAGE_DISCARD_CONFIRM_AFTER_MS = 20_000;
/** How long a first Esc on such a draft waits for the second one. */
export const GENERAL_IMAGE_DISCARD_CONFIRM_WINDOW_MS = 4_000;

/** Whether this result cost money or its run took over 20 s: Esc then asks twice unless the discard offers Bring back. */
export function discardNeedsSecondEsc(view: Pick<GeneralImageTaskView, 'imageCostMicros' | 'modelCostMicros' | 'startedAt'> | null, now: number): boolean {
  if (!view) return false;
  return view.imageCostMicros > 0 || view.modelCostMicros > 0 || (view.startedAt !== null && now - view.startedAt > GENERAL_IMAGE_DISCARD_CONFIRM_AFTER_MS);
}

/** The first draft that is not among `known` (the drafts that existed when a direction took effect), or null. */
export function firstDraftWithDirection(known: ReadonlySet<string>, candidates: readonly Pick<GeneralImageCandidate, 'id'>[]): string | null {
  return candidates.find(candidate => !known.has(candidate.id))?.id ?? null;
}

/** Persistent, phase-aware controls for the locally bounded General Image task. */
export function GeneralImageActionBar(props: GeneralImageActionBarProps & ReviewControls & { readonly refiningResult?: boolean; readonly suppressDirection?: boolean; readonly onRequestRetry?: () => void; readonly resultOnPhoto?: boolean; readonly resultSwapPending?: boolean; readonly stopInProgress?: boolean; readonly onDiscard?: () => void; readonly criticWarning?: string | null; readonly keepPrimary?: boolean; readonly checkedAlternative?: GeneralImageCheckedAlternative | null; readonly directionInputRef?: RefObject<HTMLInputElement>; readonly withDirection?: boolean; readonly onEnterKeepsChange?: (keeps: boolean) => void;
  /** The panel's Discard hides the draft and offers Bring back (a settled result). Absent or false, it stops the run for good. */
  readonly discardBringsBack?: boolean;
  /** One picture that ended without one: the same words on a new card, in place of a Discard of nothing and the planner's own form. */
  readonly onAskAgain?: () => void }) {
  const [composing, setComposing] = useState(false);
  const [directionFocused, setDirectionFocused] = useState(false);
  // A first Esc on a costly or long result that Discard would end for good asks for a second one within the window.
  const [discardArmed, setDiscardArmed] = useState(false);
  const discardArmedUntil = useRef(0);
  const view = props.view;
  const phase = view?.phase ?? 'idle';
  const held = phase === 'held';
  const fenced = props.busy || !!view?.transitionPending;
  const providerRefused = view?.notice?.kind === 'image-provider-refused';
  const freshTaskRequired = providerRefused || requiresGeneralImageFreshTask(view ?? null);
  const direction = props.direction.trim();
  const active = ACTIVE_PHASES.has(phase);
  const continuation = CONTINUATION_PHASES.has(phase);
  const result = RESULT_PHASES.has(phase);
  const canSendDirection = direction.length > 0 && !composing && !fenced && !(view?.imageVariantsPending && RESULT_PHASES.has(phase));
  const sendHold = props.sendHoldSummary !== undefined ? props.sendHoldSummary : props.continueHoldSummary;
  const followupResult = result && props.refiningResult;
  const continuationBlocked = continuation && Boolean(props.continuationDisabledReason);
  const canContinueNow = !fenced && !view?.imageVariantsPending && Boolean(view?.canContinue) && !continuationBlocked;
  const publishing = phase === 'publishing';
  const answering = phase === 'needs-input';
  const inputVisible = !freshTaskRequired && (answering || active || held || continuation || result);
  const newTaskAvailable = !providerRefused && (phase === 'failed' || view?.taskId !== null) && !active && !publishing && (!answering || freshTaskRequired);
  const showStop = !!view?.imageVariantsPending || phase !== 'published' && phase !== 'failed' && phase !== 'expired' && phase !== 'stopped';
  const hasDecisionActions = phase !== 'idle' && (!answering || freshTaskRequired);
  // Try Again sits beside the sentence that says what it sends, as Start does, and is the primary action after a failure.
  const retry = !providerRefused && view && generalImagePresentedPhase(view) === 'failed' && props.onRetry && props.retryDisclosure ? props.retryDisclosure : null;
  const canKeep = !props.resultSwapPending && canKeepGeneralImageSelection(props);
  const continuesRequest = continuation && !props.refiningResult;
  const directionDisabled = held ? fenced || composing : continuesRequest ? !canContinueNow || composing : !canSendDirection;
  // Keep one accent button in the panel at a time. The box's button takes it only when it is the way forward and can be
  // pressed: after Stop or the time limit with nothing to keep it continues the request; result, kept, failed and
  // keepable states leave it plain, and a disabled button never carries the fill (ENGINEPANEL).
  const directionActionClass = directionDisabled || result || (continuation && !continuesRequest) || phase === 'failed' || canKeep ? ASK_CONTROL_CLASS : ASK_PRIMARY_CLASS;
  // "Remaining" differs from the whole request only when part of it is done; otherwise the box's button already says it.
  const someRemain = view !== null && view.requirements.some(requirement => requirement.status === 'open' || requirement.status === 'declined')
    && view.requirements.some(requirement => requirement.status === 'met' || requirement.status === 'kept');
  // Keep holds the accent only on a settled draft with no checked alternative (generalImageDraftSettle).
  const keepAccent = (props.keepPrimary ?? true) && !props.criticWarning && !(result && props.checkedAlternative);
  const modelAccepted = props.selected?.review === 'accepted' && props.selected.reviewRevision === view?.intentRevision;
  const directionLabel = active && view?.pendingDirection ? ACTION_COPY.replaceQueuedDirection : COPY.sendDirection;
  // One button beside the box sends, answers, resumes or continues as the run moves on; a press aimed at one must not
  // do the next. Only presses on the button: Enter in the box is what submits the words there, and stays as it was.
  const directionHeld = useHeldAfterSwap(!inputVisible ? null : held ? 'resume' : answering ? 'answer' : continuesRequest ? 'continue' : 'send');
  const refuseHeldDirection = (event: MouseEvent<HTMLButtonElement>): boolean => {
    if (!directionHeld || (event.detail === 0 && document.activeElement !== event.currentTarget)) return false;
    event.preventDefault();
    return true;
  };
  const pauseOffered = active && !props.selected && !props.stopInProgress;
  // Cancelling the pause lets the run go on, so it is held; Pause itself answers at once, as Stop does.
  const pauseHeld = useHeldAfterSwap(!pauseOffered ? null : view?.holdRequested ? 'cancel-pause' : 'pause');
  const stopOffered = phase !== 'idle' && showStop && !props.stopInProgress && !result;
  // What arrives in the row where Stop was must not start, spend or keep under the press that was meant for Stop. A Keep
  // that already stood beside Stop is the same Keep, and is not held.
  const keepOffered = (held || result || active || phase === 'stopped') && canKeep && !props.resultOnPhoto;
  const keepHeld = useHeldAfterSwap(keepOffered ? 'keep' : stopOffered ? 'stop' : null);
  const startOffered = continuation && view?.canContinue && (someRemain || props.refiningResult) || result && !freshTaskRequired && view?.canProceed || retry;
  const startHeld = useHeldAfterSwap(startOffered ? 'start' : stopOffered ? 'stop' : null);
  // One Stop control renders either among decisions or, while answering, beside the answer field.
  const stopAction = showStop && !props.stopInProgress && !result ? <button type="button" className={answering && !freshTaskRequired ? `${ASK_CONTROL_CLASS} shrink-0` : ASK_CONTROL_CLASS} onClick={props.onStop}>{COPY.stop}</button> : null;

  // The review keys Ask uses (askKeys.ts), for the engine's result: K keeps it, Esc discards it, H holds Before on the
  // photo, ] [ step through its options. Live with focus in this panel or on the result over the photo, never while
  // typing; each acts on the result in view at the press. A consumed key stops there, so the editor's keymap never
  // also reads it (H is not the Hand tool here).
  const sectionRef = useRef<HTMLElement | null>(null);
  const committedReview = { props, fenced, modelAccepted, result, keepShown: (held || result || active || phase === 'stopped') && canKeep };
  const review = useRef(committedReview);
  useLayoutEffect(() => { review.current = committedReview; });
  useEffect(() => {
    let releaseBefore: (() => void) | undefined;
    const endBefore = () => {
      releaseBefore?.();
      releaseBefore = undefined;
    };
    // The result bar's buttons carry tooltips, and an open tooltip spends Escape on closing itself (it marks the key
    // handled). Escape is Discard's own key, so an Escape that only closed a tooltip still reaches the review keys.
    // Noted before any document listener runs (window capture), while the tooltip is still open. Only a tooltip whose
    // trigger is in this review counts: with a menu or popover open elsewhere, the Escape that layer spends is not ours.
    const tooltipEscapes = new WeakSet<Event>();
    const ownsTooltip = (tooltip: Element): boolean => {
      const section = sectionRef.current;
      if (!section || !tooltip.id) return false;
      const panel = section.closest('[data-ask-experience]') ?? section.closest('[data-automation-workspace-host]') ?? section;
      const canvas = review.current.props.canvasReviewRef?.current?.element ?? null;
      return [...document.querySelectorAll('[aria-describedby]')].some(trigger =>
        (trigger.getAttribute('aria-describedby') ?? '').split(/\s+/u).includes(tooltip.id) && (panel.contains(trigger) || canvas?.contains(trigger) === true));
    };
    const noteTooltipEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if ([...document.querySelectorAll('[role="tooltip"]')].some(ownsTooltip)) tooltipEscapes.add(event);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const section = sectionRef.current;
      if ((event.defaultPrevented && !tooltipEscapes.has(event)) || !section || !(event.target instanceof Element)) return;
      const panel = section.closest('[data-ask-experience]') ?? section.closest('[data-automation-workspace-host]') ?? section;
      const current = review.current;
      const canvas = current.props.canvasReviewRef?.current;
      const surface = panel.contains(event.target) ? panel : canvas?.element.contains(event.target) ? canvas.element : null;
      // Escape closes the open 1:1 loupe first and leaves the result in place, wherever focus sits in Ask: the Ask box,
      // the result's own buttons, or nowhere after a click on the photo. The next Escape keeps its usual meaning.
      const unfocused = event.target === document.body || (canvas !== null && canvas !== undefined && event.target.contains(canvas.element));
      if ((surface || unfocused) && askEscapeClosesOverlay(event, surface) && canvas?.closeLoupe?.()) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const action = surface ? askKeyAction(event, surface) : null;
      if (!action || action === 'leave-field' || !current.props.selected) return;
      if (action === 'keep') {
        // While Before is held the photo shows the original, so there is nothing in view to keep.
        if (current.keepShown && !current.fenced && !canvas?.before && !event.repeat) current.props.onKeep(current.modelAccepted ? undefined : 'human');
      } else if (action === 'discard') {
        if ((!canvas && !current.result) || !current.props.onDiscard) return;
        if (current.fenced || event.repeat) return;
        if (!current.props.discardBringsBack) {
          // No Bring back: an Escape that only closed a tooltip never throws the draft away, and a costly or long one
          // asks for a second Esc. Dropping this guard lets one stray Esc stop a paid run with no way back.
          if (tooltipEscapes.has(event)) return;
          const now = Date.now();
          if (discardNeedsSecondEsc(current.props.view, now) && discardArmedUntil.current <= now) {
            discardArmedUntil.current = now + GENERAL_IMAGE_DISCARD_CONFIRM_WINDOW_MS;
            setDiscardArmed(true);
            event.preventDefault();
            event.stopPropagation();
            return;
          }
        }
        discardArmedUntil.current = 0;
        setDiscardArmed(false);
        current.props.onDiscard();
      } else if (action === 'before') {
        if (canvas && !event.repeat) {
          canvas.holdBefore(true);
          releaseBefore = () => canvas.holdBefore(false);
        }
      } else {
        if (!current.props.onSelectOption) return;
        if (!current.fenced) {
          // The photo controls can unmount as the next draft renders. Keep the next key in review.
          if (surface === canvas?.element) section.focus({ preventScroll: true });
          current.props.onSelectOption(action === 'next' ? 1 : -1);
        }
      }
      event.preventDefault();
      event.stopPropagation();
    };
    const onKeyUp = (event: globalThis.KeyboardEvent) => {
      if (!releaseBefore || !askKeyEndsBefore(event.key)) return;
      endBefore();
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', noteTooltipEscape, true);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', endBefore);
    return () => {
      window.removeEventListener('keydown', noteTooltipEscape, true);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', endBefore);
      endBefore();
    };
  }, []);

  useEffect(() => {
    if (!discardArmed) return;
    const timer = window.setTimeout(() => { discardArmedUntil.current = 0; setDiscardArmed(false); }, Math.max(0, discardArmedUntil.current - Date.now()));
    return () => window.clearTimeout(timer);
  }, [discardArmed]);

  const preventCompositionSubmit = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && composing) event.preventDefault();
  };
  // Enter in the empty box keeps the result on the photo: the person's own Keep, the same call as K and the bar's Keep.
  // Only for a result or a draft still improving (held and stopped runs give Enter to Resume and Continue), and never
  // where askComposerEnterKeeps refuses: words in the box, composition, a repeat, a check running, Before shown, or a
  // draft younger than its guard.
  const enterKeepable = !!props.resultOnPhoto && canKeep && (result || active) && !fenced && !answering;
  const keepableSince = useRef<Readonly<{ id: string; at: number }> | null>(null);
  const keepableId = enterKeepable ? props.selected?.id ?? null : null;
  useLayoutEffect(() => {
    if (keepableId === null) keepableSince.current = null;
    else if (keepableSince.current?.id !== keepableId) keepableSince.current = { id: keepableId, at: Date.now() };
  }, [keepableId]);
  // Words just sent leave the box empty while the same draft stays in view; the guard runs from the send too, so the
  // second press of a double Enter never keeps the draft the words were meant to change.
  const lastSentAt = useRef<number | null>(null);
  const enterKeepsNow = directionFocused && direction.length === 0 && enterKeepable;
  const reportEnterKeeps = useRef(props.onEnterKeepsChange);
  reportEnterKeeps.current = props.onEnterKeepsChange;
  useEffect(() => { reportEnterKeeps.current?.(enterKeepsNow); }, [enterKeepsNow]);
  useEffect(() => () => { reportEnterKeeps.current?.(false); }, []);
  const directionKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    preventCompositionSubmit(event);
    if (event.defaultPrevented || !enterKeepable) return;
    const native = event.nativeEvent;
    if (askComposerEnterKeeps({ key: event.key, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey,
      repeat: event.repeat, isComposing: native.isComposing || composing, keyCode: native.keyCode, target: event.target },
    { text: props.direction, draftArrivedAt: keepableSince.current ? Math.max(keepableSince.current.at, lastSentAt.current ?? 0) : null, checking: view?.selectedKeepCheck === 'pending',
      before: props.canvasReviewRef?.current?.before ?? false, now: Date.now() }) !== 'keep') return;
    event.preventDefault();
    props.onKeep(modelAccepted ? undefined : 'human');
  };

  return <section ref={sectionRef} tabIndex={-1} aria-label={ACTION_COPY.taskActions} data-general-image-action-bar="true" className="grid shrink-0 gap-2 border-t border-border bg-panel px-2 py-2">
    <GeneralImageQueuedDirection view={view} fenced={fenced} onWithdraw={props.onWithdrawDirection} />

    {phase === 'idle' || view === null ? <div className="grid gap-1">
      <GeneralImagePaidHoldDisclosure entry="start" summary={props.startHoldSummary} />
      {props.startDisabledReason ? <p className="text-[11px] leading-4 text-secondary">{props.startDisabledReason}</p> : null}
      <button type="button" className={`${ASK_PRIMARY_CLASS} w-full`} disabled={fenced || props.startDisabledReason !== null} onClick={props.onStart}>{COPY.start}</button>
    </div> : null}

    {discardArmed ? <p role="status" data-general-image-discard-confirm="true" className="text-[12px] leading-4 text-primary">{COPY.pressEscAgainToDiscard}</p> : null}
    {props.withDirection && props.selected ? <p data-general-image-with-direction="true" className="text-[11px] leading-4 text-secondary">{COPY.withYourDirection}</p> : null}

    {view?.imageVariantsPending ? <p className="text-[11px] leading-4 text-secondary">{phase === 'stopped' || phase === 'expired' ? ACTION_COPY.variantsDraining : ACTION_COPY.variantsPending}</p> : null}

    {retry ? <div className="grid gap-1">
      <GeneralImagePaidHoldDisclosure entry="retry" summary={props.retryHoldSummary} />
      <p className="break-words text-[11px] leading-4 text-secondary">{retry}</p>
      {props.startDisabledReason ? <p className="text-[11px] leading-4 text-secondary">{props.startDisabledReason}</p> : null}
    </div> : null}

    {continuationBlocked && phase !== 'stopped' ? <p data-general-image-continuation-blocked="true" className="text-[11px] leading-4 text-secondary">{props.continuationDisabledReason}</p> : null}
    {result && !freshTaskRequired && view?.canProceed ? <GeneralImagePaidHoldDisclosure entry="proceed" summary={props.proceedHoldSummary !== undefined ? props.proceedHoldSummary : props.continueHoldSummary} /> : null}

    {/* What to check is said before the buttons; the row then reads from the ways out to the primary action, which is last. */}
    {hasDecisionActions && !props.resultOnPhoto && props.criticWarning && canKeep ? <p data-general-image-critic-warning="true" role="status" className="rounded border border-warn-border bg-warn-surface px-2 py-1 text-[12px] leading-4 text-primary">{props.criticWarning}</p> : null}
    {hasDecisionActions ? <div className="flex flex-wrap gap-2">
      {/* While the progress rail shows Stop it also shows the pause, so the run has one control group. */}
      {pauseOffered ? <button type="button" className={ASK_CONTROL_CLASS} disabled={fenced} {...busyRefusal(view?.holdRequested ? pauseHeld : false, view?.holdRequested ? props.onCancelHold : props.onHold)}>{view?.holdRequested ? COPY.cancelHold : COPY.holdAtNextStep}</button> : null}
      {!answering || freshTaskRequired ? stopAction : null}
      {props.onAskAgain && !retry ? <button type="button" className={ASK_CONTROL_CLASS} disabled={fenced} onClick={props.onAskAgain}>{ASK_STEP_COPY.askAgain}</button> : null}
      {result && !props.resultOnPhoto && !props.onAskAgain ? <AskTip content={askKeyTitle(COPY.discardResult, 'Esc')}><button type="button" className={ASK_CONTROL_CLASS} disabled={fenced} onClick={props.onDiscard}
        aria-keyshortcuts={ASK_ARIA_KEYS.discard}>{COPY.discardResult}</button></AskTip> : null}
      {newTaskAvailable && !result && !props.onAskAgain ? <button type="button" className={ASK_CONTROL_CLASS} disabled={fenced || view?.imageVariantsPending} onClick={props.onNewTask}>{COPY.newTask}</button> : null}
      {result && props.selected && !retry && !providerRefused && !props.resultOnPhoto && props.onRequestRetry ? <button type="button" className={ASK_CONTROL_CLASS} disabled={fenced || props.resultSwapPending} onClick={props.onRequestRetry}>{RESULT_COPY.fixSomething}</button> : null}
      {continuation && view?.canContinue && someRemain ? <button type="button" className={ASK_CONTROL_CLASS} disabled={!canContinueNow || direction.length > 0} {...busyRefusal(startHeld, () => props.onContinue(true))}>{COPY.continueRemaining}</button> : null}
      {continuation && props.refiningResult && view?.canContinue ? <button type="button" className={ASK_CONTROL_CLASS} disabled={!canContinueNow} {...busyRefusal(startHeld, () => props.onContinue(false))}>{COPY.continueAssignment}</button> : null}
      {result && !freshTaskRequired && view?.canProceed ? <button type="button" className={ASK_CONTROL_CLASS} disabled={fenced} {...busyRefusal(startHeld, props.onProceed)}>{ACTION_COPY.keepGoing}</button> : null}
      {keepOffered ? <AskTip content={askKeyTitle(COPY.keep, ASK_ARIA_KEYS.keep)}><button type="button" {...(props.keepDescriptionId ? { 'aria-describedby': props.keepDescriptionId } : {})} data-keep-emphasis={keepAccent ? 'primary' : 'plain'} className={keepAccent ? ASK_PRIMARY_CLASS : ASK_CONTROL_CLASS} disabled={fenced} {...busyRefusal(keepHeld, () => props.onKeep(modelAccepted ? undefined : 'human'))}
        aria-keyshortcuts={ASK_ARIA_KEYS.keep}>{COPY.keep}</button></AskTip> : null}
      {result && props.checkedAlternative && !props.resultOnPhoto ? <button type="button" data-general-image-checked-alternative="true" className={ASK_PRIMARY_CLASS} disabled={fenced} onClick={props.checkedAlternative.onShow}>{props.checkedAlternative.label}</button> : null}
      {retry ? <button type="button" className={ASK_PRIMARY_CLASS} disabled={fenced || props.startDisabledReason !== null} {...busyRefusal(startHeld, props.onRetry)}>{ACTION_COPY.tryAgain}</button> : null}
    </div> : null}

    {/* The continuation's cost sits directly above the box whose button starts it, once for the whole group. One picture has neither. */}
    {continuation && view?.canContinue && !continuationBlocked && view.directPicture === undefined ? <GeneralImagePaidHoldDisclosure entry="continue" summary={props.continueHoldSummary} /> : null}
    {inputVisible && !props.suppressDirection && answering ? <GeneralImagePaidHoldDisclosure entry="answer" summary={props.answerHoldSummary !== undefined ? props.answerHoldSummary : (props.sendHoldSummary ?? props.continueHoldSummary)} /> : null}
    {inputVisible && !props.suppressDirection && !answering && !(continuation && !props.refiningResult) && (!followupResult || direction) ? <GeneralImagePaidHoldDisclosure entry="send" summary={followupResult && sendHold ? COPY.possibleFollowupHold(sendHold) : sendHold} /> : null}
    {inputVisible && !props.suppressDirection ? <form className="flex flex-wrap items-center gap-2" onSubmit={event => {
        event.preventDefault();
        if (direction.length > 0) lastSentAt.current = Date.now();
        if (answering) { if (canSendDirection) props.onAnswer(direction); return; }
        if (held) { if (!fenced && !composing) props.onResume(direction || null); return; }
        if (continuesRequest) { if (canContinueNow && !composing) props.onContinue(false); return; }
        if (canSendDirection) props.onSendDirection();
      }}>
        <label className="sr-only" htmlFor="general-image-direction">{answering ? COPY.answer : continuation && !props.refiningResult ? COPY.continuationDirection : ACTION_COPY.direction}</label>
        <input ref={props.directionInputRef} id="general-image-direction" aria-describedby={answering ? props.answerDescriptionId ?? undefined : undefined} className={FIELD_CLASS.panel + ' min-w-36 basis-36 flex-1'} value={props.direction} maxLength={4000}
          placeholder={answering ? COPY.answer : continuation && !props.refiningResult ? COPY.continuationDirection : ACTION_COPY.directionPlaceholder}
          onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} onKeyDown={directionKeyDown}
          onFocus={() => setDirectionFocused(true)} onBlur={() => setDirectionFocused(false)}
          onChange={event => props.onDirectionChange(event.target.value)} />
        <button type={held ? 'button' : 'submit'} className={`${directionActionClass} shrink-0`} disabled={directionDisabled} aria-disabled={Boolean(directionHeld) || undefined} data-swap-held={directionHeld ? 'true' : undefined}
          onClick={event => { if (!refuseHeldDirection(event) && held && !composing) props.onResume(direction || null); }}>{held ? direction ? COPY.resumeWithDirection : COPY.resume : answering ? COPY.answer : continuesRequest ? direction ? ACTION_COPY.continueWithDirection : COPY.continueAssignment : directionLabel}</button>
        {answering ? stopAction : null}
      </form> : null}
  </section>;
}
