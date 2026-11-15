import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { Compositor } from '@/engine/Compositor';
import { subjectSelectionMode } from '@/lib/selection/subjectSelectionMode';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import type { SelectionCombineMode } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

type Service = ReturnType<typeof import('@/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost')['createCanvasSubjectSelection']>;

export function useSubjectSelectionCommand(renderer: RefObject<Compositor>, editIsActive: () => boolean, notify: (message: string) => void, markDirty: () => void) {
  const service = useRef<Service | null>(null);
  const loading = useRef<Promise<void> | null>(null);
  const mounted = useRef(true);
  const modifiers = useRef({ shiftKey: false, altKey: false });
  const ports = useRef({ editIsActive, notify, markDirty });
  ports.current = { editIsActive, notify, markDirty };
  useEffect(() => {
    mounted.current = true;
    const track = (event: KeyboardEvent | PointerEvent) => { modifiers.current = { shiftKey: event.shiftKey, altKey: event.altKey }; };
    const reset = () => { modifiers.current = { shiftKey: false, altKey: false }; };
    window.addEventListener('keydown', track, true);
    window.addEventListener('keyup', track, true);
    window.addEventListener('pointerdown', track, true);
    window.addEventListener('blur', reset);
    return () => {
      mounted.current = false; service.current?.dispose(); service.current = null;
      window.removeEventListener('keydown', track, true);
      window.removeEventListener('keyup', track, true);
      window.removeEventListener('pointerdown', track, true);
      window.removeEventListener('blur', reset);
    };
  }, []);
  return useCallback(async (target: 'subject' | 'background', mode?: SelectionCombineMode) => {
    const state = useEditorStore.getState(), document = state.document;
    const combineMode = mode ?? subjectSelectionMode(modifiers.current, state.toolOptions.selectionMode);
    const refused = (reason: string) => { ports.current.notify(reason); return { status: 'no-op' as const, reason }; };
    if (ports.current.editIsActive()) return refused(SUBJECT_SELECTION_COPY.busy);
    try {
      if (!service.current) {
        const pending = loading.current ??= import('@/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost').then(({ createCanvasSubjectSelection }) => {
          if (mounted.current) service.current = createCanvasSubjectSelection(() => renderer.current, () => ports.current.editIsActive(), message => ports.current.notify(message), () => ports.current.markDirty());
        });
        try { await pending; } finally { if (loading.current === pending) loading.current = null; }
      }
      if (useEditorStore.getState().document !== document || !service.current) return refused(SUBJECT_SELECTION_COPY.stale);
      return await service.current.select(target, combineMode);
    } catch { return refused(SUBJECT_SELECTION_COPY.unavailable); }
  }, [renderer]);
}
