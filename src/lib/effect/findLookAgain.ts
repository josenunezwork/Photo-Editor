import { OP_PRESETS } from '@/engine/ops/presets';
import { loadedFormerLooks, measureLookPhoto } from '@/lib/shell/lookPhotoAdaptationLoader';
import type { SmallPhotoSource } from '@/lib/shell/smallPhotoPictures';
import { useEditorStore } from '@/state/editorStore';

import { lookLayers, lookOnLayer } from './lookOnLayer';
import { recogniseLook } from './recogniseLook';

/**
 * Whether the layer's Look is known, searching its effects for it when it is not (a reopened project). Call before a
 * Look is shown or put on, or it lands on top of the earlier one. False too while the photo cannot be read yet.
 */
export function findLookAgain(layerId: string, readSource: (() => SmallPhotoSource | null) | undefined): boolean {
  const { customPresets, document } = useEditorStore.getState();
  if (!document) return false;
  const layers = lookLayers(document, layerId);
  if (layers.some(({ effects }) => lookOnLayer(effects))) return true;
  const source = readSource?.();
  return Boolean(source && !source.isBusy() && layers.some(({ effects, id }) => effects.length > 1 && recogniseLook(document, id,
    [...OP_PRESETS, ...customPresets], (before) => measureLookPhoto(() => source.renderer.captureCompositeSample?.(before, 256), { document: before, layerId: id }), loadedFormerLooks())));
}
