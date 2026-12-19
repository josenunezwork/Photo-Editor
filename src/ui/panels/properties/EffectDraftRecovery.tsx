import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { EFFECT_DRAFT_COPY } from '@/lib/effect/effectDraftCopy';
import { useEditorStore } from '@/state/editorStore';
import { effectDraftWitness, ownsEffectDraft, type EffectDraftResult, type EffectDraftToken } from '@/state/effectDraft';

type EditorState = ReturnType<typeof useEditorStore.getState>;
interface RecoveryIntent {
  token: EffectDraftToken;
  documentId: string | null;
  replacementEpoch: number;
  revoked: boolean;
}
interface RecoveryFeedback {
  token: EffectDraftToken;
  witness: ReturnType<typeof effectDraftWitness>;
}

export function EffectDraftRecovery() {
  // Preview ticks republish effectDraft with a fresh witness each time; only
  // the identity and phase fields below change what this section shows.
  const draft = useEditorStore(useShallow(state => state.effectDraft ? {
    token: state.effectDraft.token, phase: state.effectDraft.phase,
    layerId: state.effectDraft.layerId, nodeId: state.effectDraft.nodeId,
  } : null));
  const sectionRef = useRef<HTMLElement | null>(null);
  const intentRef = useRef<RecoveryIntent | null>(null);
  const feedbackRef = useRef<RecoveryFeedback | null>(null);
  const [announcement, setAnnouncement] = useState({ sequence: 0, text: '', conflict: false });
  const announce = useCallback((text: string, conflict = false) => {
    setAnnouncement(previous => previous.text === text && previous.conflict === conflict
      ? previous : { sequence: previous.sequence + 1, text, conflict });
  }, []);

  useLayoutEffect(() => {
    const observe = (state: EditorState, previous?: EditorState) => {
      const contextChanged = !previous || state.document?.id !== previous.document?.id
        || state.documentReplacementEpoch !== previous.documentReplacementEpoch;
      const tokenChanged = state.effectDraft?.token !== previous?.effectDraft?.token;
      const intent = intentRef.current;
      if (intent && ((state.document?.id ?? null) !== intent.documentId
        || state.documentReplacementEpoch !== intent.replacementEpoch
        || (state.effectDraft && state.effectDraft.token !== intent.token))) intent.revoked = true;
      const feedback = feedbackRef.current;
      if (feedback && ((state.effectDraft && state.effectDraft.token !== feedback.token) || !ownsEffectDraft(feedback.witness, state))) {
        feedbackRef.current = null;
        announce('');
      }
      if (state.effectDraft?.phase === 'conflict'
        && (contextChanged || tokenChanged || previous?.effectDraft?.phase !== 'conflict')) {
        feedbackRef.current = null;
        announce(EFFECT_DRAFT_COPY.conflictAnnouncement, true);
      } else if (contextChanged || tokenChanged) {
        feedbackRef.current = null;
        announce('');
      }
    };
    observe(useEditorStore.getState());
    const unsubscribe = useEditorStore.subscribe(observe);
    return () => {
      unsubscribe();
      if (intentRef.current) intentRef.current.revoked = true;
      intentRef.current = null;
      feedbackRef.current = null;
    };
  }, [announce]);

  const settle = (event: MouseEvent<HTMLButtonElement>, action: (token: EffectDraftToken) => EffectDraftResult) => {
    const before = useEditorStore.getState();
    if (!draft || before.effectDraft?.token !== draft.token) return;
    const intent: RecoveryIntent = {
      token: draft.token, documentId: before.document?.id ?? null,
      replacementEpoch: before.documentReplacementEpoch, revoked: false,
    };
    intentRef.current = intent;
    const destination = sectionRef.current;
    const focused = document.activeElement;
    const button = event.currentTarget;
    const editor = focused instanceof HTMLElement ? focused.closest<HTMLElement>('[data-effect-editor]') : null;
    const ownsFocus = focused === button || (editor !== null && editor.dataset.effectEditor === draft.nodeId
      && before.activeLayerId === draft.layerId && !!destination?.parentElement?.contains(editor));
    try {
      const result = action(intent.token);
      const after = useEditorStore.getState();
      if (intentRef.current !== intent || intent.revoked || (after.document?.id ?? null) !== intent.documentId
        || after.documentReplacementEpoch !== intent.replacementEpoch
        || (after.effectDraft && after.effectDraft.token !== intent.token)) return;
      const success = result.status === 'committed' || result.status === 'cancelled'
        || result.status === 'kept' || result.status === 'unchanged';
      if (success && (after.effectDraft || result.undoReady === false)) return;
      const conflict = result.status === 'conflict' || after.effectDraft?.phase === 'conflict';
      const text = conflict ? EFFECT_DRAFT_COPY.conflictAnnouncement
        : result.status === 'committed' ? EFFECT_DRAFT_COPY.finished
        : result.status === 'cancelled' ? EFFECT_DRAFT_COPY.cancelled
          : result.status === 'kept' ? EFFECT_DRAFT_COPY.kept
            : result.status === 'unchanged' ? EFFECT_DRAFT_COPY.unchanged : EFFECT_DRAFT_COPY.refused;
      const feedback = { token: intent.token, witness: effectDraftWitness(after) };
      feedbackRef.current = feedback;
      announce(text, conflict);
      // This click owns the old editor focus. Retire its local handler by blur,
      // then return focus only while the exact settlement and focus still hold.
      if (success && ownsFocus && focused instanceof HTMLElement && focused === document.activeElement
        && document.hasFocus() && document.visibilityState === 'visible'
        && destination?.isConnected && sectionRef.current === destination) {
        focused.blur();
        if (!intent.revoked && feedbackRef.current === feedback && destination.isConnected && sectionRef.current === destination
          && document.hasFocus() && document.visibilityState === 'visible'
          && ownsEffectDraft(feedback.witness, useEditorStore.getState())
          && (document.activeElement === document.body || document.activeElement === focused)) {
          destination.focus({ preventScroll: true });
        }
      }
    } finally {
      if (intentRef.current === intent) intentRef.current = null;
    }
  };
  const conflict = draft?.phase === 'conflict';
  const buttonClass = 'btn btn-quiet focus-ring mo-press min-h-8 rounded border border-transparent bg-button-fill px-2 py-1 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-[44px]';
  return <section ref={sectionRef} tabIndex={-1}
    className={draft ? 'space-y-2 rounded border border-warn-border bg-warn-surface p-3' : announcement.text ? 'focus-ring rounded text-[11px] text-secondary' : 'sr-only'}
    aria-label={conflict ? EFFECT_DRAFT_COPY.conflictTitle : EFFECT_DRAFT_COPY.recoveryTitle}>
    {draft ? <>
      <h3 className="text-[12px] font-medium text-primary">{conflict ? EFFECT_DRAFT_COPY.conflictTitle : EFFECT_DRAFT_COPY.activeTitle}</h3>
      <p className="text-[11px] leading-4 text-secondary">{conflict ? EFFECT_DRAFT_COPY.conflictBody : EFFECT_DRAFT_COPY.activeBody}</p>
      <div className="flex flex-wrap gap-2">
        {conflict ? <button className={buttonClass} type="button" onPointerDown={(event) => { if (event.button === 0) event.preventDefault(); }} onClick={(event) => settle(event, useEditorStore.getState().keepEffectDraftCurrentState)}>{EFFECT_DRAFT_COPY.keep}</button> : <>
          <button className={buttonClass} type="button" onPointerDown={(event) => { if (event.button === 0) event.preventDefault(); }} onClick={(event) => settle(event, useEditorStore.getState().commitEffectParamChange)}>{EFFECT_DRAFT_COPY.finish}</button>
          <button className={buttonClass} type="button" onPointerDown={(event) => { if (event.button === 0) event.preventDefault(); }} onClick={(event) => settle(event, useEditorStore.getState().cancelEffectParamChange)}>{EFFECT_DRAFT_COPY.cancel}</button>
        </>}
      </div>
    </> : null}
    <div role="status" aria-live="polite" aria-atomic="true" className={announcement.conflict ? 'sr-only' : 'text-[11px] text-secondary'}>
      <span key={announcement.sequence}>{announcement.text}</span>
    </div>
  </section>;
}
