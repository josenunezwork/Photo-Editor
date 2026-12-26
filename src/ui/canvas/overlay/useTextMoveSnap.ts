import { useEffect, useRef } from 'react';

import { textInkBox, type ContentBox } from '@/lib/layer/layerContentBounds';
import { heldSnapGaps, heldSnapLines, nearestPull, type SnapAxis } from '@/lib/layer/layerSnapLines';
import { DEFAULT_GUIDE_SNAP_THRESHOLD_PX } from '@/lib/shell/guides';
import { layerSourceSize, type Layer, type TextContent } from '@/model/Layer';
import type { Point } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { transformSnapScene, type TransformSnapScene } from '@/ui/canvas/hooks/transformDrag';
import { showTextMoveMarks } from '@/ui/canvas/textMoveMarks';

export interface TextMoveSnap {
  /** Where words go whose own place is the one under the pointer. `loose` while a key lets go of the lines. */
  readonly land: (text: TextContent, loose: boolean, within: (origin: Point) => Point) => Point;
  readonly end: () => void;
}

/** Words dragged while they are typed line up with what the Move tool would line them up with, by the letters a person sees. */
export function useTextMoveSnap(layer: Layer, zoom: number): TextMoveSnap {
  // Read once a drag: nothing else moves meanwhile, and the letters keep their place round the text's origin.
  const drag = useRef<{ readonly ink: ContentBox; readonly scene: TransformSnapScene } | null>(null);
  const end = () => {
    drag.current = null;
    showTextMoveMarks(null);
  };
  useEffect(() => () => showTextMoveMarks(null), []);

  const land: TextMoveSnap['land'] = (text, loose, within) => {
    const { document, showGuides, snapToGuides } = useEditorStore.getState();
    // The sides of a turned layer run elsewhere than the lines.
    if (loose || !document || !snapToGuides || layer.rotation !== 0 || layer.quad) {
      showTextMoveMarks(null);
      return within(text);
    }
    if (!drag.current) {
      const box = textInkBox(text);
      if (!box) return within(text);
      // Words not placed yet are in no document.
      const layers = [...document.layers.filter(({ id }) => id !== layer.id), layer];
      drag.current = {
        ink: { ...box, x: box.x - text.x, y: box.y - text.y },
        scene: transformSnapScene({ ...document, layers }, [layer.id], showGuides ? document.guides : []),
      };
    }
    const { ink, scene } = drag.current;
    const source = layerSourceSize(layer);
    const scale = { x: layer.size.w / source.w, y: layer.size.h / source.h };
    const at = ({ x, y }: Point): ContentBox => ({
      x: layer.offset.x + (x + ink.x) * scale.x, y: layer.offset.y + (y + ink.y) * scale.y, w: ink.w * scale.x, h: ink.h * scale.y,
    });
    const free = at(text);
    const pulled = (axis: SnapAxis) => (
      text[axis] + (nearestPull(free, scene.lines, scene.boxes, axis, DEFAULT_GUIDE_SNAP_THRESHOLD_PX / zoom) ?? 0) / scale[axis]);
    const origin = within({ x: pulled('x'), y: pulled('y') });
    const landed = at(origin);
    showTextMoveMarks({ gaps: heldSnapGaps(landed, scene.boxes), lines: heldSnapLines(landed, scene.lines) });
    return origin;
  };
  return { end, land };
}
