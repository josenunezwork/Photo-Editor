/** The wheel and the trackpad over the photo: which view changes they ask for, and one of them per frame. */
import { useEffect, useRef, type MutableRefObject, type RefObject } from 'react';

import { glideViewportChange } from '@/lib/shell/viewportGlide';
import type { Document as EditorDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { useNativeWheelRef } from '@/ui/hooks/useNativeWheelRef';

import { nextWheelRun, panWithinReach, queueWheelStep, wheelStep, type WheelRun, type WheelStep } from './canvasNavigation';
import { isCanvasToolTarget } from './useCanvasPointerBoundary';

/** Notches follow each other faster than a glide lasts; starting each most of a frame in keeps a spin even. */
const NOTCH_HEAD_START_MS = 12;

export interface CanvasWheelPorts {
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly document: EditorDocument | null;
  readonly getLocalPoint: (clientX: number, clientY: number) => LocalPoint;
  /** Settles a drag in flight before the view moves under it. */
  readonly onStep: () => void;
  readonly tabOperationBusyRef: MutableRefObject<boolean>;
  readonly zoomByAt: (factor: number, at: LocalPoint) => void;
}

/** `wheelQueueRef` holds the steps not yet drawn; a press empties it. */
export function useCanvasWheel(wheelQueueRef: MutableRefObject<readonly WheelStep[]>, ports: CanvasWheelPorts): void {
  const { containerRef, document, getLocalPoint, onStep, tabOperationBusyRef, zoomByAt } = ports;
  const wheelRunRef = useRef<WheelRun | null>(null);
  const wheelFrameRef = useRef(0);

  const applyWheelStep = (step: WheelStep) => {
    if (step.glide) {
      // Each notch builds on where the last one was heading, so a fast spin travels as far as it always did.
      glideViewportChange(useEditorStore.getState, () => applyWheelStep({ ...step, glide: false }), NOTCH_HEAD_START_MS);
      return;
    }
    if (step.kind === 'zoom') {
      zoomByAt(step.factor, step);
      return;
    }
    const { viewport: live, document: liveDocument, canvasSize, setViewport } = useEditorStore.getState();
    if (liveDocument) {
      setViewport(panWithinReach(live, { panX: live.panX + step.dx, panY: live.panY + step.dy }, liveDocument, canvasSize));
    }
  };
  // Each view change re-renders the canvas. The first step shows at once; the rest of a burst share one change per frame.
  const drawWheelFrame = (documentId: string) => {
    wheelFrameRef.current = window.requestAnimationFrame(() => {
      wheelFrameRef.current = 0;
      const queue = wheelQueueRef.current;
      wheelQueueRef.current = [];
      const live = useEditorStore.getState();
      // Fit pressed, another photo opened or a tab switch under way: the steps were aimed at a view that is gone.
      if (!queue.length || tabOperationBusyRef.current || live.viewportFollowsCanvas || live.document?.id !== documentId) return;
      queue.forEach(applyWheelStep);
      drawWheelFrame(documentId);
    });
  };
  useEffect(() => () => {
    window.cancelAnimationFrame(wheelFrameRef.current);
    wheelFrameRef.current = 0;
    wheelQueueRef.current = [];
  }, [wheelQueueRef]);

  const setWheelTarget = useNativeWheelRef((event) => {
    const workspace = containerRef.current;
    const zoomsPhoto = document && workspace && isCanvasToolTarget({ target: event.target, currentTarget: workspace });
    if (!zoomsPhoto && !event.ctrlKey) return;
    event.preventDefault();
    if (!zoomsPhoto) return;
    if (!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) wheelRunRef.current = nextWheelRun(event, wheelRunRef.current);
    const asked = wheelStep(event, wheelRunRef.current, getLocalPoint(event.clientX, event.clientY),
      { width: workspace.clientWidth, height: workspace.clientHeight });
    if (!asked) return;
    // Under a held button the photo would slide beneath the stroke or drag, so the step lands at once.
    const step = event.buttons ? { ...asked, glide: false } : asked;
    onStep();
    if (wheelFrameRef.current) {
      wheelQueueRef.current = queueWheelStep(wheelQueueRef.current, step);
      return;
    }
    applyWheelStep(step);
    drawWheelFrame(document.id);
  });
  useEffect(() => {
    setWheelTarget(containerRef.current);
    return () => setWheelTarget(null);
  }, [containerRef, setWheelTarget]);
}
