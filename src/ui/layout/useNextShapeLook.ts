import { useEffect, useRef } from 'react';

import { paintOptionsLike, pickedShapeColor } from '@/lib/vector/nextShapePaint';
import type { VectorShape } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';

/**
 * The Shape and Pen row's paint goes along with what was last in hand: the shape in its frame hands its look to the next
 * one, and with none there a color picked for the app is the one to draw with.
 */
export function useNextShapeLook(framed: VectorShape | null, drawing: boolean): void {
  const foregroundColor = useEditorStore((state) => state.foregroundColor);
  const known = useRef(foregroundColor);
  useEffect(() => {
    const { toolOptions, updateToolOptions } = useEditorStore.getState();
    const picked = known.current !== foregroundColor;
    known.current = foregroundColor;
    if (framed) updateToolOptions(paintOptionsLike(framed, toolOptions));
    else if (picked && drawing) updateToolOptions(pickedShapeColor('line', null, toolOptions));
  }, [drawing, foregroundColor, framed]);
}
