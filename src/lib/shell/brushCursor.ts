import type { ToolId, ToolOptionsState } from '@/model/EditorValueTypes';
import { toolHasFamily } from '@/model/toolRegistry';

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

  const outerRadius = Math.max(0.5, (Math.max(1, options.brushSize) * safeZoom) / 2);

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
