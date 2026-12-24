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

const SLIDER_STEP_KEYS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);

/**
 * The change the card may offer to finish. A drag in progress is not stuck, so a draft opened under a held pointer or
 * slider step key counts only once the hand lets go, read one task later so the control's own release has committed
 * first: a normal drag never flashes the card. Once offered it stays offered, so pressing Finish cannot remove it.
 */
function useOutlivingDraftToken(): EffectDraftToken | null {
  const current = () => useEditorStore.getState().effectDraft?.token ?? null;
  const [token, setToken] = useState(current);
  useLayoutEffect(() => {
    const pointers = new Set<number>();
    const keys = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const held = () => pointers.size + keys.size > 0;
    const offer = () => { if (!held()) setToken(current()); };
    const released = () => {
      if (held()) return;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; offer(); }, 0);
    };
    const pointerDown = (event: PointerEvent) => { if (event.button === 0) pointers.add(event.pointerId); };
    const pointerEnd = (event: PointerEvent) => { if (pointers.delete(event.pointerId)) released(); };
    // With Command held, macOS never sends the arrow key's keyup.
    const keyDown = (event: KeyboardEvent) => { if (SLIDER_STEP_KEYS.has(event.key) && !event.metaKey) keys.add(event.key); };
    const keyUp = (event: KeyboardEvent) => { if (keys.delete(event.key)) released(); };
    // Losing the window loses the release events too.
    const reset = () => { pointers.clear(); keys.clear(); released(); };
    window.addEventListener('pointerdown', pointerDown, true);
    window.addEventListener('pointerup', pointerEnd, true);
    window.addEventListener('pointercancel', pointerEnd, true);
    window.addEventListener('keydown', keyDown, true);
    window.addEventListener('keyup', keyUp, true);
    window.addEventListener('blur', reset);
    offer();
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.effectDraft?.token !== previous.effectDraft?.token) offer();
    });
    return () => {
      unsubscribe();
      if (timer !== null) clearTimeout(timer);
      window.removeEventListener('pointerdown', pointerDown, true);
      window.removeEventListener('pointerup', pointerEnd, true);
      window.removeEventListener('pointercancel', pointerEnd, true);
      window.removeEventListener('keydown', keyDown, true);
      window.removeEventListener('keyup', keyUp, true);
      window.removeEventListener('blur', reset);
    };
  }, []);
  return token;
}

export function EffectDraftRecovery() {
  // Preview ticks republish effectDraft with a fresh witness each time; only
  // the identity and phase fields below change what this section shows.
  const draft = useEditorStore(useShallow(state => state.effectDraft ? {
    token: state.effectDraft.token, phase: state.effectDraft.phase,
    layerId: state.effectDraft.layerId, nodeId: state.effectDraft.nodeId,
  } : null));
  const offeredToken = useOutlivingDraftToken();
  // A conflict needs its answer at once, hand down or not.
  const shown = draft !== null && (draft.phase === 'conflict' || draft.token === offeredToken);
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
  const buttonClass = 'btn btn-quiet focus-ring mo-press min-h-8 rounded border border-transparent bg-button-fill px-2 py-1 text-[11px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-[44px]';
  return <section ref={sectionRef} tabIndex={-1}
    className={shown ? 'mx-3 my-2 space-y-2 rounded border border-warn-border bg-warn-surface p-3' : announcement.text ? 'focus-ring rounded px-3 py-1 text-[11px] text-secondary' : 'sr-only'}
    aria-label={conflict ? EFFECT_DRAFT_COPY.conflictTitle : EFFECT_DRAFT_COPY.recoveryTitle}>
    {shown ? <>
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
