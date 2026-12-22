import type { MutableRefObject } from 'react';

import type { RestoreCanvasDraft } from '@/lib/shell/canvasDraftUndo';
import type { PointShape } from '@/model/Selection';

import type { CanvasInteraction, MagneticLassoInteraction, PenInteraction } from './interactionTypes';

type PolygonLassoInteraction = Extract<CanvasInteraction, { type: 'lasso' }> & { mode: 'polygon' };
/** The drafts a person builds one click at a time: each click is one Undo step. */
export type SteppedDraft = PenInteraction | PolygonLassoInteraction | MagneticLassoInteraction;

export function steppedDraft(interaction: CanvasInteraction): SteppedDraft | null {
  if (interaction?.type === 'pen' || interaction?.type === 'magneticLasso') return interaction;
  return interaction?.type === 'lasso' && interaction.mode === 'polygon' ? interaction as PolygonLassoInteraction : null;
}

const verticesOf = (draft: SteppedDraft): readonly PointShape[] => draft.type === 'lasso' ? draft.points : draft.anchors;

function draftWithoutLastStep(draft: SteppedDraft): SteppedDraft | null {
  if (verticesOf(draft).length <= 1) return null;
  if (draft.type === 'lasso') return { ...draft, points: draft.points.slice(0, -1) };
  if (draft.type === 'pen') return { ...draft, anchors: draft.anchors.slice(0, -1), drag: undefined };
  return { ...draft, anchors: draft.anchors.slice(0, -1), segments: draft.segments.slice(0, -1), livePath: [], livePathFallback: false };
}

/** `fuller` as it was before its last step was removed, under the pointer where it is now. */
function draftWithStepBack(live: SteppedDraft, fuller: SteppedDraft): SteppedDraft {
  if (fuller.type === 'lasso') return { ...fuller, preview: live.type === 'lasso' ? live.preview : fuller.preview };
  const cursor = live.type === 'lasso' ? fuller.cursor : live.cursor;
  if (fuller.type === 'pen') return { ...fuller, cursor, drag: undefined };
  return { ...fuller, cursor, livePath: [], livePathFallback: false };
}

/**
 * Removes the last point of an unfinished Pen path or clicked lasso, and returns the way to put it back. That
 * holds only while the draft still has the vertex array this removal left: placing or reshaping a point makes a
 * new one. Taking the last point ends the draft for good.
 */
export function takeBackDraftPoint(live: SteppedDraft, { interactionRef, settle, end }: {
  readonly interactionRef: MutableRefObject<CanvasInteraction>;
  /** Shows the draft after a step. It must keep the draft's vertex array. */
  readonly settle: (draft: SteppedDraft) => void;
  readonly end: (draft: SteppedDraft) => void;
}): RestoreCanvasDraft | void {
  const next = draftWithoutLastStep(live);
  if (!next) { end(live); return; }
  settle(next);
  return () => {
    const now = steppedDraft(interactionRef.current);
    if (!now || verticesOf(now) !== verticesOf(next)) return false;
    settle(draftWithStepBack(now, live));
    return true;
  };
}
