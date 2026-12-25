import type { MutableRefObject } from 'react';

import type { CanvasDraftRestore } from '@/lib/shell/canvasDraftUndo';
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
  // A path taken up again is given up before any of its older points go.
  if (verticesOf(draft).length <= (draft.type === 'pen' && draft.continues ? draft.continues.startCount : 1)) return null;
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

/** First point put back on an empty canvas: keeps `live`'s vertex array so later Redo entries still match it. */
function restartedDraft(live: SteppedDraft): SteppedDraft {
  if (live.type === 'lasso') return { ...live };
  if (live.type === 'pen') return { ...live, drag: undefined };
  return { ...live, livePath: [], livePathFallback: false };
}

/**
 * Removes the last point of an unfinished Pen path or clicked lasso, and returns the way to put it back. That
 * holds only while the draft stays on its tool and document, has not been ended, and keeps the vertex array this
 * removal left. Taking the last point ends the draft for now, and Redo can start it again with that point.
 */
export function takeBackDraftPoint(live: SteppedDraft, { interactionRef, settle, end, restart, isAlive, canRestart }: {
  readonly interactionRef: MutableRefObject<CanvasInteraction>;
  /** Shows the draft after a step. It must keep the draft's vertex array. */
  readonly settle: (draft: SteppedDraft) => void;
  readonly end: (draft: SteppedDraft) => void;
  /** Starts the draft again with its first point, keeping that point's vertex array. */
  readonly restart: (draft: SteppedDraft) => void;
  /** False once Escape, Enter or a document switch has ended the draft for good; a tool change ends a lasso, not a path. */
  readonly isAlive: () => boolean;
  /** True when no other draft is live on the canvas. */
  readonly canRestart: () => boolean;
}): CanvasDraftRestore {
  const next = draftWithoutLastStep(live);
  if (!next) {
    end(live);
    const canRestore = (): boolean | 'never' => (!isAlive() ? 'never' : canRestart());
    return {
      canRestore,
      restore: () => {
        if (canRestore() !== true) return false;
        restart(restartedDraft(live));
        return true;
      },
    };
  }
  settle(next);
  const canRestore = (): boolean | 'never' => {
    if (!isAlive()) return 'never';
    const now = steppedDraft(interactionRef.current);
    return Boolean(now && verticesOf(now) === verticesOf(next));
  };
  return {
    canRestore,
    restore: () => {
      if (canRestore() !== true) return false;
      const now = steppedDraft(interactionRef.current);
      if (!now) return false;
      settle(draftWithStepBack(now, live));
      return true;
    },
  };
}
