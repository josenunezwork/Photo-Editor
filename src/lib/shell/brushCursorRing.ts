import type { ToolId, ToolOptionsState } from '@/model/EditorValueTypes';
import { toolHasFamily } from '@/model/toolRegistry';
import { quickSelectCombineMode, type SelectionModifierKeys } from '@/lib/selection/selectionInteraction';
import { brushHasHardness, ownBrushSize } from '@/lib/shell/toolSizeLimits';
import { healEffectiveDiameter, healEffectiveHardness } from '@/lib/shell/healReadout';
import type { LiquifyMode } from '@/model/ToolValueTypes';

type BrushRingOptions = Pick<ToolOptionsState, 'healAutomatic' | 'brushHardness' | 'brushSize' | 'healHardness' | 'liquifySize' | 'quickSelectSize'>
  & Partial<Pick<ToolOptionsState, 'brushTipAngle' | 'brushTipId' | 'eraserTipAngle' | 'eraserTipId'>>;

export interface BrushRingMetrics {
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

/** What a brush ring says about the way its tool works: Liquify's direction, or which half of a paired tool is in hand. */
export type BrushRingMark = LiquifyRingMark | 'plus' | 'minus';

type BrushRingMarkOptions = Pick<ToolOptionsState, 'blurSharpenMode' | 'dodgeBurnMode' | 'liquifyMode' | 'quickSelectMode' | 'spongeMode'>;

/** A stroke that began with Alt keeps its direction whatever the key does next, so its session's value wins over the key. */
export interface BrushRingMarkInput {
  readonly keys: SelectionModifierKeys;
  /** The running stroke is reversed, or null with no stroke. */
  readonly strokeReversed: boolean | null;
  readonly hasSelection: boolean;
}

/** `+` where the tool adds light, colour, detail or selection; `-` where it takes it away. */
export function brushRingMark(activeTool: ToolId, options: BrushRingMarkOptions, { keys, strokeReversed, hasSelection }: BrushRingMarkInput): BrushRingMark {
  const reversed = strokeReversed ?? keys.altKey;
  const sign = (adds: boolean) => adds !== reversed ? 'plus' : 'minus';
  if (!toolHasFamily(activeTool, 'brush-cursor')) return 'none';
  switch (activeTool) {
    case 'liquify': return liquifyRingMark(options.liquifyMode, reversed);
    case 'dodgeBurn': return sign(options.dodgeBurnMode === 'dodge');
    case 'sponge': return sign(options.spongeMode === 'saturate');
    case 'blurSharpen': return sign(options.blurSharpenMode === 'sharpen');
    case 'quickSelect': return quickSelectCombineMode(keys, options.quickSelectMode, hasSelection) === 'subtract' ? 'minus' : 'plus';
    case 'brush': case 'pencil': case 'eraser': case 'clone': case 'heal': case 'historyBrush': case 'smudge': return 'none';
    default: return activeTool satisfies never;
  }
}

/** The size and hardness a stroke would use, in photo pixels and percent. `hardness` is null where the tool has none. */
export interface BrushInHand {
  readonly tool: ToolId;
  readonly size: number;
  readonly hardness: number | null;
}

export function brushInHand(tool: ToolId, options: BrushRingOptions): BrushInHand | null {
  // At 1:1 the ring's radius is the brush's own, so a zoom never reads as a new size.
  const metrics = brushRingMetrics(tool, options, 1);
  if (!metrics) return null;
  const hardness = !brushHasHardness(tool, options) ? null
    : tool === 'heal' ? healEffectiveHardness(options.healHardness, options.healAutomatic === true) : options.brushHardness;
  return { tool, size: metrics.outerRadius * 2, hardness };
}

/** Which value a person just changed on the brush they were already holding. Picking up another tool changes neither. */
export function changedBrushValue(before: BrushInHand | null, now: BrushInHand | null): 'size' | 'hardness' | null {
  if (!before || before.tool !== now?.tool) return null;
  if (before.size !== now.size) return 'size';
  return before.hardness !== null && now.hardness !== null && before.hardness !== now.hardness ? 'hardness' : null;
}

export function brushRingMetrics(activeTool: ToolId, options: BrushRingOptions, zoom: number, tip: { readonly width: number; readonly height: number } | null = null): BrushRingMetrics | null {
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
