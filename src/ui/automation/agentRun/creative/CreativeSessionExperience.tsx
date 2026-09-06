import { useId, useRef, useState, type ReactNode, type Ref } from 'react';
import type { CreativeActionIdV1, CreativeDraftBindingV1, CreativePresentationIntentV1, CreativeSessionViewV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { CreativeSessionComposer } from './CreativeSessionComposer';
import { CreativeSessionCorrection } from './CreativeSessionCorrection';
import { CreativeRegionActions } from './CreativeRegionActions';
import { CREATIVE_CONTROL_CLASS, CREATIVE_PHASE_COPY, CREATIVE_PRIMARY_CLASS, CREATIVE_REFUSAL_COPY, CREATIVE_SESSION_COPY as COPY } from './creativeSessionCopy';

export interface CreativeSessionExperienceProps {
  readonly view: CreativeSessionViewV1;
  readonly draft: string;
  /** Store the supplied binding with the draft; never replace it on a late frame. */
  readonly onDraftChange: (text: string, binding: CreativeDraftBindingV1 | null) => void;
  readonly onIntent: (intent: CreativePresentationIntentV1) => void;
  readonly composerRef?: Ref<HTMLTextAreaElement>;
  /** Existing Agent Run/History navigation is supplied by the owning host. */
  readonly fallback?: ReactNode;
  readonly regionActions?: ReactNode;
}

/** Presentation equality only: the host must independently validate every intent. */
function bindingKey(binding: CreativeDraftBindingV1 | null): string {
  if (!binding) return '';
  return JSON.stringify([binding.candidateId, binding.referenceCandidateId, binding.intentSequence, binding.regionAcceptanceId, binding.source.documentId, binding.source.revision, binding.source.generation, binding.source.resourceGeneration, binding.source.snapshotId]);
}

/** Mount inside the existing workspace/peek owner; this component owns no modal or pixels. */
export function CreativeSessionExperience({ view, draft, onDraftChange, onIntent, composerRef, fallback, regionActions }: CreativeSessionExperienceProps) {
  const id = useId();
  const displayedKey = bindingKey(view.displayedBinding);
  const draftKey = bindingKey(view.draftBinding);
  const staleDraft = draft.length > 0 && draftKey !== displayedKey;
  const correcting = view.draftBinding !== null || view.displayedBinding !== null;
  const action = correcting ? 'submit-correction' : 'submit-initial';
  const viewKey = JSON.stringify([view.phase, displayedKey, view.regionStatus, view.preservationStatus, view.refusal, view.actions]);
  // Returning to a former preview after a cancelled review is a new visit,
  // not a duplicate of the gesture that originally opened that review.
  const viewEpochRef = useRef({ key: viewKey, epoch: 0 });
  if (viewEpochRef.current.key !== viewKey) {
    viewEpochRef.current = { key: viewKey, epoch: viewEpochRef.current.epoch + 1 };
  }
  const dispatchKey = `${viewEpochRef.current.epoch}:${viewKey}`;
  const submittedRef = useRef<string | null>(null);
  const [submittedKey, setSubmittedKey] = useState<string | null>(null);
  const pending = submittedKey === dispatchKey;
  const busy = view.phase === 'computing' || view.phase === 'accepting';
  const unavailable = view.phase === 'stale' || view.phase === 'recovery-required' || view.phase === 'stopped';
  const mutationDisabled = pending || busy || unavailable;
  const correctionReady = !correcting || (view.draftBinding !== null && view.regionStatus === 'accepted');
  const preservationBlocked = view.preservationStatus === 'failed' || view.preservationStatus === 'unverifiable' || view.preservationStatus === 'pending' || (view.regionStatus === 'accepted' && view.preservationStatus !== 'proven');
  const canSubmit = !mutationDisabled && !staleDraft && correctionReady && draft.trim().length > 0 && view.actions[action].enabled;
  const refusal = view.refusal ? CREATIVE_REFUSAL_COPY[view.refusal] : null;
  const disabledReason = view.actions[action].reason ? CREATIVE_REFUSAL_COPY[view.actions[action].reason] : null;

  function emit(intent: CreativePresentationIntentV1) {
    if (!view.actions[intent.type].enabled) return;
    // Compare is view-only; Stop/Cancel remain available during pending work.
    const exclusive = intent.type !== 'compare' && intent.type !== 'stop' && intent.type !== 'cancel';
    if (exclusive && (mutationDisabled || submittedRef.current === dispatchKey)) return;
    if (exclusive) { submittedRef.current = dispatchKey; setSubmittedKey(dispatchKey); }
    onIntent(intent);
  }

  function contextualAction(type: Exclude<CreativeActionIdV1, 'submit-initial' | 'submit-correction' | 'cancel' | 'stop'>) {
    if (!view.displayedBinding) return;
    emit({ type, binding: view.displayedBinding });
  }

  function submit() {
    if (!canSubmit) return;
    if (correcting && view.draftBinding) emit({ type: 'submit-correction', text: draft, binding: view.draftBinding });
    else emit({ type: 'submit-initial', text: draft });
  }

  return (
    <section aria-labelledby={`${id}-title`} className="grid min-w-0 gap-3 p-3" data-testid="creative-session-experience" data-phase={view.phase}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
        const type = busy ? 'stop' : 'cancel';
        if (!view.actions[type].enabled) return;
        event.preventDefault(); event.stopPropagation(); emit({ type });
      }}>
      <h2 id={`${id}-title`} className="text-[13px] font-medium text-primary">{COPY.title}</h2>
      <p role="status" aria-atomic="true" className="text-[12px] leading-5 text-secondary">{refusal ?? (pending ? COPY.pending : CREATIVE_PHASE_COPY[view.phase])}</p>
      <CreativeSessionComposer draft={draft} correcting={correcting} readOnly={busy || pending} canSubmit={canSubmit} stale={staleDraft}
        disabledReason={disabledReason === refusal ? null : disabledReason} inputRef={composerRef} onSubmit={submit}
        onChange={(text) => onDraftChange(text, text.length === 0 ? null : draft.length > 0 ? view.draftBinding : view.displayedBinding)} />
      <CreativeSessionCorrection view={view} disabled={mutationDisabled} onDirection={contextualAction} />
      {regionActions ?? <CreativeRegionActions view={view} disabled={mutationDisabled} onAction={contextualAction} />}
      <div className="flex flex-wrap gap-2">
        {view.displayedBinding ? <button type="button" className={CREATIVE_CONTROL_CLASS} disabled={!view.actions.compare.enabled} onClick={() => contextualAction('compare')}>{COPY.compare}</button> : null}
        {view.displayedBinding ? <button type="button" className={CREATIVE_PRIMARY_CLASS} aria-describedby={`${id}-keep`} disabled={mutationDisabled || !view.actions.keep.enabled || preservationBlocked} onClick={() => contextualAction('keep')}>{COPY.keep}</button> : null}
        {view.actions.cancel.enabled ? <button type="button" className={CREATIVE_CONTROL_CLASS} onClick={() => emit({ type: 'cancel' })}>{COPY.cancel}</button> : null}
        {view.actions.stop.enabled ? <button type="button" className={CREATIVE_CONTROL_CLASS} onClick={() => emit({ type: 'stop' })}>{COPY.stop}</button> : null}
      </div>
      {view.displayedBinding ? <p id={`${id}-keep`} className="text-[11px] leading-4 text-secondary">{COPY.keepDetail}</p> : null}
      {fallback}
    </section>
  );
}
