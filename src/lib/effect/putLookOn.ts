import { getPreset, type OpPreset } from '@/engine/ops/presets';
import { heldStepKeyRun } from '@/lib/history/stepKeyRun';
import { measureLookPhoto } from '@/lib/shell/lookPhotoAdaptationLoader';
import type { SmallPhotoSource } from '@/lib/shell/smallPhotoPictures';
import type { Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { gestureUndoDocuments } from '@/state/gestureUndoTarget';

import { findLookAgain } from './findLookAgain';
import { lookNodes, lookSeenOn, rememberLook, replaceLook } from './lookOnLayer';

/** Puts a Look on the active layer in one History step, or takes the one there off. Returns why it was refused, or nothing. */
export function putLookOn(
  preset: OpPreset | null, strength = 1, label = 'Apply ' + (preset?.label ?? ''), readSource?: () => SmallPhotoSource | null,
  /** What lets saved steps repeat this step; the automation part makes it, and the caller passes it in. */
  asSavedStep?: (presetId: string, layerId: string, before: Document, after: Document) => Command['recipeMintWitness'],
): string {
  flushPendingRasterCommit();
  const state = useEditorStore.getState();
  const before = state.document;
  const layer = activeLayerOf(before);
  if (!before || !layer || layer.type === 'group') return '';
  findLookAgain(layer.id, readSource);
  const photo = lookSeenOn(before, layer.id)?.photo
    ?? measureLookPhoto(() => state.resourceBridge?.captureCompositeSample(256), { document: before, layerId: layer.id });
  const placed = replaceLook(before, layer.id, preset ? lookNodes(before, layer.id, preset, photo, strength) : [], preset?.label ?? '');
  if (!placed.ok) return placed.message;
  if (preset) rememberLook({ preset, strength, photo, nodes: placed.nodes });
  // The selected adjustment stays selected, so nothing above the Looks opens, closes or moves.
  // Taps of an arrow on Strength are one step.
  const coalesceKey = heldStepKeyRun();
  const after = { ...placed.document, revision: before.revision };
  // Saved steps know a built-in or saved own Look by id, at full strength and on the whole layer.
  const knownLook = preset !== null && (getPreset(preset.id) === preset || state.customPresets.some((entry) => entry.id === preset.id));
  const witness = knownLook && strength === 1 && !placed.nodes.some((node) => node.area) && coalesceKey === undefined
    ? asSavedStep?.(preset.id, layer.id, before, after) : undefined;
  state.commitDocumentChange(label, before, after,
    coalesceKey === undefined ? witness ? { recipeMintWitness: witness } : undefined : { coalesceKey, undoDocument: before });
  return '';
}

/** Taps on Strength that are back at `strength`, where their run began, leave no step. True when the run's step was taken back. */
export function undoLookStrengthRun(presetId: string, strength: number): boolean {
  const { document, history, undo } = useEditorStore.getState();
  const top = history.undoStack.at(-1);
  const layer = activeLayerOf(document);
  if (!layer || top?.coalesceKey === undefined || top.coalesceKey !== heldStepKeyRun()) return false;
  const began = gestureUndoDocuments.get(top);
  const look = began && lookSeenOn(began, layer.id);
  if (look?.preset.id !== presetId || Math.abs(look.strength - strength) > 1e-3) return false;
  undo();
  return true;
}
