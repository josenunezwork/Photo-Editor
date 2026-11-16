import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { Compositor } from '@/engine/Compositor';
import { subjectSelectionMode } from '@/lib/selection/subjectSelectionMode';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import type { SelectionCombineMode } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

type Controller = ReturnType<typeof import('@/ui/canvas/segmentation-lazy/subjectSelectionCanvas')['createCanvasSubjectSelectionController']>;
type Ports = { editIsActive: () => boolean; notify: (message: string) => void; markDirty: () => void; canWarm: () => boolean };

export function useSubjectSelectionCommand(renderer: RefObject<Compositor>, editIsActive: () => boolean, notify: (message: string) => void, markDirty: () => void,
  canWarm: () => boolean, beginBusy: (cancel: () => void, label: string) => () => void) {
  const controller = useRef<Controller | null>(null), loading = useRef<Promise<Controller> | null>(null);
  const mounted = useRef(true), active = useRef<AbortController | null>(null);
  const modifiers = useRef({ shiftKey: false, altKey: false });
  const ports = useRef<Ports>({ editIsActive, notify, markDirty, canWarm });
  ports.current = { editIsActive, notify, markDirty, canWarm };
  const photo = useEditorStore(state => state.document);
  const load = useCallback(() => loading.current ??= import('@/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost').then(module => {
    const result = module.createCanvasSubjectSelectionController(() => renderer.current, () => ports.current);
    if (!mounted.current) result.dispose();
    else controller.current = result;
    return result;
  }).catch((error: unknown) => { loading.current = null; throw error; }), [renderer]);
  useEffect(() => {
    mounted.current = true;
    const track = (event: KeyboardEvent | PointerEvent) => { modifiers.current = { shiftKey: event.shiftKey, altKey: event.altKey }; };
    const reset = () => { modifiers.current = { shiftKey: false, altKey: false }; };
    window.addEventListener('keydown', track, true);
    window.addEventListener('keyup', track, true);
    window.addEventListener('pointerdown', track, true);
    window.addEventListener('blur', reset);
    return () => {
      mounted.current = false; active.current?.abort(); controller.current?.dispose(); controller.current = null; loading.current = null;
      window.removeEventListener('keydown', track, true);
      window.removeEventListener('keyup', track, true);
      window.removeEventListener('pointerdown', track, true);
      window.removeEventListener('blur', reset);
    };
  }, []);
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
  return useCallback(async (target: 'subject' | 'background', mode?: SelectionCombineMode) => {
    if (active.current) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.busy };
    if (ports.current.editIsActive()) { ports.current.notify(SUBJECT_SELECTION_COPY.busy); return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.busy }; }
    const state = useEditorStore.getState(), document = state.document;
    const combineMode = mode ?? subjectSelectionMode(modifiers.current, state.toolOptions.selectionMode);
    const abort = new AbortController(); active.current = abort;
    controller.current?.pause();
    const endBusy = beginBusy(() => abort.abort(), SUBJECT_SELECTION_COPY.progress);
    try {
      const service = await load();
      if (abort.signal.aborted || !mounted.current) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.cancelled };
      if (useEditorStore.getState().document !== document) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.stale };
      return await service.select(target, combineMode, abort.signal);
    } catch { ports.current.notify(SUBJECT_SELECTION_COPY.unavailable); return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.unavailable }; }
    finally { endBusy(); if (active.current === abort) active.current = null; controller.current?.resume(); }
  }, [beginBusy, load]);
}
