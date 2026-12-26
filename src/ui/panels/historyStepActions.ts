import { historyStartsAtOpening } from '@/lib/document/layerPixelRecord';
import { chosenBefore } from '@/lib/effect/chosenBefore';
import { effectName } from '@/lib/effect/effectName';
import { HISTORY_BASELINE_LABEL } from '@/lib/history/historyBaselineCopy';
import { stepOriginOf, takeOutRefusal } from '@/lib/history/stepOrigins';
import { findLayerById } from '@/model/Layer';
import type { Command } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import { useHistoryBrushStore } from '@/state/historyBrushStore';

import { HISTORY_STEP_MENU_COPY as COPY } from './historyStepMenuCopy';
import { historyStepLine, historyStepText } from './historyStepText';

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
    const name = effect ? effectName(effect) : '';
    return state.deleteEffects(COPY.takeOutLabel(name), [{ layerId: origin.layerId, nodeId: origin.nodeId }]) ? name : null;
  }
  state.setActiveLayer(origin.layerId);
  useEditorStore.getState().deleteActiveLayer(false);
  return useEditorStore.getState().document !== state.document ? layer?.name ?? '' : null;
}

/** Takes the picture of a step and shows it as Before. */
export function showStepAsBefore(index: number, label: string, report: (text: string | null) => void): void {
  const { document, effectDraft, history: asked, opacityDraft } = useEditorStore.getState();
  if (!document || effectDraft || opacityDraft) { report(COPY.finishEdit); return; }
  void import('@/state/visitHistoryStep').then(({ visitHistoryStep }) => visitHistoryStep(index, ({ document: then, history }) => {
    const picture = pictureNow();
    return then && picture && { documentId: then.id, step: history.undoStack.at(-1) ?? null, label, width: then.width, height: then.height, picture };
  }, () => useEditorStore.getState().history === asked)).catch(() => null).then((chosen) => {
    if (!chosen) { report(COPY.notReached); return; }
    chosenBefore.setState({ chosen });
    useEditorStore.getState().setCompareEffectsEnabled(true);
  });
}

/** A step in the words of its row; null is the state History starts from. */
export const historyStepName = (command: Command | null): string => historyStepLine(historyStepText(command, command?.label ?? HISTORY_BASELINE_LABEL));

/** The History Brush paints from this step from now on. */
export function markForHistoryBrush(step: Command | null): void {
  const documentId = useEditorStore.getState().document?.id;
  if (!documentId) return;
  const opening = step === null && historyStartsAtOpening(documentId);
  useHistoryBrushStore.setState({ marked: opening ? null : { documentId, step, name: historyStepName(step) } });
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
