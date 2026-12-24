import type { OpPreset } from '@/engine/ops/presets';
import { heldStepKeyRun } from '@/lib/history/stepKeyRun';
import { measureLookPhoto } from '@/lib/shell/lookPhotoAdaptationLoader';
import type { SmallPhotoSource } from '@/lib/shell/smallPhotoPictures';
import { activeLayerOf } from '@/model/Layer';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';

import { findLookAgain } from './findLookAgain';
import { lookNodes, lookOnLayer, rememberLook, replaceLook } from './lookOnLayer';

/** Puts a Look on the active layer in one History step, or takes the one there off. Returns why it was refused, or nothing. */
export function putLookOn(
  preset: OpPreset | null, strength = 1, label = 'Apply ' + (preset?.label ?? ''), readSource?: () => SmallPhotoSource | null,
): string {
  flushPendingRasterCommit();
  const state = useEditorStore.getState();
  const before = state.document;
  const layer = activeLayerOf(before);
  if (!before || !layer || layer.type === 'group') return '';
  findLookAgain(layer.id, readSource);
  const photo = lookOnLayer(layer.effects)?.photo ?? measureLookPhoto(() => state.resourceBridge?.captureCompositeSample(256));
  const placed = replaceLook(before, layer.id, preset ? lookNodes(before, layer.id, preset, photo, strength) : []);
  if (!placed.ok) return placed.message;
  if (preset) rememberLook({ preset, strength, photo, nodes: placed.nodes });
  // The selected adjustment stays selected, so nothing above the Looks opens, closes or moves.
  // Taps of an arrow on Strength are one step.
  const coalesceKey = heldStepKeyRun();
  state.commitDocumentChange(label, before, { ...placed.document, revision: before.revision },
    coalesceKey === undefined ? undefined : { coalesceKey, undoDocument: before });
  return '';
}
