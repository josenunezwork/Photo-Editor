import { BLEND_F, getBlendModeDefinition } from '@/engine/blendModes';
import type { Layer } from '@/model/Layer';
import { LAYER_BLEND_MODE_WORKFLOW_COPY as COPY } from './layerBlendModeWorkflowCopy';

export function LayerBlendModeExplanation({ layer }: { readonly layer: Layer | null }) {
  if (!layer || layer.type === 'adjustment') return null;
  const mode = getBlendModeDefinition(layer.blendMode);
  const removesBackdrop = mode.fIndex === BLEND_F.ERASE || mode.fIndex === BLEND_F.SPLIT || mode.fIndex === BLEND_F.COLOR_ERASE;
  if (!mode.compositeAtop && !removesBackdrop) return null;
  return <p className="px-2 pb-2 text-[11px] leading-4 text-secondary" role="note">{removesBackdrop ? COPY.removesBackdrop(mode.label) : COPY.backdrop(mode.label)}</p>;
}
