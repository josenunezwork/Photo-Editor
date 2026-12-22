import type { ToolId, ToolOptionsState } from '@/model/EditorValueTypes';
import { toolHasFamily } from '@/model/toolRegistry';
import { healEffectiveDiameter } from '@/lib/shell/healReadout';

type BrushCursorOptions = Pick<ToolOptionsState, 'healAutomatic' | 'brushHardness' | 'brushSize' | 'healHardness' | 'liquifySize'>
  & Partial<Pick<ToolOptionsState, 'brushTipId' | 'eraserTipId'>>;

export interface BrushCursorMetrics {
  innerRadius: number | null;
  outerRadius: number;
}

export function brushCursorMetrics(activeTool: ToolId, options: BrushCursorOptions, zoom: number): BrushCursorMetrics | null {
  if (!toolHasFamily(activeTool, 'brush-cursor')) {
    return null;
  }

  const safeZoom = Math.max(0.001, zoom);

  // Liquify has its own brush size and no hardness falloff ring.
  if (activeTool === 'liquify') {
    return { innerRadius: null, outerRadius: Math.max(0.5, (Math.max(1, options.liquifySize) * safeZoom) / 2) };
  }

  // Match the selected healing mode’s repaired footprint, including inherited brush sizes.
  const diameter = activeTool === 'heal' ? healEffectiveDiameter(options.brushSize, options.healAutomatic === true) : Math.max(1, options.brushSize);
  const outerRadius = Math.max(0.5, (diameter * safeZoom) / 2);

  // An image tip brings its own edge, so Hardness (and its ring) says nothing about the stroke.
  const usesImageTip = (activeTool === 'brush' && Boolean(options.brushTipId)) || (activeTool === 'eraser' && Boolean(options.eraserTipId));

  if (activeTool === 'pencil' || usesImageTip) {
    return { innerRadius: null, outerRadius };
  }

  const hardness = activeTool === 'heal'
    ? Math.max(options.healAutomatic ? 80 : 0, Math.min(95, options.healHardness))
    : Math.min(100, Math.max(0, options.brushHardness));

  if (hardness <= 0 || hardness >= 100) {
    return { innerRadius: null, outerRadius };
  }

  return {
    innerRadius: Math.max(0.5, outerRadius * (hardness / 100)),
    outerRadius,
  };
}
