import { useEffect, useMemo, useRef, type DragEvent, type RefObject } from 'react';

import { canDragFileOut } from '@/lib/export/dragOut';
import type { DragOutFile } from '@/ui/canvas/hooks/dragOutFile';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { LAYER_DRAG_OUT_COPY as COPY } from './layerDragOutCopy';

/** A pointer going down the list makes no files; one that rests on a layer does. */
const REST_MS = 350;

type Leaving = { readonly carries: boolean; readonly words: string | null };

/**
 * Lets a dragged layer leave the window as a PNG. The drag inside the panel is untouched: the file is one more thing the
 * same drag carries, made while the pointer rests on the row, because it has to exist when the drag starts.
 */
export function useLayerDragOut(listRef: RefObject<HTMLDivElement>) {
  const actions = useCanvasActions();
  const file = useRef<DragOutFile | null>(null);
  const leaving = useRef<Leaving | null>(null);

  useEffect(() => {
    if (!actions || !canDragFileOut()) return undefined;
    let layerId = null as string | null;
    let timer = 0;
    let ended = false;
    const make = async () => {
      const wanted = layerId;
      const { DragOutFile: Maker } = await import('@/ui/canvas/hooks/dragOutFile');
      if (ended || wanted === null || wanted !== layerId || leaving.current) return;
      if (findLayerById(useEditorStore.getState().document?.layers, wanted)?.type === 'adjustment') return;
      file.current ??= new Maker();
      file.current.prepare(actions, wanted);
    };
    const makeAfter = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void make().catch(() => undefined); }, ms);
    };
    const over = (event: PointerEvent) => {
      const target = event.target instanceof Element && listRef.current?.contains(event.target) ? event.target : null;
      const next = target?.closest<HTMLElement>('[data-layer-id]')?.dataset.layerId ?? null;
      if (next === layerId || leaving.current) return;
      layerId = next;
      window.clearTimeout(timer);
      // Only a file nobody is waiting for any more is given up; a finished one stays until another layer needs its place.
      if (file.current && !file.current.isReady()) file.current.discard();
      if (next !== null && event.pointerType !== 'touch') makeAfter(REST_MS);
    };
    // A row that went away during its drag never reported the end of it.
    const down = (event: PointerEvent) => { leaving.current = null; over(event); if (layerId !== null && event.button === 0) makeAfter(0); };
    const unsubscribe = useEditorStore.subscribe((state, before) => {
      if (state.document === before.document) return;
      if (file.current?.isStale()) file.current.discard();
      if (layerId !== null) makeAfter(REST_MS);
    });
    window.document.addEventListener('pointerover', over, { passive: true });
    window.document.addEventListener('pointerdown', down, { capture: true, passive: true });
    return () => {
      ended = true;
      window.clearTimeout(timer);
      unsubscribe();
      window.document.removeEventListener('pointerover', over);
      window.document.removeEventListener('pointerdown', down, true);
      file.current?.discard();
    };
  }, [actions, listRef]);

  return useMemo(() => ({
    /** Called as a layer drag starts, once it is admitted. */
    start: (event: DragEvent<HTMLElement>, layerId: string, count: number): void => {
      leaving.current = null;
      const layer = findLayerById(useEditorStore.getState().document?.layers, layerId);
      if (!layer || !canDragFileOut()) return;
      const made = count === 1 && layer.type !== 'adjustment' ? file.current?.current(layerId) : null;
      if (made) file.current?.attach(event.dataTransfer, made);
      leaving.current = {
        carries: Boolean(made),
        words: made ? COPY.out(layer.name) : count > 1 ? COPY.several : layer.type === 'adjustment' ? COPY.adjustment : COPY.early(layer.name),
      };
    },
    carriesFile: (): boolean => leaving.current?.carries === true,
    /** What to say when the drag ended outside the window; undefined when it ended inside, as every drag used to. */
    end: (event: globalThis.DragEvent): string | null | undefined => {
      const left = leaving.current;
      leaving.current = null;
      const inside = event.clientX >= 0 && event.clientY >= 0 && event.clientX < window.innerWidth && event.clientY < window.innerHeight;
      if (!left || inside) return undefined;
      return left.carries && event.dataTransfer?.dropEffect === 'none' ? null : left.words;
    },
  }), []);
}
