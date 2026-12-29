import { useEffect, useRef, type MutableRefObject } from 'react';

import { canvasPointMoveOf, tiePointMove, type CanvasPointMove } from '@/lib/document/canvasPointMoves';
import { followPixelMoves } from '@/lib/document/layerPixelRecord';
import type { ShowNotification } from '@/lib/platform/notifications';
import { carryDraftPointTime } from '@/lib/shell/canvasDraftUndo';
import { moveCloneSource } from '@/lib/shell/cloneSource';
import { penDraftToVectorPath } from '@/lib/shell/penDraft';
import { publishActivePenDraft } from '@/lib/text/activePenDraft';
import type { ToolId } from '@/model/toolRegistry';
import type { Point, Size } from '@/model/types';
import { historyBaselineToken, type HistoryState } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import { penPathLeftBehindMessage } from '@/ui/canvas/textEditCopy';
import { TOOL_CANVAS } from '@/ui/canvas/toolCanvas';

import type { CanvasInteraction, PenDraftAnchor, PenInteraction } from './interactionTypes';

/** The Pen, and the tools that only move the view: an unfinished path stays up under them, as an open crop does. */
export function showsPenPath(tool: ToolId): boolean {
  return tool === 'pen' || TOOL_CANVAS[tool].onlyMovesView;
}

interface KeptPath { readonly path: PenInteraction; readonly size: Size }
interface PointStep { readonly move: CanvasPointMove; readonly way: 'forward' | 'back' }

/** Where each anchor, and each anchor array, went by a step and came from: Redo and Undo know a point by its object. */
const places = new WeakMap<CanvasPointMove, Record<PointStep['way'], WeakMap<object, object>>>();

function movedAnchors(anchors: PenDraftAnchor[], { move, way }: PointStep): PenDraftAnchor[] {
  const known = places.get(move) ?? { forward: new WeakMap(), back: new WeakMap() };
  places.set(move, known);
  const placed = <Value extends object>(value: Value, make: () => Value): Value => {
    const there = known[way].get(value) as Value | undefined;
    if (there) return there;
    const next = make();
    known[way].set(value, next);
    known[way === 'forward' ? 'back' : 'forward'].set(next, value);
    return next;
  };
  return placed(anchors, () => anchors.map((anchor) => placed(anchor, () => {
    const next: PenDraftAnchor = { ...anchor, ...move[way](anchor) };
    if (anchor.hIn) next.hIn = move[way](anchor.hIn);
    if (anchor.hOut) next.hOut = move[way](anchor.hOut);
    carryDraftPointTime(anchor, next);
    return next;
  })));
}

const sameSize = (a: Size, b: Size) => a.w === b.w && a.h === b.h;
const openPhoto = () => {
  const { document } = useEditorStore.getState();
  return document && { id: document.id, size: { w: document.width, h: document.height } };
};

/** The whole-photo steps between two states of one photo's History, in the order they ran. */
function pointStepsBetween(before: HistoryState, after: HistoryState): PointStep[] {
  const top = after.undoStack.at(-1);
  if (top && !before.undoStack.includes(top) && !before.redoStack.includes(top)) tiePointMove(top);
  const undone = before.undoStack.filter((command) => !after.undoStack.includes(command) && after.redoStack.includes(command)).reverse();
  const done = after.undoStack.filter((command) => !before.undoStack.includes(command) && (command === top || before.redoStack.includes(command)));
  return [...undone.map((command) => ({ command, way: 'back' as const })), ...done.map((command) => ({ command, way: 'forward' as const }))]
    .flatMap(({ command, way }) => {
      const move = canvasPointMoveOf(command);
      return move ? [{ move, way }] : [];
    });
}

/** Whether the steps, one after the other, lead a photo of the size `at` to the size `now`. */
function stepsLeadTo(at: Size, steps: readonly PointStep[], now: Size): boolean {
  for (const { move, way } of steps) {
    if (!sameSize(at, way === 'forward' ? move.from : move.to)) return false;
    at = way === 'forward' ? move.to : move.from;
  }
  return sameSize(at, now);
}

/** The path where the steps took the picture, or `null` when they do not account for the photo's new size. */
function followPhoto({ path, size }: KeptPath, steps: readonly PointStep[], now: Size): KeptPath | null {
  if (!stepsLeadTo(size, steps, now)) return null;
  const anchors = steps.reduce(movedAnchors, path.anchors);
  return { path: anchors === path.anchors ? path : { ...path, anchors, cursor: null, drag: undefined }, size: now };
}

/**
 * Puts an unfinished Pen path away when another tool or photo takes the canvas, and brings it back when the Pen
 * returns to the photo it was drawn on. The anchor array is handed back unchanged: Undo and Redo know each point
 * by its anchor object, so a copy would lose their place. A crop, a resize or a turn of the photo moves the path
 * with the picture, shown or put away, and Undo of it moves the path back. The source of Clone and Healing goes along.
 */
export function usePenPutAway({ activeTool, cloneAlignedOffsetRef, containerRef, documentId, interactionRef, setInteraction, showToast }: {
  activeTool: ToolId;
  cloneAlignedOffsetRef: MutableRefObject<Point | null>;
  containerRef: MutableRefObject<HTMLElement | null>;
  documentId: string | null;
  interactionRef: MutableRefObject<CanvasInteraction>;
  setInteraction: (next: CanvasInteraction) => void;
  showToast: ShowNotification;
}): void {
  const keptRef = useRef(new Map<string, KeptPath>());
  /** The photo the live path was drawn on; `documentId` has already moved on when a switch is noticed. */
  const drawnOnRef = useRef(documentId);
  /** The open photo, at the size its paths were last placed for. */
  const photoRef = useRef(openPhoto());
  /** The photo just left, so a path still on the canvas is put away with the size it was placed for. */
  const leftRef = useRef(photoRef.current);
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  useEffect(() => useEditorStore.subscribe((state, previous) => {
    const photo = photoRef.current;
    if (state.document?.id !== photo?.id) {
      if (photo && photo.id === drawnOnRef.current) leftRef.current = photo;
      photoRef.current = openPhoto();
      return;
    }
    if (state.history === previous.history || !photo) return;
    followPixelMoves(photo.id, previous.history, state.history,
      previous.history.undoStack.length > 0 && historyBaselineToken(previous.history) !== historyBaselineToken(state.history));
    // A step on the whole photo has moved what was saved: one left with nothing is said now, while Undo is near.
    const saved = previous.savedSelections[photo.id], step = state.history.undoStack.at(-1);
    if (saved && step && saved !== state.savedSelections[photo.id]
      && !previous.history.undoStack.includes(step) && !previous.history.redoStack.includes(step)) {
      void import('@/ui/canvas/emptiedSavedSelections').then(({ tellEmptiedSavedSelections }) => { tellEmptiedSavedSelections(showToastRef.current, saved, step); });
    }
    const now = openPhoto()!;
    photoRef.current = now;
    const steps = pointStepsBetween(previous.history, state.history);
    if (steps.length === 0 && sameSize(photo.size, now.size)) return;
    if (state.cloneSource?.documentId === now.id) {
      const moved = stepsLeadTo(photo.size, steps, now.size)
        ? moveCloneSource(state.cloneSource, cloneAlignedOffsetRef.current, steps.map(({ move, way }) => move[way])) : null;
      cloneAlignedOffsetRef.current = moved?.alignedOffset ?? null;
      state.setCloneSource(moved?.source ?? null);
    }
    const open = interactionRef.current;
    const live = open?.type === 'pen' && drawnOnRef.current === now.id ? open : null;
    const kept = live ? { path: live, size: photo.size } : keptRef.current.get(now.id);
    if (!kept) return;
    const followed = followPhoto(kept, steps, now.size);
    if (live) {
      interactionRef.current = followed?.path ?? null;
      setInteraction(interactionRef.current);
    } else if (followed) keptRef.current.set(now.id, followed);
    else keptRef.current.delete(now.id);
    if (!followed) showToastRef.current(penPathLeftBehindMessage, 'info');
  }), [cloneAlignedOffsetRef, interactionRef, setInteraction]);

  useEffect(() => {
    const drawnOn = drawnOnRef.current;
    drawnOnRef.current = documentId;
    const open = interactionRef.current;
    if (open?.type === 'pen') {
      if (drawnOn === documentId && showsPenPath(activeTool)) return;
      if (open.drag && containerRef.current?.hasPointerCapture(open.drag.pointerId)) containerRef.current.releasePointerCapture(open.drag.pointerId);
      const drawnPhoto = [photoRef.current, leftRef.current].find((photo) => photo?.id === drawnOn);
      if (drawnPhoto) keptRef.current.set(drawnPhoto.id, { path: { ...open, cursor: null, drag: undefined }, size: drawnPhoto.size });
      interactionRef.current = null;
      setInteraction(null);
    }
    if (activeTool !== 'pen' || !documentId) return;
    const kept = keptRef.current.get(documentId);
    if (!kept) return;
    keptRef.current.delete(documentId);
    if (photoRef.current && !sameSize(kept.size, photoRef.current.size)) {
      showToastRef.current(penPathLeftBehindMessage, 'info');
      return;
    }
    interactionRef.current = kept.path;
    setInteraction(kept.path);
  }, [activeTool, containerRef, documentId, interactionRef, setInteraction]);

  // After every change of the path: the options row offers to put text on it.
  useEffect(() => {
    const drawn = () => { const open = interactionRef.current; return open?.type === 'pen' && open.anchors.length >= 2 ? open : null; };
    const open = drawn();
    publishActivePenDraft(open && {
      key: open.anchors,
      closed: open.closed,
      read: () => { const live = drawn(); return live && penDraftToVectorPath(live.anchors, live.closed); },
      clear: () => {
        interactionRef.current = null;
        setInteraction(null);
        publishActivePenDraft(null);
      },
    });
  });
  useEffect(() => () => publishActivePenDraft(null), []);
}
