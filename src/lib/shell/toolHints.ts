import type { LassoMode, MarqueeStyle, ToolId } from '@/model/EditorValueTypes';
import type { SelectionCombineMode } from '@/model/Selection';
import { toolHasFamily, toolsInFamily } from '@/model/toolRegistry';
import { SHORTCUTS, TOOL_LABELS, TOOL_SHORTCUTS, shortcutAccessibleLabel } from '@/lib/shell/keymap';
import { isSelectionTool, type SelectionToolId } from '@/lib/selection/selectionInteraction';
import { altKeyName, currentPlatformLabel, shortcutGlyphLabel, shortcutPlatform } from '@/lib/shell/shortcutLabels';

type ToolHintLayerType = 'adjustment' | 'group' | 'raster';

export interface ToolHintLayer {
  locked: boolean;
  type: ToolHintLayerType;
  /**
   * Whether the layer carries vector content. `type` cannot answer this: a text
   * or shape layer is `type: 'raster'` with a sidecar, so the Direct Selection
   * hint promised its gesture on every layer in the document. Optional and
   * false by default, which keeps every caller that predates it byte-identical.
   */
  vector?: boolean;
}

export interface ToolHintContext {
  activeLayer: ToolHintLayer | null;
  editingMask: boolean;
  /**
   * How the mask being painted behaves: `off` when it is disabled, `inverted` when black reveals
   * and white hides. Optional so callers without a mask to describe keep the plain mask hint.
   */
  maskState?: 'off' | 'inverted';
  hasDocument: boolean;
  hasSelection: boolean;
  /**
   * Quick mask reroutes brush, pencil and eraser to the selection mask and
   * refuses nine other raster tools. Optional and false by default so every
   * caller that has not been taught about it keeps its exact hint.
   */
  quickMaskActive?: boolean;
  /**
   * The reason the canvas would refuse a press with this tool, as its cursor
   * and pointer readout say it (`toolPressBlock`), or null. A hint must never
   * promise a stroke the press refuses. Optional so callers without a document
   * view keep their exact hint.
   */
  pressRefusal?: (tool: ToolId) => string | null;
  transformMode?: 'scale' | 'distort';
  /** Free Transform holds a group or several selected layers; `pressRefusal` answers when none of them can move. */
  transformsSet?: boolean;
  /** Select > Transform Selection has the canvas, whatever the tool. */
  transformingSelection?: boolean;
  /** True while a rotate drag is held: the idle hint would still tell the person to drag a corner. */
  transformRotating?: boolean;
  /**
   * Lasso's active mode. Polygon mode builds points by clicking rather than
   * dragging; optional so callers that do not track lasso mode keep the
   * generic selection hint.
   */
  lassoMode?: LassoMode;
  /** Marquee's style (Fixed size places instead of drawing); optional like `lassoMode`. */
  marqueeStyle?: MarqueeStyle;
  /** The options bar's stored combine mode; only New lets a drag inside move the outline. */
  selectionMode?: SelectionCombineMode;
  /** Healing is on Sampled, so it needs a source. Absent describes Spot Healing, the default. */
  healSampled?: boolean;
  /** This document has a Clone and Healing source. Absent describes how to set one. */
  retouchSourceSet?: boolean;
  /**
   * Ask's Point or Brush marking mode, as the Ask area state names it. While it
   * is armed the canvas sends every click or drag to Ask whatever the active
   * tool, so the hint says what Ask will do instead of describing the tool.
   * Optional and idle by default so every caller that predates it keeps its
   * exact hint.
   */
  askAreaToolMode?: AskAreaHintMode;
  /**
   * What Ask's object finder is doing: downloading its model (the first mark
   * on this device), finding the object a Point click named, or neither.
   */
  askAreaFinder?: AskAreaFinderState;
  /** An Ask area is already marked on this photo, so a modifier drag in Brush takes away from it. */
  askAreaHasMark?: boolean;
}

/** Ask's area marking mode; the same union as the Ask area state's tool mode. */
export type AskAreaHintMode = 'idle' | 'point' | 'brush';

/** Ask's object finder: only `downloading` may claim it is getting ready. */
export type AskAreaFinderState = 'ready' | 'finding' | 'downloading';

export interface ToolTooltipMeta {
  ariaLabel: string;
  hint: string;
  label: string;
  shortcut: string;
}

export interface ToolHintStatusMeta {
  ariaLabel: string;
  label: string;
  tooltip: string;
}

export { altKeyName };

/**
 * The two routes to a clone or healing source, sized for the status line and
 * spelled for the platform. `CLONE_SOURCE_ROUTES_BRIEF` says the same thing for
 * surfaces that have not learned the platform word yet.
 */
function cloneSourceRoutesHint(platform: string): string {
  return altKeyName(platform) + '-click or Set source';
}

/** Spot Healing finds its own texture; Sampled needs a source first, then keeps it. */
export function healToolHint(platform = currentPlatformLabel(), sampled = false, sourceSet = false): string {
  if (!sampled) return `Click a speck to remove it, or drag along a scratch; ${altKeyName(platform)}-click picks a source instead.`;
  return sourceSet
    ? `Drag to heal, Shift-click for a line; ${altKeyName(platform)}-click picks a new source.`
    : `${cloneSourceRoutesHint(platform)} picks clean texture to copy, then drag over the mark.`;
}

export const TRANSFORM_ROTATING_HINT = 'Drag around the layer to turn it; Shift snaps to 15°; release applies, Esc cancels.';

/** Transform's idle hints. Esc and Enter belong to Distort only. */
export function transformToolHint(mode: 'scale' | 'distort' | undefined, platform = currentPlatformLabel()): string {
  if (mode === 'distort') {
    return 'Drag a corner to distort; Enter applies, Esc cancels; release applies, Undo reverts.';
  }
  return 'Drag a corner to scale (' + altKeyName(platform) + ': from center), outside it to rotate; release applies, Undo reverts.';
}

/**
 * The tools quick mask pauses, read from the one place per-tool facts live.
 *
 * Brush, pencil and eraser are rerouted to the selection mask; every tool in this
 * family refuses before any side effect. The canvas reads the same family, so the
 * two can no longer drift.
 */
export const QUICK_MASK_REFUSED_TOOL_IDS: ReadonlySet<ToolId> = new Set<ToolId>(
  toolsInFamily('quick-mask-paused'),
);

/**
 * The one sentence that explains a refused quick-mask gesture.
 *
 * The canvas shows it as a toast, once per session. The hint and every tool
 * tooltip now say the same thing for as long as the mode is on, which is the
 * only persistent naming of quick mask below 1440 px: the status bar's
 * `Target: Quick Mask` field is gated there, and quick mask replaces the
 * marching ants with a tint, so nothing else on screen says the stroke will
 * land on the selection.
 */
export const QUICK_MASK_REFUSAL_HINT =
  'Quick mask is on: brush, pencil, and eraser paint the selection mask. Leave quick mask ('
  + shortcutGlyphLabel(SHORTCUTS.quickMask)
  + ') to use this tool.';

/**
 * Refuses a layer pixel edit (Delete, the fill keys, Cut, menu fills and baked
 * filters) while quick mask is on. Shown on every refusal, unlike the once-per-session
 * tool hint, because each press is a deliberate command that would otherwise do nothing.
 */
export const QUICK_MASK_LAYER_EDIT_REFUSAL =
  'Quick mask is on, so this would change the layer instead of the selection. Leave quick mask ('
  + shortcutGlyphLabel(SHORTCUTS.quickMask)
  + ') first.';

/** How to start with Direct Selection while no shape or path layer is active. */
export const DIRECT_SELECT_LAYER_REQUIRED_HINT = 'Click a shape or path to edit its anchors.';

/** The Gradient target requirement, shared by the persistent hint and refusal toast. */
export const GRADIENT_TARGET_REQUIRED_HINT = 'Select an unlocked pixel layer or its mask before using Gradient.';
export const GRADIENT_TARGET_REQUIRED_TOAST = GRADIENT_TARGET_REQUIRED_HINT;

export const WAND_TOOL_HINT = 'Click to select similar pixels; hover to preview.';

/** What a rerouted brush, pencil or eraser stroke does while quick mask is on. */
export const QUICK_MASK_PAINT_HINT =
  'Drag to paint the selection mask; ' + shortcutGlyphLabel(SHORTCUTS.quickMask) + ' leaves quick mask.';

/**
 * What a click or drag does while Ask's Point or Brush is armed. The Esc words
 * follow what Esc does there, as Ask's own composer line says them: a Point
 * click ends the mode by itself, so Esc only cancels; Esc ends Brush and keeps
 * what was brushed. Only a running download says the finder is getting ready.
 */
export function askAreaHintText(
  mode: Exclude<AskAreaHintMode, 'idle'>,
  state: Readonly<{ finder?: AskAreaFinderState; hasMark?: boolean }> = {},
  platform = currentPlatformLabel(),
): string {
  if (state.finder === 'downloading') {
    // No Esc words: Esc ends the mode but not the download, which Ask's own Cancel stops.
    return 'Downloading the object finder…';
  }
  if (state.finder === 'finding') {
    return 'Finding the object…';
  }
  if (mode === 'point') {
    return 'Click an object or background on the photo · Esc cancels';
  }
  if (!state.hasMark) {
    return 'Brush over the part to change · Esc finishes';
  }
  const key = shortcutPlatform(platform) === 'mac' ? '⌥' : 'Alt';
  return 'Drag to add · ' + key + '-drag to take away · Esc finishes';
}

/** What a drag does with each effect brush, whichever of its modes is on. */
function effectBrushAction(tool: ToolId, platform: string): string {
  switch (tool) {
    case 'blurSharpen': return 'Drag to blur or sharpen (' + altKeyName(platform) + ' swaps them), Shift-click for a line';
    case 'dodgeBurn': return 'Drag to lighten or darken, Shift-click for a line';
    case 'smudge': return 'Drag to smear color, Shift-click for a line';
    case 'sponge': return 'Drag to add or remove color, Shift-click for a line';
    default: return 'Drag to apply the effect';
  }
}

/** The `maskState` of a layer's own mask. Off wins: a disabled mask shows no stroke, inverted or not. */
export function maskHintState(layer: { maskEnabled: boolean; maskProperties?: { inverted?: boolean } } | null): ToolHintContext['maskState'] {
  return !layer ? undefined : !layer.maskEnabled ? 'off' : layer.maskProperties?.inverted ? 'inverted' : undefined;
}

function canEditRasterLayer(context: ToolHintContext): boolean {
  return context.activeLayer?.type === 'raster' && !context.activeLayer.locked;
}

/** Any unlocked layer's mask takes paint: an adjustment or a group has no pixels, but its mask does. */
function canPaintTarget(context: ToolHintContext): boolean {
  return context.editingMask ? Boolean(context.activeLayer && !context.activeLayer.locked) : canEditRasterLayer(context);
}

function targetName(context: ToolHintContext): string {
  return context.editingMask ? 'mask' : 'pixels';
}

function selectionClearHint(context: ToolHintContext): string {
  return context.hasSelection ? ' ' + shortcutGlyphLabel(SHORTCUTS.selectNone) + ' deselects.' : '';
}

/**
 * Idle selection hints. With nothing selected they name the keys that shape the outline; with a selection,
 * Shift and Alt combine instead, so the hint names that and the way to deselect.
 */
function selectionToolHint(tool: SelectionToolId, context: ToolHintContext, alt: string): string {
  const combine = 'Shift adds, ' + alt + ' subtracts.' + selectionClearHint(context);
  const startWith = 'start with Shift to add, ' + alt + ' to subtract.' + selectionClearHint(context);

  if (tool === 'wand') {
    return context.hasSelection ? 'Click to select similar pixels; ' + combine : WAND_TOOL_HINT;
  }

  if (tool === 'quickSelect') {
    const sizes = SHORTCUTS.brushSizeDown + '/' + SHORTCUTS.brushSizeUp + ' changes size.';
    return context.hasSelection
      ? 'Paint to add up to the edges, ' + alt + ' subtracts; ' + sizes + selectionClearHint(context)
      : 'Paint over something to select it up to its edges, Esc cancels; ' + sizes;
  }

  if (tool === 'magneticLasso') {
    return context.hasSelection
      ? 'Click along an edge, Enter closes; ' + startWith
      : 'Click edge-snapping anchors; Backspace undoes one, Enter closes, Esc cancels.';
  }

  if (tool === 'lasso' && context.lassoMode === 'polygon') {
    return context.hasSelection
      ? 'Click points, Enter closes; ' + startWith
      : 'Click points; Shift snaps to 45°, Backspace undoes one, Enter or double-click closes, Esc cancels.';
  }

  if (tool === 'lasso' && context.lassoMode === 'ring-assist') {
    return 'Circle an object to find its edge; Esc cancels.' + selectionClearHint(context);
  }

  if (tool === 'marquee' && context.marqueeStyle === 'fixed-size') {
    return context.hasSelection
      ? 'Click to place the set size; ' + combine
      : 'Click to place a selection of the set size, or drag to position it; Esc cancels.';
  }

  if (context.hasSelection) {
    // Only New carries the outline; the other modes draw from any press.
    const carries = (context.selectionMode ?? 'replace') === 'replace';
    return (carries ? 'Drag to select, or drag inside to move; ' : 'Drag to select; ') + combine;
  }

  return tool === 'marquee'
    ? 'Drag to select, Esc cancels; Shift keeps sides equal, ' + alt + ' centers, Space moves it.'
    : 'Drag around an area, Esc cancels; Space moves the outline.';
}

/**
 * The status-bar and tool-tooltip hint for the active tool. Idle hints lead with
 * the primary action and stay short enough for the one-line status hint (the
 * test holds every tool to 100 characters); refusals say why a press would fail.
 * `platform` spells the modifier key and exists for tests.
 */
export function toolHintText(activeTool: ToolId, context: ToolHintContext, platform = currentPlatformLabel()): string {
  const alt = altKeyName(platform);

  if (!context.hasDocument) {
    return 'Open, paste, or create a document to start editing.';
  }

  // An armed Ask mode takes the canvas's clicks and drags from every tool, so it
  // outranks quick mask and every per-tool branch below.
  if (context.askAreaToolMode !== undefined && context.askAreaToolMode !== 'idle') {
    return askAreaHintText(context.askAreaToolMode, { finder: context.askAreaFinder, hasMark: context.askAreaHasMark });
  }

  if (context.transformingSelection) {
    return 'Drag inside to move the outline, a handle to scale, outside to turn; Enter applies, Esc cancels.';
  }

  // Quick mask changes what a stroke means, so it outranks every per-tool
  // branch below — including the unlocked-raster-layer guards, because a
  // rerouted stroke writes the selection mask and needs no layer at all.
  if (context.quickMaskActive) {
    if (toolHasFamily(activeTool, 'basic-paint')) {
      return QUICK_MASK_PAINT_HINT;
    }

    if (QUICK_MASK_REFUSED_TOOL_IDS.has(activeTool)) {
      return QUICK_MASK_REFUSAL_HINT;
    }
  }

  const pressRefusal = context.pressRefusal?.(activeTool);
  if (pressRefusal) {
    return pressRefusal + '.';
  }

  if (toolHasFamily(activeTool, 'basic-paint')) {
    if (!canPaintTarget(context)) {
      return 'Select an unlocked pixel layer to paint.';
    }

    const sizes = SHORTCUTS.brushSizeDown + '/' + SHORTCUTS.brushSizeUp + ' changes size.';
    if (context.editingMask) {
      if (context.maskState === 'off') {
        return 'This mask is off: strokes change it, but show only once you enable it.';
      }
      const inverted = context.maskState === 'inverted';
      const result = activeTool === 'eraser'
        ? 'Drag to ' + (inverted ? 'reveal' : 'hide')
        : inverted ? 'Black reveals, white hides, ' + SHORTCUTS.swapColors + ' swaps' : 'Black hides, white reveals, ' + SHORTCUTS.swapColors + ' swaps';
      return result + '; Shift-click draws a line, Esc resets it; ' + sizes;
    }

    const stroke = activeTool === 'eraser'
      ? 'Drag to erase to transparent; Shift-click erases a line'
      : 'Drag to paint pixels; Shift-click draws a line';
    return stroke + ', Esc resets it; ' + sizes;
  }

  if (toolHasFamily(activeTool, 'effect-brush')) {
    if (!canEditRasterLayer(context) || context.editingMask) {
      return 'Select an unlocked pixel layer to use this brush.';
    }
    return effectBrushAction(activeTool, platform) + '; ' + SHORTCUTS.brushSizeDown + '/' + SHORTCUTS.brushSizeUp + ' changes size.';
  }

  if (activeTool === 'clone') {
    if (!canEditRasterLayer(context)) {
      return 'Select an unlocked pixel layer to clone.';
    }

    if (context.retouchSourceSet) {
      return 'Drag to clone, Shift-click for a line; ' + alt + '-click picks a new source.';
    }

    return cloneSourceRoutesHint(platform) + ' first, then drag to paint ' + targetName(context) + '.';
  }

  if (activeTool === 'heal') {
    if (!canEditRasterLayer(context) || context.editingMask) {
      return 'Select an unlocked pixel layer to heal.';
    }

    return healToolHint(platform, context.healSampled, context.retouchSourceSet);
  }

  if (activeTool === 'liquify') {
    if (!canEditRasterLayer(context)) {
      return 'Select an unlocked pixel layer to liquify.';
    }

    return 'Drag to warp, Esc cancels; ' + altKeyName(platform) + ' reverses Grow, Shrink and Twirl; ' + SHORTCUTS.brushSizeDown + '/' + SHORTCUTS.brushSizeUp + ' changes size.';
  }

  if (activeTool === 'move') {
    if (!canEditRasterLayer(context)) {
      return 'Select an unlocked pixel layer to move it.';
    }

    return 'Drag, or nudge with arrows (Shift: 10 px).';
  }

  if (activeTool === 'transform') {
    if (!context.transformsSet && !canEditRasterLayer(context)) {
      return 'Select an unlocked pixel layer to transform.';
    }

    return context.transformRotating ? TRANSFORM_ROTATING_HINT : transformToolHint(context.transformsSet ? 'scale' : context.transformMode, platform);
  }

  if (isSelectionTool(activeTool)) {
    return selectionToolHint(activeTool, context, alt);
  }

  if (activeTool === 'crop') {
    return 'Drag a crop box, then refine its handles; Enter applies, Esc cancels.';
  }

  if (activeTool === 'bucket') {
    return 'Click to fill similar pixels with the foreground color.';
  }

  if (activeTool === 'gradient') {
    if (!canPaintTarget(context)) {
      return GRADIENT_TARGET_REQUIRED_HINT;
    }

    return 'Drag from where it should start to where it should end, then adjust its handles; Shift snaps to 45°.';
  }

  if (activeTool === 'text') {
    return 'Click to add text, or drag a box for it. Click existing text to edit it.';
  }

  if (activeTool === 'shape') {
    return 'Drag to draw; Shift constrains, ' + alt + ' draws from the center, Space moves it, Esc cancels.';
  }

  if (activeTool === 'pen') {
    return 'Click for corners, drag for curves, Shift for 45°; Enter commits, Backspace undoes one, Esc cancels.';
  }

  if (activeTool === 'directSelect') {
    // Every refusal downstream is silent — pointer-down and the arrow nudge both
    // return without feedback, and the canvas draws no overlay — so the hint is
    // where the precondition has to be said.
    if (!context.activeLayer?.vector) {
      return DIRECT_SELECT_LAYER_REQUIRED_HINT;
    }

    return 'Drag anchors, handles or corner grips; ' + alt + '-drag breaks a tangent, Arrows nudge (Shift: 10 px).';
  }

  if (activeTool === 'picker') {
    return 'Click to sample the active color target; ' + alt + '-click samples the opposite one.';
  }

  if (activeTool === 'zoom') {
    return 'Click to zoom in, ' + alt + '-click out, drag to frame; double-click the Zoom tool for 100%.';
  }

  if (activeTool === 'hand') {
    return 'Drag to pan; Space pans from most tools; double-click the Hand tool to fit.';
  }

  return 'Choose a tool or command to continue editing.';
}

export function toolTooltipMeta(tool: ToolId, context: ToolHintContext): ToolTooltipMeta {
  const label = TOOL_LABELS[tool];
  const shortcut = TOOL_SHORTCUTS[tool];

  return {
    ariaLabel: shortcutAccessibleLabel(label, shortcut),
    hint: toolHintText(tool, context),
    label,
    shortcut,
  };
}

export function toolHintStatusMeta(tool: ToolId, context: ToolHintContext): ToolHintStatusMeta {
  const hint = toolHintText(tool, context);

  return {
    ariaLabel: 'Tool hint: ' + hint,
    label: hint,
    tooltip: hint,
  };
}
