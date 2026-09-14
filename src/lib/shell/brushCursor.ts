import type { ToolId, ToolOptionsState } from '@/model/EditorValueTypes';
import { toolHasFamily } from '@/model/toolRegistry';
import { healEffectiveDiameter } from '@/lib/shell/healReadout';

type BrushCursorOptions = Pick<ToolOptionsState, 'brushHardness' | 'brushSize' | 'liquifySize'>;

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

  // Heal is the one brush-cursor tool whose footprint is not its brush size: a
  // bounded spot repairs at most `HEAL_MAX_DIAMETER`, and the Size slider
  // reaches 256. Drawing the full Size there promised a ring up to a third
  // wider than the area the click will ever change. The hardness ring stays
  // proportional because it is derived from the clamped outer radius.
  const diameter = activeTool === 'heal' ? healEffectiveDiameter(options.brushSize) : Math.max(1, options.brushSize);
  const outerRadius = Math.max(0.5, (diameter * safeZoom) / 2);

  if (activeTool === 'pencil') {
    return { innerRadius: null, outerRadius };
  }

  const hardness = Math.min(100, Math.max(0, options.brushHardness));

  if (hardness <= 0 || hardness >= 100) {
    return { innerRadius: null, outerRadius };
  }

  return {
    innerRadius: Math.max(0.5, outerRadius * (hardness / 100)),
    outerRadius,
  };
}
