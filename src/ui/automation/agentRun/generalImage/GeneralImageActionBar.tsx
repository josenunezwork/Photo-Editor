import { useEffect, useRef, useState } from 'react';
import { ASK_ARIA_KEYS, askKeyAction, askKeyEndsBefore, askKeyTitle } from '@/lib/shell/askKeys';
import type { KeyboardEvent } from 'react';
import type { GeneralImageTaskPhase } from '@/lib/automation/generalImage/types';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from './generalImageCanvasResultCopy';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from './generalImageActionCopy';
import { generalImagePresentedPhase, requiresGeneralImageFreshTask } from './generalImageRecoveryContext';
import type { GeneralImageActionBarProps } from './generalImageWorkspaceTypes';

const ACTIVE_PHASES = new Set<GeneralImageTaskPhase>(['planning', 'experimenting', 'reviewing']);
const CONTINUATION_PHASES = new Set<GeneralImageTaskPhase>(['published', 'stopped', 'expired']);
const RESULT_PHASES = new Set<GeneralImageTaskPhase>(['ready', 'partial', 'unsupported']);

/** The result layer over the photo; its controls take the same review keys as this bar. */
const RESULT_LAYER_SELECTOR = '[data-general-image-canvas-result]';

/** The visible option thumbnails (the panel and the photo each may show the strip; only one is laid out). */
function visibleOptions(): HTMLButtonElement[] {
  const strips = [...document.querySelectorAll<HTMLElement>('[data-general-image-filmstrip]')];
  const strip = strips.find(element => element.getClientRects().length > 0) ?? strips[0];
  return strip ? [...strip.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')] : [];
}

/** The result layer's Before. It holds on its own Space press, so H presses it the same way and keeps one hold. */
function pressResultBefore(type: 'keydown' | 'keyup'): boolean {
  const before = document.querySelector<HTMLButtonElement>('[data-general-image-canvas-result-bar] button[aria-pressed]');
  if (!before || before.disabled) return false;
  before.dispatchEvent(new KeyboardEvent(type, { key: ' ', bubbles: true, cancelable: true }));
  return true;
}

/** Whether the selected result may be kept: the one rule the action bar and the result layer over the photo share. */
export function canKeepGeneralImageSelection(props: Pick<GeneralImageActionBarProps, 'selected' | 'view'>): boolean {
  const { selected, view } = props;
  if (!selected || !view || view.notice?.kind === 'publication-uncertain' || view.steps.some(step => step.taskId === view.taskId && step.candidateId === selected.id) || view.terminalReason === 'source-changed' || view.imageVariantsPending && !view.humanCandidates || selected.hardChecks !== 'passed' || view.pendingDirection !== null
    || ((selected.composition !== undefined || selected.nativeAdjustmentStep !== undefined) && !selected.stagedCompositionId)) return false;
  const changed = selected.measurement.changedPixels;
  const structuralCutout = selected.composition?.kind === 'source-cutout' && !!selected.stagedCompositionId;
  return changed !== null && (changed > 0 || (changed === 0 && structuralCutout));
}

/** Persistent, phase-aware controls for the locally bounded General Image task. */
export function GeneralImageActionBar(props: GeneralImageActionBarProps & { readonly refiningResult?: boolean; readonly suppressDirection?: boolean; readonly onRequestRetry?: () => void; readonly resultOnPhoto?: boolean; readonly stopInProgress?: boolean; readonly onDiscard?: () => void }) {
  const [composing, setComposing] = useState(false);
  const view = props.view;
  const phase = view?.phase ?? 'idle';
  const held = phase === 'held';
  const fenced = props.busy || !!view?.transitionPending;
  const freshTaskRequired = requiresGeneralImageFreshTask(view ?? null);
  const direction = props.direction.trim();
  const canSendDirection = direction.length > 0 && !composing && !fenced && !(view?.imageVariantsPending && RESULT_PHASES.has(phase));
  const active = ACTIVE_PHASES.has(phase);
  const continuation = CONTINUATION_PHASES.has(phase);
  const result = RESULT_PHASES.has(phase);
  const directionActionClass = result ? ASK_CONTROL_CLASS : ASK_PRIMARY_CLASS;
  const publishing = phase === 'publishing';
  const answering = phase === 'needs-input';
  const inputVisible = !freshTaskRequired && (answering || active || held || continuation || result);
  const newTaskAvailable = (phase === 'failed' || view?.taskId !== null) && !active && !publishing && (!answering || freshTaskRequired);
  const showStop = !!view?.imageVariantsPending || phase !== 'published' && phase !== 'failed' && phase !== 'expired' && phase !== 'stopped';
  const hasDecisionActions = phase !== 'idle' && (!answering || freshTaskRequired);
  // Try Again sits beside the sentence that says what it sends, as Start does, and is the primary action after a failure.
  const retry = view && generalImagePresentedPhase(view) === 'failed' && props.onRetry && props.retryDisclosure ? props.retryDisclosure : null;
  const canKeep = canKeepGeneralImageSelection(props);
  const modelAccepted = props.selected?.review === 'accepted' && props.selected.reviewRevision === view?.intentRevision;
  const directionLabel = active && view?.pendingDirection ? ACTION_COPY.replaceQueuedDirection : COPY.sendDirection;
  // One Stop control renders either among decisions or, while answering, beside the answer field.
  const stopAction = showStop && !props.stopInProgress && !result ? <button type="button" className={answering && !freshTaskRequired ? `${ASK_CONTROL_CLASS} shrink-0` : ASK_CONTROL_CLASS} onClick={props.onStop}>{COPY.stop}</button> : null;

  // The review keys Ask uses (askKeys.ts), for the engine's result: K keeps it, Esc discards it, H holds Before on the
  // photo, ] [ step through its options. Live with focus in this panel or on the result over the photo, never while
  // typing; each acts on the result in view at the press. A consumed key stops there, so the editor's keymap never
  // also reads it (H is not the Hand tool here).
  const sectionRef = useRef<HTMLElement | null>(null);
  const review = useRef({ props, canKeep, fenced, modelAccepted, result, keepShown: (held || result || active || phase === 'stopped') && canKeep });
  review.current = { props, canKeep, fenced, modelAccepted, result, keepShown: (held || result || active || phase === 'stopped') && canKeep };
  useEffect(() => {
    let holdingBefore = false;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const section = sectionRef.current;
      if (event.defaultPrevented || !section || !(event.target instanceof Element)) return;
      const panel = section.closest('[data-ask-experience]') ?? section.closest('[data-automation-workspace-host]') ?? section;
      const surface = panel.contains(event.target) ? panel : event.target.closest(RESULT_LAYER_SELECTOR);
      const action = surface ? askKeyAction(event, surface) : null;
      const current = review.current;
      if (!action || action === 'leave-field' || !current.props.selected) return;
      let consumed = true;
      if (action === 'keep') {
        // While Before is held the photo shows the original, so there is nothing in view to keep.
        if (current.keepShown && !current.fenced && !holdingBefore) current.props.onKeep(current.modelAccepted ? undefined : 'human');
      } else if (action === 'discard') {
        if (!current.result || !current.props.onDiscard) consumed = false;
        else if (!current.fenced) current.props.onDiscard();
      } else if (action === 'before') {
        if (!event.repeat) holdingBefore = pressResultBefore('keydown');
      } else {
        const options = visibleOptions();
        const at = options.findIndex(option => option.getAttribute('aria-pressed') === 'true');
        if (options.length < 2 || current.fenced) consumed = options.length >= 2;
        else options[(at + (action === 'next' ? 1 : -1) + options.length) % options.length]?.click();
      }
      if (consumed) { event.preventDefault(); event.stopPropagation(); }
    };
    const onKeyUp = (event: globalThis.KeyboardEvent) => {
      if (!holdingBefore || !askKeyEndsBefore(event.key)) return;
      holdingBefore = false; pressResultBefore('keyup');
    };
    const onBlur = () => { if (holdingBefore) { holdingBefore = false; pressResultBefore('keyup'); } };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => { document.removeEventListener('keydown', onKeyDown); document.removeEventListener('keyup', onKeyUp, true); window.removeEventListener('blur', onBlur); };
  }, []);

  const preventCompositionSubmit = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && composing) event.preventDefault();
  };

  return <section ref={sectionRef} aria-label={ACTION_COPY.taskActions} data-general-image-action-bar="true" className="grid shrink-0 gap-1 border-t border-border bg-panel px-2 py-0.5">
    {view?.pendingDirection ? <div className="grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-1 border-l-2 border-action-border py-0 pl-2 pr-1 text-[11px] leading-4 text-primary">
      <span className="max-h-11 min-w-0 overflow-auto break-words"><span className="font-medium">{ACTION_COPY.directionQueued}</span> {view.pendingDirection.text}</span>
      <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 min-w-11 px-2 py-1`} disabled={fenced} onClick={props.onWithdrawDirection}>{COPY.withdraw}</button>
    </div> : null}

    {phase === 'idle' || view === null ? <div className="grid gap-1">
      {props.startDisabledReason ? <p className="text-[11px] leading-4 text-secondary">{props.startDisabledReason}</p> : null}
      <button type="button" className={`${ASK_PRIMARY_CLASS} w-full`} disabled={fenced || props.startDisabledReason !== null} onClick={props.onStart}>{COPY.start}</button>
    </div> : null}

    {view?.imageVariantsPending ? <p className="text-[11px] leading-4 text-secondary">{phase === 'stopped' || phase === 'expired' ? ACTION_COPY.variantsDraining : ACTION_COPY.variantsPending}</p> : null}

    {retry ? <div className="grid gap-1">
      <p className="break-words text-[11px] leading-4 text-secondary">{retry}</p>
      {props.startDisabledReason ? <p className="text-[11px] leading-4 text-secondary">{props.startDisabledReason}</p> : null}
    </div> : null}

    {hasDecisionActions ? <div className="flex flex-wrap gap-1">
      {retry ? <button type="button" className={ASK_PRIMARY_CLASS} disabled={fenced || props.startDisabledReason !== null} onClick={props.onRetry}>{ACTION_COPY.tryAgain}</button> : null}
      {active && !props.selected ? <button type="button" className={ASK_CONTROL_CLASS} disabled={fenced} onClick={view?.holdRequested ? props.onCancelHold : props.onHold}>{view?.holdRequested ? COPY.cancelHold : COPY.holdAtNextStep}</button> : null}
      {(held || result || active || phase === 'stopped') && canKeep && !props.resultOnPhoto ? <button type="button" aria-describedby={props.keepDescriptionId ?? undefined} className={ASK_PRIMARY_CLASS} disabled={fenced} onClick={() => props.onKeep(modelAccepted ? undefined : 'human')}
        title={askKeyTitle(COPY.keep, ASK_ARIA_KEYS.keep)} aria-keyshortcuts={ASK_ARIA_KEYS.keep}>{COPY.keep}</button> : null}
      {result && !freshTaskRequired && view?.canProceed ? <button type="button" className={`${ASK_CONTROL_CLASS} border-accent-muted bg-accent-surface`} disabled={fenced} onClick={props.onProceed}>{ACTION_COPY.keepGoing}</button> : null}
      {continuation && props.refiningResult && view?.canContinue ? <button type="button" className={ASK_CONTROL_CLASS} disabled={fenced || view.imageVariantsPending} onClick={() => props.onContinue(false)}>{COPY.continueAssignment}</button> : null}
      {continuation && view?.canContinue && view.requirements.some(requirement => requirement.status === 'open' || requirement.status === 'declined') ? <button type="button" className={ASK_CONTROL_CLASS} disabled={fenced || view.imageVariantsPending || direction.length > 0} onClick={() => props.onContinue(true)}>{COPY.continueRemaining}</button> : null}
      {!answering || freshTaskRequired ? stopAction : null}
      {result && props.selected && !retry && !props.resultOnPhoto && props.onRequestRetry ? <button type="button" className={ASK_CONTROL_CLASS} disabled={fenced} onClick={props.onRequestRetry}>{RESULT_COPY.tryAgain}</button> : null}
      {result && !props.resultOnPhoto ? <button type="button" className={ASK_CONTROL_CLASS} disabled={fenced} onClick={props.onDiscard}
        title={askKeyTitle(COPY.discardResult, 'Esc')} aria-keyshortcuts={ASK_ARIA_KEYS.discard}>{COPY.discardResult}</button> : null}
      {newTaskAvailable && !result ? <button type="button" className={ASK_CONTROL_CLASS} disabled={fenced || view?.imageVariantsPending} onClick={props.onNewTask}>{COPY.newTask}</button> : null}
    </div> : null}

    {inputVisible && !props.suppressDirection ? <form className="flex flex-wrap gap-1" onSubmit={event => {
        event.preventDefault();
        if (answering) { if (canSendDirection) props.onAnswer(direction); return; }
        if (held) { if (!fenced && !composing) props.onResume(direction || null); return; }
        if (continuation && !props.refiningResult) { if (!fenced && !view?.imageVariantsPending && view?.canContinue && !composing) props.onContinue(false); return; }
        if (canSendDirection) props.onSendDirection();
      }}>
        <label className="sr-only" htmlFor="general-image-direction">{answering ? COPY.answer : continuation && !props.refiningResult ? COPY.continuationDirection : ACTION_COPY.direction}</label>
        <input id="general-image-direction" aria-describedby={answering ? props.answerDescriptionId ?? undefined : undefined} className="focus-ring min-h-11 min-w-36 basis-36 flex-1 rounded border border-control bg-input px-2 text-[12px] text-primary" value={props.direction} maxLength={4000}
          placeholder={answering ? COPY.answer : continuation && !props.refiningResult ? COPY.continuationDirection : ACTION_COPY.directionPlaceholder}
          onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} onKeyDown={preventCompositionSubmit}
          onChange={event => props.onDirectionChange(event.target.value)} />
        <button type={held ? 'button' : 'submit'} className={`${directionActionClass} shrink-0`} disabled={held ? fenced || composing : continuation && !props.refiningResult ? fenced || view?.imageVariantsPending || !view?.canContinue || composing : !canSendDirection}
          onClick={held ? () => { if (!composing) props.onResume(direction || null); } : undefined}>{held ? direction ? COPY.resumeWithDirection : COPY.resume : answering ? COPY.answer : continuation && !props.refiningResult ? COPY.continueAssignment : directionLabel}</button>
        {answering ? stopAction : null}
      </form> : null}
  </section>;
}
