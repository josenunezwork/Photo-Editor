import type { GradientShape } from '@/model/ToolValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { ColorSwatch } from '@/ui/primitives/ColorSwatch';

import { toolOptionsBarCopy } from './toolOptionsBarCopy';

const GRADIENT_SHAPE_IMAGES: Record<GradientShape, string> = {
  linear: 'linear-gradient(90deg, currentColor, transparent)',
  radial: 'radial-gradient(circle, currentColor, transparent 72%)',
  conical: 'conic-gradient(currentColor, transparent)',
  reflected: 'linear-gradient(90deg, transparent, currentColor, transparent)',
};

export function GradientShapeGlyph({ shape }: { shape: GradientShape }) {
  return <span aria-hidden="true" className="block h-3.5 w-4 rounded-sm ring-1 ring-inset ring-border" style={{ backgroundImage: GRADIENT_SHAPE_IMAGES[shape] }} />;
}

/**
 * One color a new vector layer takes, the swatch it samples: fill = foreground, stroke = background,
 * read when the layer is made and edited afterwards in the Adjust panel. A pick here is a pick on the tool rail.
 */
export function VectorPaintSwatch({ color, paint }: { color: string; paint: 'fill' | 'stroke' }) {
  const { label, tooltip } = toolOptionsBarCopy.vectorColors[paint];
  // Every tick of a drag; the picker adds the settled color to Recent when it closes.
  const pick = (next: string) => {
    const state = useEditorStore.getState();
    if (paint === 'fill') state.setForegroundColor(next, false);
    else state.setBackgroundColor(next, false);
  };
  return <ColorSwatch hideLabel label={label} onChange={pick} tooltip={{ content: tooltip, side: 'top' }} value={color} />;
}
