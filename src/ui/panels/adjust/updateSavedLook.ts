import type { LookPhotoAdaptation, OpPreset } from '@/engine/ops/presets';
import { lookNodesEqual } from '@/lib/effect/lookNodeCompare';
import {
  captureLayerLook,
  forgetLookPreset,
  lookLayers,
  lookSeenOn,
  rememberLook,
  sameLookPresetNodes,
  type CapturedLayerLook,
} from '@/lib/effect/lookOnLayer';
import { ACTION_NOTIFICATION_DELAY_MS, type NotificationPolicy, type ShowNotification } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { LOOK_LIST_COPY, lookUpdateUndoneText, lookUpdatedText, lookUpdatedToastText } from './lookListCopy';
import { LOOK_WRITE_REASON_COPY, SAVE_LOOK_COPY } from './saveLookCopy';

function updateNoticePolicy(presetId: string, delayMs: number): NotificationPolicy {
  return {
    subject: { kind: 'application', key: `look-update:${presetId}` },
    ending: { kind: 'timed', delayMs },
    replaceKey: `look-update:${presetId}`,
  };
}

/**
 * Recognizes the newly updated look immediately on the source layer when all captured whole-photo effects live on one
 * unattenuated layer, so the tile checks on without waiting on `findLookAgain` (and works for 1-effect looks too).
 */
function rememberUpdatedLookOnLayer(
  document: Document,
  layerId: string,
  preset: OpPreset,
  capture: CapturedLayerLook,
  photo: LookPhotoAdaptation | null,
): void {
  const wholeIds = new Set(capture.wholePortable.map((row) => row.id));
  if (wholeIds.size === 0) return;
  for (const candidate of lookLayers(document, layerId)) {
    if (candidate.id !== layerId && (!candidate.visible || candidate.opacity !== 1)) continue;
    const matched = candidate.effects.filter((node) => wholeIds.has(node.id));
    if (matched.length === capture.wholePortable.length) {
      rememberLook({ preset, strength: 1, photo, nodes: matched });
      return;
    }
  }
}

/**
 * Replaces a saved look's adjustments with the whole-photo adjustments seen on the active layer, keeping its id, name
 * and position, and shows a note offering Undo. Never touches the open photo or any recorded project run.
 */
export function runSavedLookUpdate(options: {
  readonly preset: OpPreset;
  readonly admit: () => boolean;
  readonly showToast?: ShowNotification;
  readonly announce: (text: string) => void;
}): boolean {
  const { preset, admit, showToast, announce } = options;
  if (!admit()) {
    showToast?.(SAVE_LOOK_COPY.admissionRefused, 'refused');
    return false;
  }
  const state = useEditorStore.getState();
  const layer = findLayerById(state.document?.layers, state.activeLayerId);
  if (!state.document || !layer || layer.type === 'group') return false;
  const capture = captureLayerLook(state.document, layer.id);
  const freshNodes = capture.wholePortable.map((row) => row.node!);
  if (freshNodes.length === 0 || lookNodesEqual(preset.nodes, freshNodes)) return false;

  const previousPhoto = lookSeenOn(state.document, layer.id)?.photo ?? null;
  const result = state.updateCustomPreset(preset.id, freshNodes);
  if (result.code !== 'updated') {
    showToast?.(`${LOOK_LIST_COPY.updateFailed} ${LOOK_WRITE_REASON_COPY[result.reason]}`, 'error');
    return false;
  }

  forgetLookPreset(result.preset.id);
  rememberUpdatedLookOnLayer(state.document, layer.id, result.preset, capture, previousPhoto);

  announce(lookUpdatedText(result.preset.label));
  const undo = () => {
    const latestState = useEditorStore.getState();
    const current = latestState.customPresets.find((entry) => entry.id === result.preset.id);
    if (!current) {
      showToast?.(SAVE_LOOK_COPY.showUnavailable, 'info', undefined, undefined, updateNoticePolicy(result.preset.id, 4200));
      return;
    }
    if (!sameLookPresetNodes(current, result.preset)) {
      showToast?.(LOOK_LIST_COPY.updateUndoSuperseded, 'info', undefined, undefined, updateNoticePolicy(result.preset.id, 4200));
      return;
    }
    const restored = latestState.updateCustomPreset(current.id, result.previous.nodes, {
      allowEmpty: result.previous.nodes.length === 0,
    });
    if (restored.code !== 'updated') {
      showToast?.(`${LOOK_LIST_COPY.updateUndoFailed} ${LOOK_WRITE_REASON_COPY[restored.reason]}`, 'error');
      return;
    }
    forgetLookPreset(restored.preset.id);
    const text = lookUpdateUndoneText(restored.preset.label);
    announce(text);
    showToast?.(text, 'info', undefined, undefined, updateNoticePolicy(result.preset.id, 4200));
  };

  showToast?.(
    lookUpdatedToastText(result.preset.label),
    'success',
    { label: LOOK_LIST_COPY.updateUndo, run: undo },
    undefined,
    updateNoticePolicy(result.preset.id, ACTION_NOTIFICATION_DELAY_MS),
  );
  return true;
}
