import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { LAYER_OPACITY_DRAFT_COPY } from '@/lib/layer/layerOpacityDraftCopy';
import { useEditorStore } from '@/state/editorStore';
import { layerOpacityWitness, ownsLayerOpacityDraft, type LayerOpacityResult, type LayerOpacityToken } from '@/state/layerOpacityDraft';

type EditorState = ReturnType<typeof useEditorStore.getState>;
interface RecoveryIntent {
  token: LayerOpacityToken;
  documentId: string | null;
  replacementEpoch: number;
  revoked: boolean;
}
interface RecoveryFeedback {
  token: LayerOpacityToken;
  witness: ReturnType<typeof layerOpacityWitness>;
}

const CONTROL_SELECTOR = '[data-layer-opacity-control]';
const inControl = (target: EventTarget | null): boolean => target instanceof Element && target.closest(CONTROL_SELECTOR) !== null;

/**
 * True while a pointer is down on the opacity control or focus is inside it. The change is then the person's own, still
 * in hand, and ends by itself on release or blur. The release is heard on the window: it can land anywhere.
 */
function useOpacityControlHeld(): boolean {
  const [pointer, setPointer] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    const press = (event: PointerEvent) => { if (event.button === 0 && inControl(event.target)) setPointer(event.pointerId); };
    const release = (event: PointerEvent) => { setPointer(current => current === event.pointerId ? null : current); };
    const focus = (event: FocusEvent) => { setFocused(inControl(event.target)); };
    const blur = (event: FocusEvent) => { setFocused(inControl(event.relatedTarget)); };
    setFocused(inControl(document.activeElement));
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('focusin', focus, true);
    window.addEventListener('focusout', blur, true);
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('focusin', focus, true);
      window.removeEventListener('focusout', blur, true);
    };
  }, []);
  return pointer !== null || focused;
}

export function LayerOpacityRecovery() {
  const draft = useEditorStore(state => state.opacityDraft);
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
      const tokenChanged = state.opacityDraft?.token !== previous?.opacityDraft?.token;
      const intent = intentRef.current;
      if (intent && ((state.document?.id ?? null) !== intent.documentId
        || state.documentReplacementEpoch !== intent.replacementEpoch
        || (state.opacityDraft && state.opacityDraft.token !== intent.token))) intent.revoked = true;
      const feedback = feedbackRef.current;
      if (feedback && ((state.opacityDraft && state.opacityDraft.token !== feedback.token) || !ownsLayerOpacityDraft(feedback.witness, state))) {
        feedbackRef.current = null;
        announce('');
      }
      if (state.opacityDraft?.phase === 'conflict'
        && (contextChanged || tokenChanged || previous?.opacityDraft?.phase !== 'conflict')) {
        feedbackRef.current = null;
        announce(LAYER_OPACITY_DRAFT_COPY.conflictAnnouncement, true);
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

  const settle = (event: MouseEvent<HTMLButtonElement>, action: (token: LayerOpacityToken) => LayerOpacityResult) => {
    const before = useEditorStore.getState();
    if (!draft || before.opacityDraft?.token !== draft.token) return;
    const intent: RecoveryIntent = {
      token: draft.token, documentId: before.document?.id ?? null,
      replacementEpoch: before.documentReplacementEpoch, revoked: false,
    };
    intentRef.current = intent;
    const destination = sectionRef.current;
    const focused = document.activeElement;
    const button = event.currentTarget;
    const editor = focused instanceof HTMLElement ? focused.closest<HTMLElement>('[data-layer-opacity-control]') : null;
    const ownsFocus = focused === button || (editor !== null && before.activeLayerId === draft.requestedLayerId && !!destination?.parentElement?.contains(editor));
    let focusClaimed = false;
    const observeFocus = (focusEvent: FocusEvent) => { if (focusEvent.target !== focused) focusClaimed = true; };
    document.addEventListener('focusin', observeFocus, true);
    try {
      const result = action(intent.token);
      const after = useEditorStore.getState();
      if (intentRef.current !== intent || intent.revoked || (after.document?.id ?? null) !== intent.documentId
        || after.documentReplacementEpoch !== intent.replacementEpoch
        || (after.opacityDraft && after.opacityDraft.token !== intent.token)) return;
      const success = result.status === 'committed' || result.status === 'cancelled'
        || result.status === 'kept' || result.status === 'unchanged';
      if (success && (after.opacityDraft || result.undoReady === false)) return;
      const conflict = result.status === 'conflict' || after.opacityDraft?.phase === 'conflict';
      const text = conflict ? LAYER_OPACITY_DRAFT_COPY.conflictAnnouncement
        : result.status === 'committed' ? LAYER_OPACITY_DRAFT_COPY.finished
        : result.status === 'cancelled' ? LAYER_OPACITY_DRAFT_COPY.cancelled
          : result.status === 'kept' ? LAYER_OPACITY_DRAFT_COPY.kept
            : result.status === 'unchanged' ? LAYER_OPACITY_DRAFT_COPY.unchanged : LAYER_OPACITY_DRAFT_COPY.refused;
      const feedback = { token: intent.token, witness: layerOpacityWitness(after) };
      feedbackRef.current = feedback;
      announce(text, conflict);
      // This click owns the old editor focus. Retire its local handler by blur,
      // then return focus only while the exact settlement and focus still hold.
      if (success && ownsFocus && !focusClaimed && focused instanceof HTMLElement && focused === document.activeElement
        && document.hasFocus() && document.visibilityState === 'visible'
        && destination?.isConnected && sectionRef.current === destination && destination.getClientRects().length > 0
        && !destination.closest('[hidden], [inert], [aria-hidden="true"]')) {
        focused.blur();
        if (!focusClaimed && !intent.revoked && feedbackRef.current === feedback && destination.isConnected && sectionRef.current === destination
          && document.hasFocus() && document.visibilityState === 'visible'
          && destination.getClientRects().length > 0 && !destination.closest('[hidden], [inert], [aria-hidden="true"]')
          && ownsLayerOpacityDraft(feedback.witness, useEditorStore.getState())
          && (document.activeElement === document.body || document.activeElement === focused)) {
          destination.focus({ preventScroll: true });
        }
      }
    } finally {
      document.removeEventListener('focusin', observeFocus, true);
      if (intentRef.current === intent) intentRef.current = null;
    }
  };
  const conflict = draft?.phase === 'conflict';
  // Only a change nobody is holding needs its buttons; during a drag the box covered the rows being judged.
  const held = useOpacityControlHeld();
  const boxed = conflict || (draft !== null && !held);
  const buttonClass = 'btn btn-quiet focus-ring mo-press min-h-7 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-[44px]';
  return <section data-layer-opacity-recovery="true" ref={sectionRef} tabIndex={-1}
    className={boxed ? conflict ? 'absolute inset-x-0 top-full z-page space-y-2 rounded border border-warn-border bg-warn-surface p-2' : 'absolute inset-x-0 top-full z-page space-y-2 rounded bg-panel p-2' : announcement.text ? 'focus-ring absolute inset-x-0 top-full z-page rounded bg-panel p-2 text-[12px] text-secondary' : 'sr-only'}
    aria-label={conflict ? LAYER_OPACITY_DRAFT_COPY.conflictTitle : LAYER_OPACITY_DRAFT_COPY.recoveryTitle}>
    {boxed ? <>
      <h3 className={conflict ? 'text-[12px] font-medium text-primary' : 'sr-only'}>{conflict ? LAYER_OPACITY_DRAFT_COPY.conflictTitle : LAYER_OPACITY_DRAFT_COPY.activeTitle}</h3>
      <p className="text-[12px] leading-4 text-secondary">{conflict ? LAYER_OPACITY_DRAFT_COPY.conflictBody : LAYER_OPACITY_DRAFT_COPY.activeBody}</p>
      <div className="flex flex-wrap gap-2">
        {conflict ? <button className={buttonClass} type="button" onPointerDown={(event) => { if (event.button === 0) event.preventDefault(); }} onClick={(event) => settle(event, useEditorStore.getState().keepLayerOpacityCurrentState)}>{LAYER_OPACITY_DRAFT_COPY.keep}</button> : <>
          <button className={buttonClass} type="button" onPointerDown={(event) => { if (event.button === 0) event.preventDefault(); }} onClick={(event) => settle(event, useEditorStore.getState().commitLayerOpacityChange)}>{LAYER_OPACITY_DRAFT_COPY.finish}</button>
          <button className={buttonClass} type="button" onPointerDown={(event) => { if (event.button === 0) event.preventDefault(); }} onClick={(event) => settle(event, useEditorStore.getState().cancelLayerOpacityChange)}>{LAYER_OPACITY_DRAFT_COPY.cancel}</button>
        </>}
      </div>
    </> : null}
    <div role="status" aria-live="polite" aria-atomic="true" className={announcement.conflict ? 'sr-only' : 'text-[11px] text-secondary'}>
      <span key={announcement.sequence}>{announcement.text}</span>
    </div>
  </section>;
}
