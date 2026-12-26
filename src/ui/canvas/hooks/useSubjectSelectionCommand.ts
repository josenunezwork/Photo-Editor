import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { Compositor } from '@/engine/Compositor';
import { combineModeWithSelection, resolveModifierCombineMode } from '@/lib/selection/selectionInteraction';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import { asLoadFailure, needsConnection } from '@/lib/segmentation/modelStart';
import type { NotificationAction } from '@/lib/platform/notifications';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';
import type { SelectionCombineMode } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { SubjectNextStep, SubjectReview, SubjectReviewRequest } from '@/ui/canvas/segmentation-lazy/subjectSelectionCanvas';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

type Controller = ReturnType<typeof import('@/ui/canvas/segmentation-lazy/subjectSelectionCanvas')['createCanvasSubjectSelectionController']>;
type Ports = { editIsActive: () => boolean; notify: (message: string, action?: NotificationAction) => void; markDirty: () => void; canWarm: () => boolean };

export function useSubjectSelectionCommand(renderer: RefObject<Compositor>, editIsActive: () => boolean, notify: Ports['notify'], markDirty: () => void,
  canWarm: () => boolean, beginBusy: (cancel: () => void, label: string) => () => void, showReview: (review: SubjectReview | null) => void) {
  const controller = useRef<Controller | null>(null), loading = useRef<Promise<Controller> | null>(null);
  const mounted = useRef(true), active = useRef<AbortController | null>(null), inflight = useRef<Promise<unknown> | null>(null);
  const [review, setReview] = useState<SubjectReview | null>(null);
  const openedReview = useRef<SubjectReview | null>(null);
  const modifiers = useRef({ shiftKey: false, altKey: false });
  const ports = useRef<Ports>({ editIsActive, notify, markDirty, canWarm });
  ports.current = { editIsActive, notify, markDirty, canWarm };
  const photo = useEditorStore(state => state.document);
  const openReview = useCallback((next: SubjectReview | null) => {
    openedReview.current = next;
    setReview(next);
    showReview(next);
  }, [showReview]);
  /** Puts the cut-out away. One a person has worked on can be fetched back for as long as it fits the photo. */
  const closeReview = useCallback(() => {
    const closed = openedReview.current;
    if (!closed) return;
    openReview(null);
    if (closed.mend.canUndo && closed.fits()) {
      ports.current.notify(SUBJECT_SELECTION_COPY.mendClosed, {
        label: SUBJECT_SELECTION_COPY.mendBack,
        run: () => { if (closed.fits() && !ports.current.editIsActive()) openReview(closed); else ports.current.notify(SUBJECT_SELECTION_COPY.stale); },
      });
    }
  }, [openReview]);
  /** The person's own Cancel: back to where this was opened from, or away. */
  const cancelReview = useCallback(() => {
    const back = openedReview.current?.back;
    if (!back) { closeReview(); return; }
    openReview(null);
    back();
  }, [closeReview, openReview]);
  const keepReview = useCallback(() => {
    const kept = openedReview.current;
    if (!kept) return;
    // Taking it onward may open the next step or refuse with its reason; only a kept cut-out closes.
    let result: ReturnType<SubjectReview['keep']> | 'failed' = 'failed';
    try { result = kept.keep(); } catch { /* said below */ }
    if (result === 'kept') { if (openedReview.current === kept) openReview(null); }
    else if (result !== 'refused') ports.current.notify(result === 'changed' && !kept.fits() ? SUBJECT_SELECTION_COPY.stale : SUBJECT_SELECTION_COPY.busy);
  }, [openReview]);
  const load = useCallback(() => loading.current ??= import('@/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost').then(module => {
    const result = module.createCanvasSubjectSelectionController(() => renderer.current, () => ports.current);
    if (!mounted.current) result.dispose();
    else controller.current = result;
    return result;
  }).catch(async (error: unknown) => { loading.current = null; throw await asLoadFailure(error); }), [renderer]);
  useEffect(() => {
    mounted.current = true;
    const track = (event: KeyboardEvent | PointerEvent) => { modifiers.current = { shiftKey: event.shiftKey, altKey: event.altKey }; };
    const reset = () => { modifiers.current = { shiftKey: false, altKey: false }; };
    const trackBehindHub = 'records Shift and Alt for the next subject selection; changes nothing';
    const removeKeyDown = addCanvasKeyListener(window, 'keydown', track, { capture: true, runsBehindHub: trackBehindHub });
    const removeKeyUp = addCanvasKeyListener(window, 'keyup', track, { capture: true, runsBehindHub: trackBehindHub });
    window.addEventListener('pointerdown', track, true);
    window.addEventListener('blur', reset);
    return () => {
      mounted.current = false; active.current?.abort(); controller.current?.dispose(); controller.current = null; loading.current = null;
      removeKeyDown();
      removeKeyUp();
      window.removeEventListener('pointerdown', track, true);
      window.removeEventListener('blur', reset);
    };
  }, []);
  useEffect(() => useEditorStore.subscribe((state, previous) => {
    const opened = openedReview.current;
    if (opened && (!opened.fits() || state.quickMaskActive !== previous.quickMaskActive)) closeReview();
  }), [closeReview]);
  useEffect(() => {
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (!photo || (memory !== undefined && memory <= 4) || typeof window.requestIdleCallback !== 'function') return;
    let frame = 0, idle = 0, cancelled = false;
    // canWarm observes the compositor's dirty flag; two frames also allow the photo to reach the screen.
    const afterPaint = () => {
      if (!ports.current.canWarm() || document.hidden) { frame = requestAnimationFrame(afterPaint); return; }
      idle = window.requestIdleCallback(() => { if (!cancelled) void load().then(result => result.resume()).catch(() => undefined); });
    };
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(afterPaint); });
    return () => { cancelled = true; cancelAnimationFrame(frame); window.cancelIdleCallback(idle); controller.current?.pause(); };
  }, [load, photo]);
  const select = useCallback(async (
    target: 'subject' | 'background',
    mode?: SelectionCombineMode,
    reviewDetachedParts = true,
    next?: SubjectNextStep,
    options?: { readonly signal?: AbortSignal; readonly quiet?: boolean },
  ) => {
    if (options?.signal?.aborted) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.cancelled };
    if (active.current?.signal.aborted && inflight.current) {
      // Wait for an already-cancelled run to unwind its inner guard before starting a fresh find.
      await inflight.current.catch(() => undefined);
      if (options?.signal?.aborted || !mounted.current) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.cancelled };
    }
    if (active.current) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.busy };
    if (ports.current.editIsActive()) { ports.current.notify(SUBJECT_SELECTION_COPY.busy); return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.busy }; }
    closeReview();
    const state = useEditorStore.getState(), document = state.document;
    const combineMode = mode ?? combineModeWithSelection(resolveModifierCombineMode(modifiers.current, state.toolOptions.selectionMode), Boolean(document?.selection?.bounds));
    const abort = new AbortController(); active.current = abort;
    const onExternalAbort = () => { abort.abort(); };
    options?.signal?.addEventListener('abort', onExternalAbort, { once: true });
    controller.current?.pause();
    const endBusy = options?.quiet ? () => undefined : beginBusy(() => abort.abort(), SUBJECT_SELECTION_COPY.progress);
    let currentRun: Promise<unknown> | null = null;
    const run = (async () => {
      try {
        const service = await load();
        if (abort.signal.aborted || !mounted.current) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.cancelled };
        if (useEditorStore.getState().document !== document) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.stale };
        return await service.select(target, combineMode, abort.signal, reviewDetachedParts ? openReview : undefined, next);
      } catch (error) {
        if (abort.signal.aborted) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.cancelled };
        const reason = needsConnection(error) ? MODEL_START_COPY.message : SUBJECT_SELECTION_COPY.unavailable;
        ports.current.notify(reason);
        return { status: 'no-op' as const, reason };
      }
      finally {
        options?.signal?.removeEventListener('abort', onExternalAbort);
        endBusy();
        if (active.current === abort) active.current = null;
        if (inflight.current === currentRun) inflight.current = null;
        controller.current?.resume();
      }
    })();
    currentRun = run;
    inflight.current = run;
    return run;
  }, [beginBusy, closeReview, load, openReview]);
  /** Opens a cut-out a person already has, for mending by hand. */
  const mend = useCallback(async (request: SubjectReviewRequest) => {
    const { document } = useEditorStore.getState();
    try {
      const service = await load();
      if (!mounted.current || active.current || useEditorStore.getState().document !== document || ports.current.editIsActive()) return;
      const next = service.review(request);
      if (next) openReview(next);
    } catch { ports.current.notify(SUBJECT_SELECTION_COPY.unavailable); }
  }, [load, openReview]);
  return { select, review, mend, keepReview, cancelReview };
}
