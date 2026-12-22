import { BLEND_F, getBlendModeDefinition } from '@/engine/blendModes';
import type { Layer } from '@/model/Layer';
import { LAYER_BLEND_MODE_WORKFLOW_COPY as COPY } from './layerBlendModeWorkflowCopy';
import { LayerInfoMark } from './LayerInfoMark';

export function LayerBlendModeExplanation({ layer }: { readonly layer: Layer | null }) {
  if (!layer || layer.type === 'adjustment') return null;
  const mode = getBlendModeDefinition(layer.blendMode);
  const removesBackdrop = mode.fIndex === BLEND_F.ERASE || mode.fIndex === BLEND_F.SPLIT || mode.fIndex === BLEND_F.COLOR_ERASE;
  if (!mode.compositeAtop && !removesBackdrop) return null;
  return <LayerInfoMark
    summary={removesBackdrop ? COPY.removesBackdropSummary : COPY.backdropSummary}
    words={removesBackdrop ? COPY.removesBackdrop(mode.label) : COPY.backdrop(mode.label)}
  />;
}
