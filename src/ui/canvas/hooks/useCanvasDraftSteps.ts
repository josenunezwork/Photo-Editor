import { useCallback, useEffect, useLayoutEffect, useRef, type MutableRefObject } from 'react';

import { useCanvasDraftHistoryStore } from '@/lib/shell/canvasDraftHistory';
import {
  commandChordSurvivesBoundary,
  documentHistoryShortcut,
  editorSurfaceKeysSuspended,
  isStandardEditableTarget,
  shouldIgnoreGlobalEditorKeymapEvent,
} from '@/lib/shell/shortcutBoundaries';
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
 * While a Pen path or a clicked lasso is unfinished, Undo removes its last point and Redo puts it back; the
 * document's own History is not read or written. With no points left the draft is over, and the next press
 * is the document's Undo.
 */
export function useCanvasDraftSteps({ interaction, interactionRef, settle, end }: {
  interaction: CanvasInteraction;
  interactionRef: MutableRefObject<CanvasInteraction>;
  /** Shows the draft after a step. It must keep the draft's vertex array: Redo recognizes the draft by it. */
  settle: (draft: SteppedDraft, shiftKey: boolean) => void;
  end: (draft: SteppedDraft) => void;
}) {
  // Each entry names the vertex array its removal left behind. Placing or reshaping a point makes a new
  // array, which retires every entry without the pointer code having to clear anything.
  const removedRef = useRef<{ readonly left: readonly PointShape[]; readonly fuller: SteppedDraft }[]>([]);
  const portsRef = useRef({ settle, end });
  portsRef.current = { settle, end };

  const redoEntry = useCallback((draft: SteppedDraft | null) => {
    const entry = removedRef.current.at(-1);
    return draft && entry?.left === verticesOf(draft) ? entry : null;
  }, []);

  const step = useCallback((intent: 'undo' | 'redo', shiftKey = false) => {
    const live = steppedDraft(interactionRef.current);
    if (!live) return;
    const entry = redoEntry(live);
    if (intent === 'redo') {
      if (!entry) return;
      removedRef.current.pop();
      portsRef.current.settle(draftWithStepBack(live, entry.fuller), shiftKey);
      return;
    }
    const next = draftWithoutLastStep(live);
    if (!entry) removedRef.current = [];
    if (!next) {
      removedRef.current = [];
      portsRef.current.end(live);
      return;
    }
    removedRef.current.push({ left: verticesOf(next), fuller: live });
    portsRef.current.settle(next, shiftKey);
  }, [interactionRef, redoEntry]);

  const draft = steppedDraft(interaction);
  const stepLabel = draft ? draft.type === 'pen' ? 'Pen anchor' : 'Lasso point' : null;
  const canRedo = redoEntry(draft) !== null;
  useLayoutEffect(() => {
    useCanvasDraftHistoryStore.setState({
      draft: stepLabel ? { stepLabel, canRedo, step: (intent) => step(intent) } : null,
    });
  }, [canRedo, step, stepLabel]);
  useEffect(() => () => useCanvasDraftHistoryStore.setState({ draft: null }), []);

  useEffect(() => {
    // A held Undo that takes the last point must not run on into the document's History.
    let heldFromDraft = false;
    const onKeyDown = (event: KeyboardEvent) => {
      const intent = documentHistoryShortcut(event);
      if (!intent) return;
      if (!event.repeat) heldFromDraft = false;
      const open = steppedDraft(interactionRef.current) !== null;
      // The same tests the global keymap makes: only a key that would reach the document's History is taken.
      if ((!open && !heldFromDraft) || event.defaultPrevented || event.isComposing || event.keyCode === 229
        || editorSurfaceKeysSuspended() || shouldIgnoreGlobalEditorKeymapEvent(event)
        || (isStandardEditableTarget(event.target) && !commandChordSurvivesBoundary(event))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!open) return;
      heldFromDraft = true;
      step(intent);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [interactionRef, step]);

  return step;
}
