import type { ToolId, ToolOptionsState } from '@/model/EditorValueTypes';
import {
  HEAL_HARDNESS_MAX, HEAL_HARDNESS_MIN_AUTOMATIC, healEffectiveDiameter, healEffectiveHardness, healMaxDiameter,
} from '@/lib/shell/healReadout';
import { BRUSH_SIZE_MAX, BRUSH_SIZE_MIN, brushHasHardness, LIQUIFY_SIZE_MAX, LIQUIFY_SIZE_MIN } from '@/lib/shell/toolSizeLimits';

export type BrushAdjustAxis = 'size' | 'hardness';
export type BrushAdjustOptions = Pick<ToolOptionsState,
  'brushHardness' | 'brushSize' | 'brushTipId' | 'eraserTipId' | 'healAutomatic' | 'healHardness' | 'liquifySize'>;

const AXIS_SLOP_PX = 4;
const HARDNESS_PX_PER_PERCENT = 2;

/** Ctrl+Alt+drag on every platform, or Alt with the right button. */
export function startsBrushAdjust(event: Pick<PointerEvent, 'altKey' | 'button' | 'ctrlKey' | 'metaKey' | 'pointerType'>): boolean {
  if (event.pointerType === 'touch' || !event.altKey || event.metaKey) return false;
  return event.ctrlKey ? event.button === 0 : event.button === 2;
}

/**
 * The property a drag changes, decided once it leaves the slop: sideways is size,
 * up or down is hardness. One drag changes one thing, so a wobbly sideways drag
 * never softens the brush.
 */
export function brushAdjustAxis(activeTool: ToolId, options: BrushAdjustOptions, dx: number, dy: number): BrushAdjustAxis | null {
  if (Math.hypot(dx, dy) < AXIS_SLOP_PX) return null;
  return Math.abs(dy) > Math.abs(dx) && brushHasHardness(activeTool, options) ? 'hardness' : 'size';
}

/** The options a drag of (`dx`, `dy`) screen pixels gives, from the options at its press. */
export function brushAdjustPatch(
  activeTool: ToolId, start: BrushAdjustOptions, axis: BrushAdjustAxis, dx: number, dy: number, zoom: number,
): Partial<ToolOptionsState> {
  const automatic = start.healAutomatic === true;
  if (axis === 'hardness') {
    // Up is harder.
    const change = -dy / HARDNESS_PX_PER_PERCENT;
    if (activeTool === 'heal') {
      return { healHardness: clamp(healEffectiveHardness(start.healHardness, automatic) + change, automatic ? HEAL_HARDNESS_MIN_AUTOMATIC : 0, HEAL_HARDNESS_MAX) };
    }
    return { brushHardness: clamp(start.brushHardness + change, 0, 100) };
  }
  // The ring's edge moves as far as the pointer does, at any zoom.
  const change = 2 * dx / Math.max(0.001, zoom);
  if (activeTool === 'liquify') return { liquifySize: clamp(start.liquifySize + change, LIQUIFY_SIZE_MIN, LIQUIFY_SIZE_MAX) };
  if (activeTool === 'heal') {
    return { brushSize: clamp(healEffectiveDiameter(start.brushSize, automatic) + change, BRUSH_SIZE_MIN, healMaxDiameter(automatic)) };
  }
  return { brushSize: clamp(start.brushSize + change, BRUSH_SIZE_MIN, BRUSH_SIZE_MAX) };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}
