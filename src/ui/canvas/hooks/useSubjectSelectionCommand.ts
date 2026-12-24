import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { Compositor } from '@/engine/Compositor';
import { combineModeWithSelection, resolveModifierCombineMode } from '@/lib/selection/selectionInteraction';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import { asLoadFailure, needsConnection } from '@/lib/segmentation/modelStart';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';
import type { Selection, SelectionCombineMode } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { ReviewedSubjectReceiver, SubjectPartsChoice, SubjectPartsReview } from '@/ui/canvas/segmentation-lazy/subjectSelectionCanvas';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

type Controller = ReturnType<typeof import('@/ui/canvas/segmentation-lazy/subjectSelectionCanvas')['createCanvasSubjectSelectionController']>;
type Ports = { editIsActive: () => boolean; notify: (message: string) => void; markDirty: () => void; canWarm: () => boolean };

export function useSubjectSelectionCommand(renderer: RefObject<Compositor>, editIsActive: () => boolean, notify: (message: string) => void, markDirty: () => void,
  canWarm: () => boolean, beginBusy: (cancel: () => void, label: string) => () => void, showPreview: (selection: Selection | null) => void) {
  const controller = useRef<Controller | null>(null), loading = useRef<Promise<Controller> | null>(null);
  const mounted = useRef(true), active = useRef<AbortController | null>(null);
  const pendingReview = useRef<SubjectPartsReview | null>(null);
  const [review, setReview] = useState<{ mode: SelectionCombineMode; choice: SubjectPartsChoice; actionLabel?: string } | null>(null);
  const reviewActionLabel = useRef<string>();
  const modifiers = useRef({ shiftKey: false, altKey: false });
  const ports = useRef<Ports>({ editIsActive, notify, markDirty, canWarm });
  ports.current = { editIsActive, notify, markDirty, canWarm };
  const photo = useEditorStore(state => state.document);
  const closeReview = useCallback(() => {
    if (!pendingReview.current) return;
    pendingReview.current = null;
    setReview(null);
    showPreview(null);
  }, [showPreview]);
  const choose = useCallback((choice: SubjectPartsChoice) => {
    const pending = pendingReview.current;
    if (!pending) return;
    showPreview(pending.preview(choice));
    setReview({ mode: pending.mode, choice, actionLabel: reviewActionLabel.current });
  }, [showPreview]);
  const keepReview = useCallback(() => {
    const pending = pendingReview.current;
    if (!pending) return;
    closeReview();
    try {
      if (!pending.keep()) ports.current.notify(SUBJECT_SELECTION_COPY.stale);
    } catch { ports.current.notify(SUBJECT_SELECTION_COPY.busy); }
  }, [closeReview]);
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
    if (state.document !== previous.document || state.documentReplacementEpoch !== previous.documentReplacementEpoch
      || state.hubOpen !== previous.hubOpen || state.quickMaskActive !== previous.quickMaskActive
      || state.studioPublicationTransitionQuarantine !== previous.studioPublicationTransitionQuarantine) closeReview();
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
  const select = useCallback(async (target: 'subject' | 'background', mode?: SelectionCombineMode, reviewDetachedParts = true, next?: { accept: ReviewedSubjectReceiver; label: string }) => {
    if (active.current) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.busy };
    if (ports.current.editIsActive()) { ports.current.notify(SUBJECT_SELECTION_COPY.busy); return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.busy }; }
    closeReview();
    const state = useEditorStore.getState(), document = state.document;
    const combineMode = mode ?? combineModeWithSelection(resolveModifierCombineMode(modifiers.current, state.toolOptions.selectionMode), Boolean(document?.selection?.bounds));
    const abort = new AbortController(); active.current = abort;
    controller.current?.pause();
    const endBusy = beginBusy(() => abort.abort(), SUBJECT_SELECTION_COPY.progress);
    try {
      const service = await load();
      if (abort.signal.aborted || !mounted.current) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.cancelled };
      if (useEditorStore.getState().document !== document) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.stale };
      return await service.select(target, combineMode, abort.signal, reviewDetachedParts ? pending => {
        reviewActionLabel.current = next?.label;
        pendingReview.current = pending;
        choose('all');
      } : undefined, next?.accept);
    } catch (error) {
      const reason = needsConnection(error) ? MODEL_START_COPY.message : SUBJECT_SELECTION_COPY.unavailable;
      ports.current.notify(reason);
      return { status: 'no-op' as const, reason };
    }
    finally { endBusy(); if (active.current === abort) active.current = null; controller.current?.resume(); }
  }, [beginBusy, choose, closeReview, load]);
  return { select, review, choose, keepReview, closeReview };
}
