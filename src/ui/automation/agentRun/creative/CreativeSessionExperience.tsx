import { useId, useRef, useState, type ReactNode, type Ref } from 'react';
import type { CreativeActionIdV1, CreativeDraftBindingV1, CreativePresentationIntentV1, CreativeSessionViewV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { CreativeSessionComposer } from './CreativeSessionComposer';
import { CreativeSessionCorrection } from './CreativeSessionCorrection';
import { CreativeRegionActions } from './CreativeRegionActions';
import { CREATIVE_CONTROL_CLASS, CREATIVE_PHASE_COPY, CREATIVE_PRIMARY_CLASS, CREATIVE_REFUSAL_COPY, CREATIVE_SESSION_COPY as COPY, creativeSessionProofCopy } from './creativeSessionCopy';

export interface CreativeSessionExperienceProps {
  readonly view: CreativeSessionViewV1;
  readonly draft: string;
  /** Store the supplied binding with the draft; never replace it on a late frame. */
  readonly onDraftChange: (text: string, binding: CreativeDraftBindingV1 | null) => void;
  /** A settled promise acknowledges handling, including a refusal or cancelled drawing. */
  readonly onIntent: (intent: CreativePresentationIntentV1) => void | Promise<unknown>;
  readonly compact?: boolean;
  readonly regionDrawing?: boolean;
  readonly comparing?: boolean;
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
export function CreativeSessionExperience({ view, draft, onDraftChange, onIntent, composerRef, fallback, regionActions, compact = false, regionDrawing = false, comparing = false }: CreativeSessionExperienceProps) {
  const id = useId();
  const displayedKey = bindingKey(view.displayedBinding);
  const draftKey = bindingKey(view.draftBinding);
  const staleDraft = draft.length > 0 && draftKey !== displayedKey;
  const correcting = view.draftBinding !== null || view.displayedBinding !== null;
  const action = correcting ? 'submit-correction' : 'submit-initial';
  const viewKey = JSON.stringify([view.phase, displayedKey, view.regionStatus, view.proofKind, view.preservationStatus, view.refusal, view.actions]);
  // Returning to a former preview after a cancelled review is a new visit,
  // not a duplicate of the gesture that originally opened that review.
  const viewEpochRef = useRef({ key: viewKey, epoch: 0 });
  if (viewEpochRef.current.key !== viewKey) {
    viewEpochRef.current = { key: viewKey, epoch: viewEpochRef.current.epoch + 1 };
  }
  const dispatchKey = `${viewEpochRef.current.epoch}:${viewKey}`;
  const submittedRef = useRef<string | null>(null);
  const [submittedKey, setSubmittedKey] = useState<string | null>(null);
  const [submittedAction, setSubmittedAction] = useState<CreativeActionIdV1 | null>(null);
  const pending = submittedKey === dispatchKey;
  const drawing = compact && (regionDrawing || view.regionStatus === 'candidate' || (pending && submittedAction === 'request-region'));
  const busy = view.phase === 'computing' || view.phase === 'accepting';
  const unavailable = view.phase === 'stale' || view.phase === 'recovery-required' || view.phase === 'stopped';
  const mutationDisabled = pending || busy || unavailable;
  const correctionReady = !correcting || (view.draftBinding !== null && view.regionStatus === 'accepted');
  const preservationBlocked = view.preservationStatus === 'failed' || view.preservationStatus === 'unverifiable' || view.preservationStatus === 'pending' || (view.regionStatus === 'accepted' && view.preservationStatus !== 'proven');
  const canSubmit = !mutationDisabled && !staleDraft && correctionReady && draft.trim().length > 0 && view.actions[action].enabled;
  const refusal = view.refusal ? CREATIVE_REFUSAL_COPY[view.refusal] : null;
  const disabledReason = view.actions[action].reason ? CREATIVE_REFUSAL_COPY[view.actions[action].reason] : null;
  const proofCopy = creativeSessionProofCopy(view);

  function emit(intent: CreativePresentationIntentV1) {
    if (!view.actions[intent.type].enabled) return;
    // Compare is view-only; Stop/Cancel remain available during pending work.
    const exclusive = intent.type !== 'compare' && intent.type !== 'stop' && intent.type !== 'cancel';
    if (exclusive && (mutationDisabled || submittedRef.current === dispatchKey)) return;
    if (exclusive) { submittedRef.current = dispatchKey; setSubmittedKey(dispatchKey); setSubmittedAction(intent.type); }
    const acknowledge = () => {
      if (!exclusive || submittedRef.current !== dispatchKey) return;
      submittedRef.current = null;
      setSubmittedKey((current) => current === dispatchKey ? null : current);
    };
    try {
      const result = onIntent(intent);
      // Void hosts acknowledge through a changed view. Async hosts may handle
      // a refusal without changing any candidate, so completion releases it.
      if (result) void result.then(acknowledge, acknowledge);
    } catch {
      acknowledge();
    }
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
    <section aria-labelledby={`${id}-title`} className={compact ? 'flex max-h-[45dvh] min-h-0 min-w-0 flex-col overflow-hidden' : 'flex min-w-0 flex-col'} data-testid="creative-session-experience" data-phase={view.phase} data-compact={compact} data-region-drawing={drawing}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
        const type = busy ? 'stop' : 'cancel';
        if (!view.actions[type].enabled) return;
        event.preventDefault(); event.stopPropagation(); emit({ type });
      }}>
      <div className="grid shrink-0 gap-1 px-3 pb-2 pt-3">
        <h2 id={`${id}-title`} className="text-[13px] font-medium text-primary">{COPY.title}</h2>
        <p role="status" aria-atomic="true" className="text-[12px] leading-5 text-secondary">{refusal ?? (drawing ? view.regionStatus === 'candidate' ? COPY.regionCandidate : COPY.regionDrawing : pending ? COPY.pending : CREATIVE_PHASE_COPY[view.phase])}</p>
      </div>
      <div hidden={drawing} className={drawing ? 'hidden' : 'grid min-h-0 gap-3 overflow-y-auto overscroll-contain px-3 pb-3'} data-creative-session-scroll-body="true">
      <CreativeSessionComposer draft={draft} correcting={correcting} readOnly={busy || pending} canSubmit={canSubmit} stale={staleDraft} compact={compact}
        disabledReason={disabledReason === refusal ? null : disabledReason} inputRef={composerRef} onSubmit={submit}
        onChange={(text) => onDraftChange(text, text.length === 0 ? null : draft.length > 0 ? view.draftBinding : view.displayedBinding)} />
      <CreativeSessionCorrection view={view} disabled={mutationDisabled} onDirection={contextualAction} />
      {proofCopy ? <p data-creative-proof-kind={view.proofKind} data-creative-proof-status={view.preservationStatus}
        data-preservation={view.proofKind === 'preserve-complement' ? view.preservationStatus : undefined}
        className="text-[12px] leading-5 text-secondary">{proofCopy}</p> : null}
      {regionActions ?? <CreativeRegionActions view={view} disabled={mutationDisabled} onAction={contextualAction} showAction={!compact} />}
      {fallback}
      </div>
      <div className="shrink-0 border-t border-border bg-panel px-3 pt-2 [padding-bottom:max(0.5rem,env(safe-area-inset-bottom))]" data-creative-session-actions="true">
      <div className="flex flex-wrap gap-2">
        {view.displayedBinding && !drawing ? <button type="button" className={CREATIVE_PRIMARY_CLASS} aria-describedby={`${id}-keep`} disabled={mutationDisabled || !view.actions.keep.enabled || preservationBlocked} onClick={() => contextualAction('keep')}>{COPY.keep}</button> : null}
        {compact && view.displayedBinding && view.regionStatus === 'candidate' ? <button type="button" className={CREATIVE_PRIMARY_CLASS} disabled={mutationDisabled || !view.actions['accept-region'].enabled} onClick={() => contextualAction('accept-region')}>{COPY.acceptRegion}</button> : null}
        {compact && view.displayedBinding && !drawing && (view.regionStatus === 'none' || view.regionStatus === 'stale') ? <button type="button" className={CREATIVE_CONTROL_CLASS} disabled={mutationDisabled || !view.actions['request-region'].enabled} onClick={() => contextualAction('request-region')}>{COPY.requestRegion}</button> : null}
        {view.displayedBinding && !drawing ? <button type="button" className={CREATIVE_CONTROL_CLASS} aria-pressed={comparing} disabled={!view.actions.compare.enabled} onClick={() => contextualAction('compare')}>{comparing ? COPY.returnToPreview : COPY.compare}</button> : null}
        {view.actions.cancel.enabled ? <button type="button" className={CREATIVE_CONTROL_CLASS} onClick={() => emit({ type: 'cancel' })}>{COPY.cancel}</button> : null}
        {view.actions.stop.enabled ? <button type="button" className={CREATIVE_CONTROL_CLASS} onClick={() => emit({ type: 'stop' })}>{COPY.stop}</button> : null}
      </div>
      {view.displayedBinding && !drawing ? <p id={`${id}-keep`} className={compact ? 'sr-only' : 'mt-2 text-[11px] leading-4 text-secondary'}>{COPY.keepDetail}</p> : null}
      </div>
    </section>
  );
}
