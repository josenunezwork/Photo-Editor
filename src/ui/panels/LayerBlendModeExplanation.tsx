import { Info } from 'lucide-react';
import { useState } from 'react';

import { Tooltip } from '@/ui/primitives';
import { BLEND_F, getBlendModeDefinition } from '@/engine/blendModes';
import type { Layer } from '@/model/Layer';
import { LAYER_BLEND_MODE_WORKFLOW_COPY as COPY } from './layerBlendModeWorkflowCopy';

export function LayerBlendModeExplanation({ layer }: { readonly layer: Layer | null }) {
  const [open, setOpen] = useState(false);
  if (!layer || layer.type === 'adjustment') return null;
  const mode = getBlendModeDefinition(layer.blendMode);
  const removesBackdrop = mode.fIndex === BLEND_F.ERASE || mode.fIndex === BLEND_F.SPLIT || mode.fIndex === BLEND_F.COLOR_ERASE;
  if (!mode.compositeAtop && !removesBackdrop) return null;
  const explanation = removesBackdrop ? COPY.removesBackdrop(mode.label) : COPY.backdrop(mode.label);
  return <div className="absolute right-0.5 top-2 text-[11px] text-secondary" role="note">
    <Tooltip content={<p className="max-w-[240px] leading-4">{explanation}</p>} side="left"
      open={open} onOpenChange={setOpen}>
      <button aria-label={explanation} className="focus-ring flex h-6 w-6 items-center justify-center rounded text-left transition-colors duration-150 ease-pro hover:text-primary [@media(pointer:coarse)]:h-11"
        onClick={(event) => { event.preventDefault(); setOpen(true); }} type="button">
        <Info aria-hidden="true" className="h-3.5 w-3.5" />
        <span className="sr-only">{removesBackdrop ? COPY.removesBackdropSummary : COPY.backdropSummary}</span>
      </button>
    </Tooltip>
  </div>;
}
