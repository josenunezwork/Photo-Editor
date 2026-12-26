import type { MutableRefObject } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { applyLiquifyHoldStep, liquifyGridRectToPixelRect } from '@/tools/paint/liquify';
import type { DrawableTarget } from '@/ui/canvas/pixelOps/coverage';

import type { LiquifySession } from './interactionTypes';

/** A click shorter than this stays the single dab it always was. */
const HOLD_STARTS_MS = 120;
/** What a held brush does in a second, in dabs. */
const DABS_PER_SECOND = 3;
/** A frame that came late does no more than this much work, so the picture never jumps. */
const LONGEST_STEP_MS = 50;

const brushRadius = (session: LiquifySession): number => (
  Math.max(1, useEditorStore.getState().toolOptions.liquifySize * session.brushScale / 2)
);

/**
 * Twirl, Grow and Shrink work by time. A hand that only trembles must not add a whole dab with every pointer event, so
 * the drag adds its next one after a quarter of the brush, the spacing `applyLiquifyPath` uses.
 */
export function isLiquifyHoldStep(session: LiquifySession): boolean {
  if (useEditorStore.getState().toolOptions.liquifyMode === 'push') return false;
  const { holdPoint, lastLayerPoint } = session;
  return Math.hypot(holdPoint.x - lastLayerPoint.x, holdPoint.y - lastLayerPoint.y) < brushRadius(session) * 0.25;
}

/** Keeps the brush working at the pointer, frame by frame, until its stroke is finished or cancelled. */
export function holdLiquify(
  session: LiquifySession,
  sessionRef: MutableRefObject<LiquifySession | null>,
  getTarget: () => DrawableTarget | null,
  dirtyRef: MutableRefObject<boolean>,
): void {
  let last = performance.now() + HOLD_STARTS_MS;
  const frame = (now: number) => {
    if (sessionRef.current !== session) return;
    requestAnimationFrame(frame);
    const elapsed = Math.min(LONGEST_STEP_MS, now - last);
    if (elapsed <= 0) return;
    last = now;
    const { toolOptions, resourceBridge } = useEditorStore.getState();
    const target = getTarget();
    if (!resourceBridge || target?.kind !== 'layer' || target.layer.id !== session.layerId
      || target.width !== session.width || target.height !== session.height) return;
    const { field, gridScale, holdPoint } = session;
    const gridRect = applyLiquifyHoldStep(field, {
      x: holdPoint.x * gridScale, y: holdPoint.y * gridScale, radius: brushRadius(session) * gridScale,
      strength: toolOptions.liquifyStrength / 100, mode: toolOptions.liquifyMode,
      selectionWeight: session.selectionWeight, reverse: session.invertMode,
    }, elapsed / 1000 * DABS_PER_SECOND);
    const pixelRect = gridRect && liquifyGridRectToPixelRect(gridRect, field.width, field.height, session.width, session.height);
    if (!pixelRect) return;
    resourceBridge.applyDisplacementWarp(session.layerId, session.backupId, field.width, field.height, field.data, { gridRect, pixelRect });
    dirtyRef.current = true;
  };
  requestAnimationFrame(frame);
}
