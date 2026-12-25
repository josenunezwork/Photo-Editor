import { useChosenBefore } from '@/lib/effect/chosenBefore';
import { stepOriginOf, takeOutRefusal } from '@/lib/history/stepOrigins';
import { opDisplayLabel } from '@/engine/ops/registry';
import { findLayerById } from '@/model/Layer';
import type { Command } from '@/state/history';
import { currentHistoryIndex } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';

import { HISTORY_STEP_MENU_COPY as COPY } from './historyStepMenuCopy';

/** Longest side of a kept Before: sharp on a large screen, and at most about 35 MB. */
const KEPT_EDGE = 3000;
/** Read as it is up to here; a larger photo is read smaller, or the read itself would hold too much. */
const READ_EDGE = 8192;

/** Takes away what the step added, as a new step of its own: the later steps stay, and Undo brings it back. Returns its name. */
export function takeOutStep(command: Command | null): string | null {
  const state = useEditorStore.getState();
  const origin = stepOriginOf(command);
  if (!state.document || !origin || takeOutRefusal(state.document, origin) !== null) return null;
  const layer = findLayerById(state.document.layers, origin.layerId);
  if (origin.kind === 'effect') {
    const effect = layer?.effects.find((node) => node.id === origin.nodeId);
    const name = effect ? opDisplayLabel(effect.type) : '';
    return state.deleteEffects(COPY.takeOutLabel(name), [{ layerId: origin.layerId, nodeId: origin.nodeId }]) ? name : null;
  }
  state.setActiveLayer(origin.layerId);
  useEditorStore.getState().deleteActiveLayer(false);
  return useEditorStore.getState().document !== state.document ? layer?.name ?? '' : null;
}

/**
 * Goes to the step, takes its picture and comes back, all by Undo and Redo and before the next frame, so nothing moves
 * on screen. A step still on disk is loaded first; the photo then stands on it until it is read.
 */
export function showStepAsBefore(index: number, label: string, report: (text: string | null) => void): void {
  const start = useEditorStore.getState();
  if (!start.document || start.effectDraft || start.opacityDraft) { report(COPY.finishEdit); return; }
  const documentId = start.document.id;
  const back = currentHistoryIndex(start.history);
  const take = () => {
    const at = useEditorStore.getState();
    if (at.document?.id !== documentId || currentHistoryIndex(at.history) !== index) { report(COPY.notReached); return; }
    const { width, height } = at.document;
    let picture: HTMLCanvasElement | null = null;
    try { picture = pictureNow(); } finally { at.jumpToHistory(back); }
    if (!picture) { report(COPY.notReached); return; }
    useChosenBefore.setState({ chosen: { documentId, step: at.history.undoStack.at(-1) ?? null, label, width, height, picture } });
    useEditorStore.getState().setCompareEffectsEnabled(true);
  };
  if (start.jumpToHistory(index, take) === 'ran') take();
}

function pictureNow(): HTMLCanvasElement | null {
  const pixels = useEditorStore.getState().resourceBridge?.captureCompositeSample(READ_EDGE);
  if (!pixels) return null;
  const full = window.document.createElement('canvas');
  full.width = pixels.width;
  full.height = pixels.height;
  const context = full.getContext('2d');
  if (!context) return null;
  context.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
  const scale = KEPT_EDGE / Math.max(pixels.width, pixels.height);
  if (scale >= 1) return full;
  const kept = window.document.createElement('canvas');
  kept.width = Math.round(pixels.width * scale);
  kept.height = Math.round(pixels.height * scale);
  const smaller = kept.getContext('2d');
  if (!smaller) return full;
  smaller.imageSmoothingQuality = 'high';
  smaller.drawImage(full, 0, 0, kept.width, kept.height);
  full.width = 0;
  return kept;
}
