import { OP_PRESETS } from '@/engine/ops/presets';
import { measureLookPhoto } from '@/lib/shell/lookPhotoAdaptationLoader';
import type { SmallPhotoSource } from '@/lib/shell/smallPhotoPictures';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { lookOnLayer } from './lookOnLayer';
import { recogniseLook } from './recogniseLook';

/**
 * Whether the layer's Look is known, searching its effects for it when it is not (a reopened project). Call before a
 * Look is shown or put on, or it lands on top of the earlier one. False too while the photo cannot be read yet.
 */
export function findLookAgain(layerId: string, readSource: (() => SmallPhotoSource | null) | undefined): boolean {
  const { customPresets, document } = useEditorStore.getState();
  const effects = findLayerById(document?.layers, layerId)?.effects ?? [];
  if (lookOnLayer(effects)) return true;
  const source = readSource?.();
  return Boolean(effects.length > 1 && document && source && !source.isBusy() && recogniseLook(document, layerId,
    [...OP_PRESETS, ...customPresets], (before) => measureLookPhoto(() => source.renderer.captureCompositeSample?.(before, 256))));
}
