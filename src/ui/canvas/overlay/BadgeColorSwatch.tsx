import { useEffect, useRef, useState } from 'react';

import { pathFillPaints } from '@/lib/vector/vector';
import type { ShapeWithWords } from '@/model/shapeWithWords';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { createOneStepLayerEdit } from '@/ui/layout/oneStepLayerEdit';
import { LayerColorSwatch } from '@/ui/layout/OptionPieces';

const COPY = { label: 'Color', refused: 'Could not color this badge. It is unchanged.' };

/** The color of a badge chosen as a whole, live on the photo while the picker is open; one pick is one Undo step. */
export function BadgeColorSwatch({ group, shape }: Pick<ShapeWithWords, 'group' | 'shape'>) {
  const actions = useCanvasActions();
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const [edit] = useState(createOneStepLayerEdit);
  const colorRef = useRef<((color: string) => void) | null>(null);
  const earlyRef = useRef<string | null>(null);

  // The code that colors stays out of start-up. A color picked before it is here is put on when it comes.
  useEffect(() => {
    let gone = false;
    void import('@/ui/panels/color/colorSelectedLayers').then(({ colorBadge }) => {
      if (gone) return;
      colorRef.current = (color) => edit.group(group.id, () => {
        const colored = colorBadge(group.id, color);
        if (!colored) actionsRef.current?.showToast(COPY.refused, 'error');
        return colored;
      });
      if (earlyRef.current === null) return;
      colorRef.current(earlyRef.current);
      edit.end();
    }, () => undefined);
    return () => { gone = true; };
  }, [edit, group.id]);

  const { fill, path, stroke } = shape.vector!.shapes[0]!;
  const ground = (fill.enabled || !stroke.enabled) && pathFillPaints(path);
  return (
    <LayerColorSwatch
      color={ground ? fill.color : stroke.color}
      edit={edit}
      label={COPY.label}
      mixed={ground && Boolean(fill.gradient)}
      onPick={(next) => {
        const color = next.toLowerCase();
        if (colorRef.current) colorRef.current(color);
        else earlyRef.current = color;
      }}
      tooltip={COPY.label}
    />
  );
}
