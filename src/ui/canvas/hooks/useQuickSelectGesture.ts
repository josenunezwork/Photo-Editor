import { useEffect, useMemo, useRef, type MutableRefObject, type PointerEvent } from 'react';

import type { Document } from '@/model/Document';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { QuickSelectController, QuickSelectGesture, QuickSelectSource } from '@/tools/select/quickSelect/quickSelectController';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

export interface QuickSelectGesturePorts {
  readonly source: (document: Document) => QuickSelectSource | null;
  readonly preview: (selection: Selection | null) => void;
  readonly failed: () => void;
}

export interface QuickSelectBrush {
  /** Called as the pointer moves over the photo with no button down. Gets the photo ready for a press, once for each state of it. */
  hover: () => void;
  begin: (event: PointerEvent<HTMLElement>, point: LocalPoint, stroke: { readonly size: number; readonly subtract: boolean }) => void;
  move: (event: PointerEvent<HTMLElement>, point: LocalPoint) => boolean;
  end: (event: PointerEvent<HTMLElement>, cancelled: boolean) => boolean;
  /** Drops every stroke that has not reached History. */
  cancel: () => boolean;
  /** The pointer of a stroke still being painted. */
  pointerId: () => number | null;
}

/** Long enough for the tool switch to paint first, and for a tool only passed through to read nothing. */
const READY_AFTER_MS = 100;

/** The Quick Selection brush's press, drag and release. The photo is read soon after the brush is picked, or at the first hover. */
export function useQuickSelectGesture(active: boolean, portsRef: MutableRefObject<QuickSelectGesturePorts>): QuickSelectBrush {
  const controllerRef = useRef<Promise<QuickSelectController> | null>(null);
  const warmedRef = useRef<Document | null>(null);
  const gesturesRef = useRef<Set<QuickSelectGesture>>(new Set());

  const brush = useMemo<QuickSelectBrush>(() => {
    const controller = () => controllerRef.current ??= Promise.all([
      import('@/tools/select/quickSelect/quickSelectController'),
      typeof Worker === 'undefined' ? null : import('@/tools/select/quickSelect/quickSelectWorkerFactory'),
    ]).then(([{ createQuickSelectController }, factory]) => createQuickSelectController({
      document: () => useEditorStore.getState().document,
      source: (document) => portsRef.current.source(document),
      preview: (selection) => portsRef.current.preview(selection),
      commit: (selection) => { useEditorStore.getState().setSelectionDirect(selection, 'Quick selection'); },
      failed: () => portsRef.current.failed(),
    }, factory?.spawnQuickSelectWorker ?? null)).catch((error: unknown) => {
      controllerRef.current = null;
      throw error;
    });
    const painting = () => [...gesturesRef.current].find((gesture) => !gesture.released) ?? null;
    return {
      hover: () => {
        const { document } = useEditorStore.getState();
        if (!document || warmedRef.current === document || !portsRef.current.source(document)) return;
        warmedRef.current = document;
        // The press reports a failure; getting ready early may fail quietly.
        void controller().then((ready) => ready.warm()).catch(() => undefined);
      },
      begin: (event, point, { size, subtract }) => {
        const { document } = useEditorStore.getState();
        if (!document || painting()) return;
        const gesture: QuickSelectGesture = {
          pointerId: event.pointerId, documentId: document.id, points: [point], radius: size / 2, subtract,
          released: false, cancelled: false, wake: () => undefined,
        };
        gesturesRef.current.add(gesture);
        event.currentTarget.setPointerCapture(event.pointerId);
        void controller()
          .then((ready) => ready.run(gesture), () => portsRef.current.failed())
          .finally(() => { gesturesRef.current.delete(gesture); });
      },
      move: (event, point) => {
        const gesture = painting();
        if (gesture?.pointerId !== event.pointerId) return false;
        gesture.points.push(point);
        gesture.wake();
        return true;
      },
      end: (event, cancelled) => {
        const gesture = painting();
        if (gesture?.pointerId !== event.pointerId) return false;
        gesture.released = true;
        gesture.cancelled ||= cancelled;
        gesture.wake();
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        return true;
      },
      cancel: () => {
        const dropped = [...gesturesRef.current].filter((gesture) => !gesture.cancelled);
        for (const gesture of dropped) {
          gesture.cancelled = true;
          gesture.released = true;
          gesture.wake();
        }
        if (dropped.length > 0) portsRef.current.preview(null);
        return dropped.length > 0;
      },
      pointerId: () => painting()?.pointerId ?? null,
    };
  }, [portsRef]);

  // Putting the brush away frees the worker's copy of the photo, once a stroke still settling has landed.
  useEffect(() => {
    if (!active) return undefined;
    const gestures = gesturesRef.current;
    const getReady = setTimeout(brush.hover, READY_AFTER_MS);
    return () => {
      clearTimeout(getReady);
      const closing = controllerRef.current;
      controllerRef.current = null;
      warmedRef.current = null;
      if (!closing) return;
      for (const gesture of gestures) {
        if (!gesture.released) gesture.cancelled = true;
        gesture.released = true;
        gesture.wake();
      }
      void closing.then((controller) => controller.settled().then(controller.dispose), () => undefined);
    };
  }, [active, brush]);

  return brush;
}
