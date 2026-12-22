import type { ToolId, ToolOptionsState } from '@/model/EditorValueTypes';
import { toolHasFamily } from '@/model/toolRegistry';
import { ownBrushSize } from '@/lib/shell/toolSizeLimits';
import { healEffectiveDiameter } from '@/lib/shell/healReadout';
import type { LiquifyMode } from '@/model/ToolValueTypes';

type BrushCursorOptions = Pick<ToolOptionsState, 'healAutomatic' | 'brushHardness' | 'brushSize' | 'healHardness' | 'liquifySize' | 'quickSelectSize'>
  & Partial<Pick<ToolOptionsState, 'brushTipAngle' | 'brushTipId' | 'eraserTipAngle' | 'eraserTipId'>>;

export interface BrushCursorMetrics {
  innerRadius: number | null;
  outerRadius: number;
  /** A non-square image tip's outline in screen pixels, angle in radians clockwise; absent when the ring is round. */
  ellipse?: { radiusX: number; radiusY: number; angle: number };
}

/** Which way a Liquify press moves pixels, as marks on its brush ring; `none` follows the drag. */
export type LiquifyRingMark = 'none' | 'out' | 'in' | 'counterclockwise' | 'clockwise';

/** Mirrors the reversal in `applyLiquifyDab`: Alt swaps Grow and Shrink, turns Twirl round and leaves Push alone. */
export function liquifyRingMark(mode: LiquifyMode, reversed: boolean): LiquifyRingMark {
  switch (mode) {
    case 'push': return 'none';
    case 'grow': return reversed ? 'in' : 'out';
    case 'shrink': return reversed ? 'out' : 'in';
    case 'twirl': return reversed ? 'clockwise' : 'counterclockwise';
  }
}

export function brushCursorMetrics(activeTool: ToolId, options: BrushCursorOptions, zoom: number, tip: { readonly width: number; readonly height: number } | null = null): BrushCursorMetrics | null {
  if (!toolHasFamily(activeTool, 'brush-cursor')) {
    return null;
  }

  const safeZoom = Math.max(0.001, zoom);

  // A brush with its own size has no hardness falloff ring.
  const own = ownBrushSize(activeTool);
  if (own) {
    return { innerRadius: null, outerRadius: Math.max(0.5, (Math.max(1, options[own.option]) * safeZoom) / 2) };
  }

  // Match the selected healing mode’s repaired footprint, including inherited brush sizes.
  const diameter = activeTool === 'heal' ? healEffectiveDiameter(options.brushSize, options.healAutomatic === true) : Math.max(1, options.brushSize);
  const outerRadius = Math.max(0.5, (diameter * safeZoom) / 2);

  // An image tip brings its own edge, so Hardness (and its ring) says nothing about the stroke.
  const usesImageTip = (activeTool === 'brush' && Boolean(options.brushTipId)) || (activeTool === 'eraser' && Boolean(options.eraserTipId));

  if (usesImageTip && tip && tip.width !== tip.height) {
    // The same proportions and turn as `stampDab` gives the tip.
    const edge = Math.max(tip.width, tip.height);
    const degrees = (activeTool === 'eraser' ? options.eraserTipAngle : options.brushTipAngle) ?? 0;
    return {
      innerRadius: null,
      outerRadius,
      ellipse: { radiusX: outerRadius * tip.width / edge, radiusY: outerRadius * tip.height / edge, angle: degrees * Math.PI / 180 },
    };
  }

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
