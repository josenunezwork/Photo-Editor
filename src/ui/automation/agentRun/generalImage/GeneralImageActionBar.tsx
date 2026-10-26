import { useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import type { GeneralImageTaskPhase } from '@/lib/automation/generalImage/types';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from './generalImageActionCopy';
import type { GeneralImageActionBarProps } from './generalImageWorkspaceTypes';

const ACTIVE_PHASES = new Set<GeneralImageTaskPhase>(['planning', 'experimenting', 'reviewing']);
const CONTINUATION_PHASES = new Set<GeneralImageTaskPhase>(['published', 'stopped', 'expired']);
const RESULT_PHASES = new Set<GeneralImageTaskPhase>(['ready', 'partial', 'unsupported']);

function canKeepSelected(props: GeneralImageActionBarProps): boolean {
  const { selected, view } = props;
  return selected !== null && view !== null && selected.measurement.changedPixels !== 0
    && selected.hardChecks === 'passed' && view.pendingDirection === null;
}

/** Persistent, phase-aware controls for the locally bounded General Image task. */
export function GeneralImageActionBar(props: GeneralImageActionBarProps) {
  const [composing, setComposing] = useState(false);
  const view = props.view;
  const phase = view?.phase ?? 'idle';
  const fenced = props.busy || !!view?.transitionPending;
  const direction = props.direction.trim();
  const canSendDirection = direction.length > 0 && !composing && !fenced;
  const active = ACTIVE_PHASES.has(phase);
  const continuation = CONTINUATION_PHASES.has(phase);
  const result = RESULT_PHASES.has(phase);
  const directionActionClass = result ? ASK_CONTROL_CLASS : ASK_PRIMARY_CLASS;
  const publishing = phase === 'publishing';
  const recovery = phase === 'failed';
  const newTaskAvailable = (phase === 'failed' || view?.taskId !== null) && !active && !publishing && phase !== 'needs-input';
  const showStop = phase !== 'published' && phase !== 'failed' && phase !== 'expired' && phase !== 'stopped';
  const canKeep = canKeepSelected(props);
  const modelAccepted = props.selected?.review === 'accepted' && props.selected.reviewRevision === view?.intentRevision;

  const submitDirection = (event: FormEvent) => {
    event.preventDefault();
    if (canSendDirection) props.onSendDirection();
  };
  const preventCompositionSubmit = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && composing) event.preventDefault();
  };

  return <section aria-label={ACTION_COPY.taskActions} data-general-image-action-bar="true" className="grid shrink-0 gap-1 border-t border-border bg-panel px-2 py-1">
    {view?.pendingDirection ? <div className="grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-1 rounded border border-accent-muted bg-accent-surface px-1 py-0 text-[11px] leading-4 text-primary">
      <span className="max-h-11 min-w-0 overflow-auto break-words"><span className="font-medium">{ACTION_COPY.directionQueued}</span> {view.pendingDirection.text}</span>
      <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 min-w-11 px-2 py-1`} disabled={fenced} onClick={props.onWithdrawDirection}>{COPY.withdraw}</button>
    </div> : null}

    {phase === 'idle' || view === null ? <div className="grid gap-1">
      {props.startDisabledReason ? <p className="text-[11px] leading-4 text-secondary">{props.startDisabledReason}</p> : null}
      <button type="button" className={`${ASK_PRIMARY_CLASS} w-full`} disabled={fenced || props.startDisabledReason !== null} onClick={props.onStart}>{COPY.start}</button>
    </div> : null}

    {phase === 'needs-input' ? <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); if (canSendDirection) props.onAnswer(direction); }}>
      <label className="sr-only" htmlFor="general-image-answer">{COPY.answer}</label>
      <input id="general-image-answer" aria-describedby={props.answerDescriptionId ?? undefined} className="focus-ring min-h-11 min-w-0 flex-1 rounded border border-control bg-input px-2 text-[12px] text-primary" value={props.direction} maxLength={4000}
        onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} onKeyDown={preventCompositionSubmit}
        onChange={event => props.onDirectionChange(event.target.value)} />
      <button type="submit" className={ASK_PRIMARY_CLASS} disabled={!canSendDirection}>{COPY.answer}</button>
      <button type="button" className={ASK_CONTROL_CLASS} onClick={props.onStop}>{COPY.stop}</button>
    </form> : null}

    {active || publishing || recovery || phase === 'held' || continuation || result ? <>
      {!publishing && !recovery ? <form className="flex flex-wrap gap-1" onSubmit={event => {
        if (phase === 'held') { event.preventDefault(); if (!fenced && !composing) props.onResume(direction || null); return; }
        if (continuation) { event.preventDefault(); if (!fenced && view?.canContinue && !composing) props.onContinue(false); return; }
        submitDirection(event);
      }}>
        <label className="sr-only" htmlFor="general-image-direction">{continuation ? COPY.continuationDirection : ACTION_COPY.direction}</label>
        <input id="general-image-direction" className="focus-ring min-h-11 min-w-36 basis-36 flex-1 rounded border border-control bg-input px-2 text-[12px] text-primary" value={props.direction} maxLength={4000}
          placeholder={continuation ? COPY.continuationDirection : ACTION_COPY.directionPlaceholder}
          onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} onKeyDown={preventCompositionSubmit}
          onChange={event => props.onDirectionChange(event.target.value)} />
        {phase === 'held'
          ? <button type="button" className={`${ASK_PRIMARY_CLASS} shrink-0`} disabled={fenced || composing} onClick={() => { if (!composing) props.onResume(direction || null); }}>{direction ? COPY.resumeWithDirection : COPY.resume}</button>
          : <button type="submit" className={`${continuation ? ASK_PRIMARY_CLASS : directionActionClass} shrink-0`} disabled={continuation ? fenced || !view?.canContinue || composing : !canSendDirection}>{continuation ? COPY.continueAssignment : COPY.sendDirection}</button>}
        {showStop ? <button type="button" className={`${ASK_CONTROL_CLASS} shrink-0`} onClick={props.onStop}>{COPY.stop}</button> : null}
        {newTaskAvailable ? <button type="button" className={`${ASK_CONTROL_CLASS} shrink-0`} disabled={fenced} onClick={props.onNewTask}>{COPY.newTask}</button> : null}
      </form> : null}

      <div className="flex flex-wrap gap-2">
        {active && !view?.holdRequested ? <button type="button" className={ASK_CONTROL_CLASS} disabled={fenced} onClick={props.onHold}>{COPY.holdAtNextStep}</button> : null}
        {active && view?.holdRequested ? <button type="button" className={ASK_CONTROL_CLASS} disabled={fenced} onClick={props.onCancelHold}>{COPY.cancelHold}</button> : null}
        {phase === 'held' && canKeep ? <button type="button" className={ASK_CONTROL_CLASS} disabled={fenced} onClick={() => props.onKeep(modelAccepted ? undefined : 'human')}>{modelAccepted ? COPY.keep : COPY.keepAfterReview}</button> : null}
        {result && canKeep ? <button type="button" className={ASK_PRIMARY_CLASS} disabled={fenced} onClick={() => props.onKeep(modelAccepted ? undefined : 'human')}>{modelAccepted ? COPY.keep : COPY.keepAfterReview}</button> : null}
        {result && view?.canProceed ? <button type="button" className={`${ASK_CONTROL_CLASS} border-accent-muted bg-accent-surface`} disabled={fenced} onClick={props.onProceed}>{ACTION_COPY.keepGoing}</button> : null}
        {continuation && view?.canContinue ? <>
          {view.requirements.some(requirement => requirement.status === 'open' || requirement.status === 'declined') ? <button type="button" className={ASK_CONTROL_CLASS} disabled={fenced || direction.length > 0} onClick={() => props.onContinue(true)}>{COPY.continueRemaining}</button> : null}
        </> : null}
        {publishing && showStop ? <button type="button" className={ASK_CONTROL_CLASS} onClick={props.onStop}>{COPY.stop}</button> : null}
        {recovery && newTaskAvailable ? <button type="button" className={ASK_CONTROL_CLASS} disabled={fenced} onClick={props.onNewTask}>{COPY.newTask}</button> : null}
      </div>
    </> : null}
  </section>;
}
