import { transformGeometryCopy } from './transformGeometryCopy';
import type { ToolId } from '@/model/EditorValueTypes';
import { toolHasFamily, toolsInFamily } from '@/model/toolRegistry';
import { SHORTCUTS, TOOL_LABELS, TOOL_SHORTCUTS, shortcutAccessibleLabel } from '@/lib/shell/keymap';
import { HEAL_AUTOMATIC_MAX_DIAMETER } from './healReadout';
import { CLONE_SOURCE_ROUTES_BRIEF } from '@/lib/shell/cloneSourceRoutes';
import { currentPlatformLabel, shortcutPlatform } from '@/lib/shell/shortcutLabels';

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

/** Healing keeps source texture and publishes one undoable stroke on release. */
export const HEAL_TOOL_HINT = `Drag to repair with overlapping dabs; up to ${HEAL_AUTOMATIC_MAX_DIAMETER} px, Spot Heal finds surrounding texture automatically. ${CLONE_SOURCE_ROUTES_BRIEF} pins a source that follows the stroke.`;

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
  + SHORTCUTS.quickMask
  + ') to use this tool.';

/**
 * Direct Selection's precondition, the same sentence the Inspector's vector
 * gates use. It is a hint rather than a toast, so it takes no trailing period.
 */
export const DIRECT_SELECT_LAYER_REQUIRED_HINT = 'Select a shape or path layer first';

/** The Gradient target requirement, shared by the persistent hint and refusal toast. */
export const GRADIENT_TARGET_REQUIRED_HINT = 'Select an unlocked raster layer or its mask before using Gradient';
export const GRADIENT_TARGET_REQUIRED_TOAST = GRADIENT_TARGET_REQUIRED_HINT + '.';

export const WAND_TOOL_HINT = 'Hover to preview. Click to select similar pixels. Use the options bar for New/Add/Subtract/Intersect.';

/** What a rerouted brush, pencil or eraser stroke does while quick mask is on. */
export const QUICK_MASK_PAINT_HINT =
  'Drag to paint the selection mask; ' + SHORTCUTS.quickMask + ' leaves quick mask.';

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
    return 'Getting the object finder ready for Ask (one time)…';
  }
  if (state.finder === 'finding') {
    return 'Finding the object you clicked for Ask…';
  }
  if (mode === 'point') {
    return 'Click an object or the background to mark it for Ask · Esc to cancel';
  }
  if (!state.hasMark) {
    return 'Drag to mark an area for Ask · Esc when done';
  }
  const takeAway = shortcutPlatform(platform) === 'mac' ? '⌥' : 'Alt';
  return 'Drag to add to the area for Ask · hold ' + takeAway + ' and drag to take away · Esc when done';
}

function canEditRasterLayer(context: ToolHintContext): boolean {
  return context.activeLayer?.type === 'raster' && !context.activeLayer.locked;
}

function targetName(context: ToolHintContext): string {
  return context.editingMask ? 'mask' : 'pixels';
}

function selectionClearHint(context: ToolHintContext): string {
  return context.hasSelection ? ' ' + SHORTCUTS.selectNone + ' clears the current selection.' : '';
}

export function toolHintText(activeTool: ToolId, context: ToolHintContext): string {
  if (!context.hasDocument) {
    return 'Open, paste, or create a document to start editing.';
  }

  // An armed Ask mode takes the canvas's clicks and drags from every tool, so it
  // outranks quick mask and every per-tool branch below.
  if (context.askAreaToolMode !== undefined && context.askAreaToolMode !== 'idle') {
    return askAreaHintText(context.askAreaToolMode, { finder: context.askAreaFinder, hasMark: context.askAreaHasMark });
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
    if (!canEditRasterLayer(context)) {
      return 'Select an unlocked raster layer to paint.';
    }

    return 'Drag to paint ' + targetName(context) + '; hold Shift to preview, then Shift-click to connect the last painted endpoint with a straight line. Escape clears the endpoint; ' + SHORTCUTS.brushSizeDown + '/' + SHORTCUTS.brushSizeUp + ' changes brush size.';
  }

  if (toolHasFamily(activeTool, 'effect-brush')) {
    if (!canEditRasterLayer(context) || context.editingMask) {
      return 'Select unlocked raster-layer pixels to use this brush.';
    }
    return 'Drag over layer pixels to apply the effect; ' + SHORTCUTS.brushSizeDown + '/' + SHORTCUTS.brushSizeUp + ' changes brush size.';
  }

  if (activeTool === 'clone') {
    if (!canEditRasterLayer(context)) {
      return 'Select an unlocked raster layer to clone.';
    }

    return CLONE_SOURCE_ROUTES_BRIEF + ' pins the clone source, then drag to paint ' + targetName(context) + '.';
  }

  if (activeTool === 'heal') {
    if (!canEditRasterLayer(context) || context.editingMask) {
      return 'Select an unlocked raster layer to heal.';
    }

    return HEAL_TOOL_HINT;
  }

  if (activeTool === 'liquify') {
    if (!canEditRasterLayer(context)) {
      return 'Select an unlocked raster layer to liquify.';
    }

    return 'Drag to warp pixels; choose Push, Grow, Shrink, or Twirl and adjust size and strength.';
  }

  if (activeTool === 'move') {
    if (!canEditRasterLayer(context)) {
      return 'Select an unlocked raster layer, then drag or use Arrows to nudge.';
    }

    return 'Drag the layer, or use Arrows to nudge and Shift+Arrows for 10 px.';
  }

  if (activeTool === 'transform') {
    if (!canEditRasterLayer(context)) {
      return 'Select an unlocked raster layer to transform.';
    }

    return context.transformMode === 'distort' ? transformGeometryCopy.distortHint : transformGeometryCopy.scaleHint;
  }

  if (activeTool === 'magneticLasso') {
    // Esc is the only way out of a half-drawn boundary, and the pen's hint one
    // branch below has always said so. The clause lands inside the sentence, not
    // after `selectionClearHint`, which is a separate statement about selections.
    return 'Click to drop anchors that snap to edges; Backspace removes the last, Enter closes, Esc cancels.' + selectionClearHint(context);
  }

  if (activeTool === 'wand') {
    return WAND_TOOL_HINT + selectionClearHint(context);
  }

  if (toolHasFamily(activeTool, 'selection')) {
    return 'Drag to define the selection; use the options bar for New/Add/Subtract/Intersect.' + selectionClearHint(context);
  }

  if (activeTool === 'crop') {
    return 'Start from Canvas or Start from Selection in tool options, or draw a crop box; refine handles or fields, Enter applies, Esc cancels.';
  }

  if (activeTool === 'bucket') {
    return 'Click to fill a similar region; threshold and sampling live in the options bar.';
  }

  if (activeTool === 'gradient') {
    if (!canEditRasterLayer(context)) {
      return GRADIENT_TARGET_REQUIRED_HINT;
    }

    return 'Drag from where the gradient should start to where it should end.';
  }

  if (activeTool === 'text') {
    return 'Click the canvas to place editable text with the current typography settings.';
  }

  if (activeTool === 'shape') {
    return 'Drag to draw a shape layer; Shift constrains to a square or circle.';
  }

  if (activeTool === 'pen') {
    return 'Click to add corner anchors, drag for smooth ones; Enter commits, Backspace removes the last, Esc cancels.';
  }

  if (activeTool === 'directSelect') {
    // Every refusal downstream is silent — pointer-down and the arrow nudge both
    // return without feedback, and the canvas draws no overlay — so the hint is
    // where the precondition has to be said.
    if (!context.activeLayer?.vector) {
      return DIRECT_SELECT_LAYER_REQUIRED_HINT;
    }

    return 'Drag anchors or handles on the active shape or path layer; Alt-drag breaks a tangent, Arrows nudge (Shift = 10 px).';
  }

  if (activeTool === 'picker') {
    return 'Click to sample the active color target; Alt-click samples the opposite target.';
  }

  if (activeTool === 'zoom') {
    return 'Click to zoom in, Alt-click to zoom out, or Shift-drag with a mouse or pen to frame an area without changing the selection; Escape cancels the frame. Pinch with two fingers to zoom. Use the viewport controls for keyboard zoom.';
  }

  if (activeTool === 'hand') {
    return 'Drag to pan the canvas; Space temporarily pans from most tools.';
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
