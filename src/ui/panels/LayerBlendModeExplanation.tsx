import { BLEND_F, getBlendModeDefinition } from '@/engine/blendModes';
import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { layerHasBackdrop } from './layerBlendPictures';
import { LAYER_BLEND_MODE_WORKFLOW_COPY as COPY } from './layerBlendModeWorkflowCopy';
import { LayerInfoMark } from './LayerInfoMark';

export function LayerBlendModeExplanation({ layer }: { readonly layer: Layer | null }) {
  const covered = useEditorStore(({ document }) => Boolean(layer && document && layerHasBackdrop(document, layer)));
  if (!layer || layer.type === 'adjustment') return null;
  const mode = getBlendModeDefinition(layer.blendMode);
  const removesBackdrop = mode.fIndex === BLEND_F.ERASE || mode.fIndex === BLEND_F.SPLIT || mode.fIndex === BLEND_F.COLOR_ERASE;
  if (!removesBackdrop && (!mode.compositeAtop || covered)) return null;
  return <LayerInfoMark
    summary={removesBackdrop ? COPY.removesBackdropSummary : COPY.backdropSummary}
    words={removesBackdrop ? COPY.removesBackdrop(mode.label) : COPY.backdrop(mode.label)}
  />;
}
