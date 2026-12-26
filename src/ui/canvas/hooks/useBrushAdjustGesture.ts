import { useMemo, useRef, type MutableRefObject, type PointerEvent } from 'react';

import {
  brushAdjustAxis, brushAdjustPatch, startsBrushAdjust, type BrushAdjustAxis, type BrushAdjustOptions,
} from '@/lib/shell/brushAdjustDrag';
import { healEffectiveDiameter, healEffectiveHardness } from '@/lib/shell/healReadout';
import { brushHasHardness, ownBrushSize } from '@/lib/shell/toolSizeLimits';
import { toolHasFamily, type ToolId } from '@/model/toolRegistry';
import { useEditorStore } from '@/state/editorStore';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import type { BrushRingState } from '@/ui/canvas/overlay/brushRingShapes';

export interface BrushAdjustGesture {
  /** Claims the press when it starts a resize drag. */
  begin: (event: PointerEvent<HTMLElement>, point: LocalPoint) => boolean;
  move: (event: PointerEvent<HTMLElement>, point: LocalPoint, zoom: number) => boolean;
  /** Ends the drag; a cancelled pointer puts the brush back. */
  end: (event: PointerEvent<HTMLElement>) => boolean;
  /** Puts the brush back as it was at the press. */
  cancel: () => boolean;
  /** True once for the context menu a Ctrl or right-button drag also asks for. */
  takeContextMenu: () => boolean;
}

function readout(tool: ToolId, options: BrushAdjustOptions, axis: BrushAdjustAxis | null): BrushRingState['adjusting'] {
  const automatic = options.healAutomatic === true;
  const own = ownBrushSize(tool);
  const size = own ? options[own.option] : tool === 'heal' ? healEffectiveDiameter(options.brushSize, automatic) : options.brushSize;
  const hardness = !brushHasHardness(tool, options) ? 100 : tool === 'heal' ? healEffectiveHardness(options.healHardness, automatic) : options.brushHardness;
  return {
    label: axis === 'hardness' ? 'Hardness ' + hardness.toString() + '%' : size.toString() + ' px',
    hardness,
    linear: tool === 'heal',
  };
}

/**
 * Drag on the photo to resize or soften the brush in hand. The ring stays where
 * the press landed and shows the change live; nothing here touches the document,
 * so there is no Undo step.
 */
export function useBrushAdjustGesture(brushRingStateRef: MutableRefObject<BrushRingState | null>): BrushAdjustGesture {
  const dragRef = useRef<{ pointerId: number; tool: ToolId; from: LocalPoint; start: BrushAdjustOptions; brushSizeAutomatic: boolean; axis: BrushAdjustAxis | null } | null>(null);
  const contextMenuRef = useRef(false);

  return useMemo(() => {
    const finish = () => {
      dragRef.current = null;
      brushRingStateRef.current = null;
    };
    const cancel = () => {
      const drag = dragRef.current;
      if (!drag) return false;
      const { brushHardness, brushSize, healHardness, liquifySize, quickSelectSize } = drag.start;
      useEditorStore.getState().updateToolOptions(
        { brushHardness, brushSize, healHardness, liquifySize, quickSelectSize },
        { automaticBrushSize: drag.brushSizeAutomatic },
      );
      finish();
      return true;
    };
    return {
      begin: (event, point) => {
        contextMenuRef.current = false;
        const { activeTool, brushSizeAutomatic, toolOptions } = useEditorStore.getState();
        if (dragRef.current || !toolHasFamily(activeTool, 'brush-cursor') || !startsBrushAdjust(event)) return false;
        dragRef.current = { pointerId: event.pointerId, tool: activeTool, from: point, start: toolOptions, brushSizeAutomatic, axis: null };
        contextMenuRef.current = true;
        brushRingStateRef.current = { adjusting: readout(activeTool, toolOptions, null), trail: null };
        event.currentTarget.setPointerCapture(event.pointerId);
        return true;
      },
      move: (event, point, zoom) => {
        const drag = dragRef.current;
        if (drag?.pointerId !== event.pointerId) return false;
        const store = useEditorStore.getState();
        // A tool key pressed mid-drag, or a release the canvas never saw, ends it with the brush as it is.
        if (store.activeTool !== drag.tool || event.buttons === 0) {
          finish();
          return false;
        }
        const dx = point.x - drag.from.x;
        const dy = point.y - drag.from.y;
        drag.axis ??= brushAdjustAxis(drag.tool, drag.start, dx, dy);
        if (drag.axis) {
          store.updateToolOptions(brushAdjustPatch(drag.tool, drag.start, drag.axis, dx, dy, zoom));
          brushRingStateRef.current = { adjusting: readout(drag.tool, useEditorStore.getState().toolOptions, drag.axis), trail: null };
        }
        return true;
      },
      end: (event) => {
        if (dragRef.current?.pointerId !== event.pointerId) return false;
        if (event.type === 'pointercancel') cancel();
        else finish();
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        return true;
      },
      cancel,
      takeContextMenu: () => {
        const taken = contextMenuRef.current;
        contextMenuRef.current = false;
        return taken;
      },
    };
  }, [brushRingStateRef]);
}
