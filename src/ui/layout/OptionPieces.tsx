import { useEffect, useRef, useState } from 'react';

import type { GradientShape } from '@/model/ToolValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { ColorSwatch } from '@/ui/primitives/ColorSwatch';

import type { OneStepLayerEdit } from './oneStepLayerEdit';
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
 * One color a new vector layer takes, the swatch it samples: fill and line = foreground, stroke = background,
 * read when the layer is made and edited afterwards in the Adjust panel. A pick here is a pick on the tool rail.
 */
export function VectorPaintSwatch({ color, paint }: { color: string; paint: 'fill' | 'line' | 'stroke' }) {
  const { label, tooltip } = toolOptionsBarCopy.vectorColors[paint];
  // Every tick of a drag; the picker adds the settled color to Recent when it closes.
  const pick = (next: string) => {
    const state = useEditorStore.getState();
    if (paint === 'stroke') state.setBackgroundColor(next, false);
    else state.setForegroundColor(next, false);
  };
  return <ColorSwatch hideLabel label={label} onChange={pick} tooltip={{ content: tooltip, side: 'top' }} value={color} />;
}

/**
 * A color of the layer in hand, live on the photo while the picker is open. `edit` ends as the picker closes, so one
 * pick is one Undo step and Escape leaves none.
 */
export function LayerColorSwatch({ color, edit, label, mixed = false, onPick, tooltip }: {
  color: string; edit: OneStepLayerEdit; label: string; mixed?: boolean; onPick: (color: string) => void; tooltip?: string;
}) {
  const [picking, setPicking] = useState(false);
  const editRef = useRef(edit);
  // A press on the canvas starts its own edit before the picker hears the press and closes. Capture on the window ends
  // this one first, so nothing of it is taken back or kept under the new edit.
  useEffect(() => {
    if (!picking) return undefined;
    const owner = editRef.current;
    const onPress = (event: Event) => {
      if (!(event.target instanceof Element && event.target.closest('[data-radix-popper-content-wrapper]'))) owner.end();
    };
    window.addEventListener('pointerdown', onPress, true);
    return () => { window.removeEventListener('pointerdown', onPress, true); owner.end(); };
  }, [picking]);
  return (
    <ColorSwatch
      hideLabel
      label={label}
      mixed={mixed}
      onCancel={edit.cancel}
      onChange={onPick}
      onOpenChange={(open) => { edit.end(); setPicking(open); }}
      {...(tooltip ? { tooltip: { content: tooltip, side: 'top' as const } } : {})}
      value={color}
    />
  );
}
