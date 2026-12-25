import { useCallback, useMemo, useRef, type MutableRefObject } from 'react';

import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { planPointTextLayerV1, pointTextGrowthEligibleV1, pointTextHasClippedDependentsV1 } from '@/lib/text/pointTextSourcePlan';
import { edgesForTextLayer } from '@/lib/text/textBoxGrowth';
import type { TextDraftLayout, TextDraftSession } from '@/lib/text/textDraft';
import { textLayerNameAfterEdit } from '@/lib/text/textLayerName';
import { TEXT_EDGE_SHARE } from '@/lib/text/textStyleOnPhoto';
import type { Document } from '@/model/Document';
import { findLayerById, type Layer, type TextContent } from '@/model/Layer';
import { shapeWithWords } from '@/model/shapeWithWords';
import { useEditorStore } from '@/state/editorStore';
import { layerWithReadableText } from '@/state/textStyleLayer';
import type { WordSeat } from '@/state/textInShape';

import type { InlineTextEditState } from './interactionTypes';

interface Ports {
  readonly editRef: MutableRefObject<InlineTextEditState | null>;
  readonly sessionRef: MutableRefObject<TextDraftSession | null>;
  readonly setEdit: (edit: InlineTextEditState) => void;
}

const withText = (session: TextDraftSession, currentText: TextContent): TextDraftSession => (
  currentText === session.current.currentText ? session : { ...session, current: { ...session.current, currentText } });

/** While the words of a shape in one group with it are typed, they stay in its middle and get smaller before they leave it. */
export function useWordsInShape({ editRef, sessionRef, setEdit }: Ports) {
  const heldRef = useRef<{ readonly layerId: string; seat: WordSeat | null } | null>(null);

  const open = useCallback((document: Document, layer: Layer) => {
    heldRef.current = null;
    const pair = shapeWithWords(document, layer);
    if (!pair && sessionRef.current && pointTextGrowthEligibleV1(layer, pointTextHasClippedDependentsV1(layer, document.layers))) {
      // Nothing holds these words but the photo.
      sessionRef.current = { ...sessionRef.current, edges: edgesForTextLayer(layer, document, TEXT_EDGE_SHARE) ?? undefined };
    }
    if (!pair || layer.id !== pair.text.id) return;
    const held: { readonly layerId: string; seat: WordSeat | null } = { layerId: layer.id, seat: null };
    heldRef.current = held;
    void import('@/state/textInShape').then(({ openWordSeat }) => {
      if (heldRef.current !== held) return;
      held.seat = openWordSeat(pair);
      // Letters typed before the code arrived take their place now.
      const edit = editRef.current, session = sessionRef.current;
      if (!held.seat || !edit || !session || edit.layerId !== layer.id || session.past.length === 0) return;
      sessionRef.current = withText(session, held.seat.settle(session.past[0]!.currentText, session.current.currentText));
      setEdit({ ...edit, currentText: sessionRef.current.current.currentText });
    }, () => undefined);
  }, [editRef, sessionRef, setEdit]);

  /** `next` with its words back in the middle; `patch` is the style change that made it, if one did. */
  const settle = useCallback((next: TextDraftSession, before: TextContent, patch?: TextDraftLayout): TextDraftSession => {
    const held = heldRef.current;
    if (!held || held.layerId !== editRef.current?.layerId) return next;
    if (patch && (patch.x !== undefined || patch.y !== undefined || 'boxWidth' in patch || 'boxHeight' in patch || (patch.align && patch.align !== 'center'))) {
      // Put somewhere else by hand: from here on the words stay where they are put.
      heldRef.current = null;
      return next;
    }
    return held.seat ? withText(next, held.seat.settle(before, next.current.currentText, patch?.fontSize)) : next;
  }, [editRef]);

  const release = useCallback(() => { heldRef.current = null; }, []);

  return useMemo(() => ({ open, release, settle }), [open, release, settle]);
}

/**
 * The first words typed into a badge that was just added become part of adding it, so one Undo takes the badge away.
 * False when something came between, and the words are then an edit of their own.
 */
export function commitPlacedWords(edit: InlineTextEditState, text: TextContent): boolean {
  const state = useEditorStore.getState();
  const layer = findLayerById(state.document?.layers, edit.layerId);
  const pair = state.document && layer && shapeWithWords(state.document, layer);
  if (!edit.placedBy || !state.document || !layer?.text || !pair || !text.content.trim() || text === layer.text) return false;
  const plan = planPointTextLayerV1(layer, text, state.document.layers);
  if (plan.kind === 'refused' || !state.cancelTextLayerCreation(layer.id, edit.placedBy)) return false;
  const words = { ...(edit.readable ? layerWithReadableText(plan.layer, edit.readable) : plan.layer), name: textLayerNameAfterEdit(layer.name, layer.text.content, text.content) };
  if (state.addShapeWithWords({ ...pair, text: words }, 'Add badge', pair.group.id)) return true;
  // No room for the new words: the badge itself was there a moment ago and goes back.
  state.addShapeWithWords(pair, 'Add badge', layer.id);
  return false;
}

/** Undo with nothing typed in words that opened with their badge: `close` ends the edit, and the badge goes. */
export function undoPlacedWords(edit: InlineTextEditState | null, close: () => void): void {
  if (!edit?.placedBy || useEditorStore.getState().history.undoStack.at(-1) !== edit.placedBy) return;
  close();
  useEditorStore.getState().undo();
}

/** How far past its words a shape may reach on screen and still have the text strip step clear of it. */
const STRIP_REACH = 140;

interface ScreenEdges { readonly bottom: number; readonly left: number; readonly right: number; readonly top: number }

/** The words' edges on screen, reaching round the shape they are on, so the strip that ends the typing does not cover it. */
export function edgesWithShape(document: Document | null, layer: Layer, viewport: { readonly panX: number; readonly panY: number; readonly zoom: number }, words: ScreenEdges): ScreenEdges {
  const shape = document && shapeWithWords(document, layer)?.shape;
  if (!shape) return words;
  const { x, y, w, h } = layerContentBounds(shape);
  const left = viewport.panX + x * viewport.zoom;
  const top = viewport.panY + y * viewport.zoom, bottom = top + h * viewport.zoom;
  // A wide panel would push the strip far from the letters.
  if (bottom - words.bottom > STRIP_REACH || words.top - top > STRIP_REACH) return words;
  return { bottom: Math.max(bottom, words.bottom), left: Math.min(left, words.left), right: Math.max(left + w * viewport.zoom, words.right), top: Math.min(top, words.top) };
}

/** With Move in hand, a shape and its words are one thing again once the typing ends. */
export function selectShapeWithWords(layerId: string): void {
  const state = useEditorStore.getState();
  const layer = findLayerById(state.document?.layers, layerId);
  const pair = state.document && layer && shapeWithWords(state.document, layer);
  if (pair && state.activeTool === 'move' && state.activeLayerId === layerId) state.setActiveLayer(pair.group.id);
}
