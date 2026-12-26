import { useId, useLayoutEffect, useRef, useState, type ChangeEvent, type FocusEvent, type KeyboardEvent } from 'react';

import { isZoomPercentOutOfRange, nextZoomPercent, parseZoomPercentInput, parseZoomPercentRaw, ZOOM_PERCENT_MAX, ZOOM_PERCENT_MIN } from '@/lib/shell/viewportZoom';
import { finishViewportGlide } from '@/lib/shell/viewportGlide';
import type { ViewportZoomNavigationResult } from '@/lib/shell/viewportZoomNavigation';
import type { Viewport } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';

import { viewportZoomDraftCopy } from './viewportZoomDraftCopy';

type ZoomParser = 'finite-percent' | 'whole-percent';

interface ZoomDraftOptions {
  disabled: boolean;
  currentValue: string;
  parser: ZoomParser;
  applyPercent: (percent: number) => ViewportZoomNavigationResult;
  onConfirmed?: (zoom: number) => void;
  /** ArrowUp / ArrowDown in the field step the live zoom, as GIMP's and Photoshop's zoom combos do. */
  onStep?: (direction: 'in' | 'out') => void;
}

interface ZoomDraft {
  readonly input: HTMLInputElement;
  readonly documentId: string;
  readonly replacementEpoch: number;
  readonly zoom: number;
  readonly parser: ZoomParser;
  readonly applyPercent: (percent: number) => ViewportZoomNavigationResult;
  text: string;
  phase: 'editing' | 'settling';
  expectedZoom: number | null;
  observedViewport: Viewport;
  viewportPublications: number;
  interrupted: boolean;
}

function ownsDocument(draft: ZoomDraft): boolean {
  const state = useEditorStore.getState();
  return state.document?.id === draft.documentId
    && state.documentReplacementEpoch === draft.replacementEpoch;
}

/** The typed number before the parser's clamp; only used to say that a clamp happened. */
function rawDraftPercent(draft: ZoomDraft): number | null {
  return draft.parser === 'whole-percent' ? parseZoomPercentRaw(draft.text) : parseDraft(draft);
}

function parseDraft(draft: ZoomDraft): number | null {
  if (draft.parser === 'whole-percent') {
    return parseZoomPercentInput(draft.text);
  }
  const percent = draft.input.valueAsNumber;
  return draft.input.value.trim() !== '' && !draft.input.validity.badInput && Number.isFinite(percent)
    ? percent
    : null;
}

/** An edited field owns only its initiating document and numeric zoom; pan remains live. */
export function useViewportZoomDraft(options: ZoomDraftOptions) {
  const inputRef = useRef<HTMLInputElement>(null);
  const draftRef = useRef<ZoomDraft | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const mountedRef = useRef(false);
  const composingRef = useRef(false);
  const [text, setText] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Read by the store subscriber so a zoom with no notice showing schedules no render.
  const noticeShownRef = useRef(false);
  noticeShownRef.current = notice !== null;
  const noticeId = useId();

  useLayoutEffect(() => {
    mountedRef.current = true;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      const draft = draftRef.current;
      if (!draft) {
        if (!noticeShownRef.current) return;
        // A notice describes only the last typed attempt: once the zoom or the
        // document changes some other way, it no longer applies.
        if (state.viewport.zoom !== previous.viewport.zoom || state.document?.id !== previous.document?.id
          || state.documentReplacementEpoch !== previous.documentReplacementEpoch) {
          noticeShownRef.current = false;
          setNotice(null);
        }
        return;
      }
      const sameDocument = state.document?.id === draft.documentId
        && state.documentReplacementEpoch === draft.replacementEpoch;
      if (draft.phase === 'settling') {
        if (!sameDocument || optionsRef.current.disabled) draft.interrupted = true;
        if (state.viewport !== draft.observedViewport) {
          draft.viewportPublications += 1;
          if (draft.viewportPublications > 1 || state.viewport.zoom !== draft.expectedZoom) draft.interrupted = true;
          draft.observedViewport = state.viewport;
        }
        return;
      }
      if (!sameDocument || state.viewport.zoom !== draft.zoom || optionsRef.current.disabled) {
        draftRef.current = null;
        setText(null);
        setNotice(viewportZoomDraftCopy.retired);
      }
    });
    return () => {
      mountedRef.current = false;
      composingRef.current = false;
      draftRef.current = null;
      unsubscribe();
    };
  }, []);

  useLayoutEffect(() => {
    if (!options.disabled || !draftRef.current) return;
    draftRef.current = null;
    composingRef.current = false;
    setText(null);
    setNotice(viewportZoomDraftCopy.retired);
  }, [options.disabled]);

  const settle = (input: HTMLInputElement) => {
    const draft = draftRef.current;
    if (!draft || draft.phase !== 'editing' || draft.input !== input) return;
    if (!mountedRef.current || optionsRef.current.disabled || input.disabled || !input.isConnected
      || inputRef.current !== input || !ownsDocument(draft) || useEditorStore.getState().viewport.zoom !== draft.zoom) {
      draftRef.current = null;
      setText(null);
      setNotice(viewportZoomDraftCopy.retired);
      return;
    }
    const nextPercent = composingRef.current ? null : parseDraft(draft);
    if (nextPercent === null) {
      draftRef.current = null;
      setText(null);
      setNotice(viewportZoomDraftCopy.invalid);
      return;
    }

    const rawPercent = rawDraftPercent(draft);
    const nextZoom = Math.min(64, Math.max(0.02, nextPercent / 100));
    let result: ViewportZoomNavigationResult | null = null;
    draft.phase = 'settling';
    draft.expectedZoom = nextZoom;
    draft.observedViewport = useEditorStore.getState().viewport;
    draft.viewportPublications = 0;
    try {
      result = draft.applyPercent(nextPercent);
    } catch {
      // An unexpected adapter failure does not authorize another settlement.
    }
    const stateAfterApply = useEditorStore.getState();
    // The center-zoom adapter confirms camera publication; this observer rejects
    // additional camera transitions, including an equal-zoom pan away and back. Zero
    // publications is the confirmed no-op of asking for the camera already shown.
    const publicationConfirmed = result?.status === 'confirmed'
      && stateAfterApply.viewport === result.viewport && draft.observedViewport === result.viewport
      && draft.viewportPublications <= 1;
    const confirmed = mountedRef.current && !optionsRef.current.disabled && !draft.interrupted
      && inputRef.current === input && input.isConnected && ownsDocument(draft)
      && publicationConfirmed && stateAfterApply.viewport.zoom === nextZoom;
    if (draftRef.current === draft) draftRef.current = null;
    if (!mountedRef.current) return;
    setText(null);
    const clamped = rawPercent !== null && isZoomPercentOutOfRange(rawPercent);
    setNotice(confirmed
      ? (clamped ? viewportZoomDraftCopy.clamped(Math.round(nextZoom * 100)) : null)
      : viewportZoomDraftCopy.refused);
    if (confirmed) optionsRef.current.onConfirmed?.(nextZoom);
  };

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const currentOptions = optionsRef.current;
    if (!mountedRef.current || currentOptions.disabled || input.disabled || inputRef.current !== input) return;
    let draft = draftRef.current;
    if (draft?.phase === 'settling') return;
    if (!draft) {
      // Typing right after a step or Fit: the view must be at rest, or its next frame would retire the entry.
      finishViewportGlide();
      const state = useEditorStore.getState();
      if (!state.document) return;
      draft = {
        input,
        documentId: state.document.id,
        replacementEpoch: state.documentReplacementEpoch,
        zoom: state.viewport.zoom,
        parser: currentOptions.parser,
        applyPercent: currentOptions.applyPercent,
        text: input.value,
        phase: 'editing',
        expectedZoom: null,
        observedViewport: state.viewport,
        viewportPublications: 0,
        interrupted: false,
      };
      draftRef.current = draft;
    }
    if (draft.input !== input) return;
    draft.text = input.value;
    setText(input.value);
    setNotice(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const isArrow = event.key === 'ArrowUp' || event.key === 'ArrowDown';
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
      || composingRef.current || event.ctrlKey || event.metaKey
      || ((event.shiftKey || event.altKey) && !isArrow)
      || (event.key !== 'Enter' && event.key !== 'Escape' && !isArrow)) return;
    if (isArrow) {
      const { applyPercent, onStep, disabled } = optionsRef.current;
      if (!event.shiftKey && !event.altKey && !onStep) return;
      event.preventDefault();
      event.stopPropagation();
      if (disabled || draftRef.current?.phase === 'settling') return;
      // A step starts from the live zoom, so a typed draft is dropped first and
      // the field then shows the stepped value. Focus stays in the field.
      draftRef.current = null;
      setText(null);
      setNotice(null);
      const direction = event.key === 'ArrowUp' ? 'in' : 'out';
      if (event.shiftKey) {
        finishViewportGlide();
        const zoom = useEditorStore.getState().viewport.zoom;
        // Two zoom stops (~2× / 0.5×), so Shift is always a larger step than plain Arrow.
        const next = nextZoomPercent(nextZoomPercent(zoom, direction) / 100, direction);
        applyPercent(next);
      } else if (event.altKey) {
        finishViewportGlide();
        const current = Math.round(useEditorStore.getState().viewport.zoom * 100);
        const next = Math.min(ZOOM_PERCENT_MAX, Math.max(ZOOM_PERCENT_MIN, current + (direction === 'in' ? 1 : -1)));
        applyPercent(next);
      } else {
        onStep?.(direction);
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (event.key === 'Escape') {
      draftRef.current = null;
      setText(null);
      setNotice(null);
      event.currentTarget.blur();
      return;
    }
    try {
      settle(event.currentTarget);
    } finally {
      event.currentTarget.blur();
    }
  };

  return {
    inputRef,
    value: text ?? options.currentValue,
    notice,
    noticeId,
    onChange,
    onKeyDown,
    onBlur: (event: FocusEvent<HTMLInputElement>) => {
      settle(event.currentTarget);
      composingRef.current = false;
    },
    onFocus: (event: FocusEvent<HTMLInputElement>) => event.currentTarget.select(),
    onCompositionStart: () => { composingRef.current = true; },
    onCompositionEnd: () => { composingRef.current = false; },
  };
}
