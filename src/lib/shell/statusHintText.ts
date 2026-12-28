import { type SelectionToolId, isSelectionTool } from '@/lib/selection/selectionInteraction';
import { shortcutAccessibleLabel } from '@/lib/shell/shortcutAria';
import { shortcutGlyphLabel, SHORTCUTS, currentPlatformLabel, shortcutPlatform, altKeyName, TOOL_SHORTCUTS } from '@/lib/shell/shortcutLabels';
import { AskAreaHintMode, AskAreaFinderState, StatusHintContext, QUICK_MASK_REFUSAL_HINT, GRADIENT_TARGET_REQUIRED_HINT, ToolTooltipMeta, StatusHintMeta } from '@/lib/shell/statusHints';
import type { TransformMode } from '@/model/EditorValueTypes';
import { type ToolId, type ToolIdInFamily, toolHasFamily, TOOL_LABELS, toolsInFamily } from '@/model/toolRegistry';


/** Every byte of the object finder is on this device, and it is not ready to answer yet. */
export const OBJECT_FINDER_STARTS = 'Getting the object finder ready…';

export const WAND_TOOL_HINT = 'Click to select similar pixels; hover to preview.';
/** What a rerouted brush, pencil or eraser stroke does while quick mask is on. */

export const QUICK_MASK_PAINT_HINT = 'Drag to paint the selection mask; ' + shortcutGlyphLabel(SHORTCUTS.quickMask) + ' leaves quick mask.';
/** What the status bar and options pill say while quick mask is on under a non-paint, non-paused tool. */
export const QUICK_MASK_OTHER_TOOL_HINT = 'Quick mask is on: press B to paint it, or ' + shortcutGlyphLabel(SHORTCUTS.quickMask) + ' to leave.';
/**
 * What a click or drag does while Ask's Point or Brush is armed. The Esc words
 * follow what Esc does there, as Ask's own composer line says them: a Point
 * click ends the mode by itself, so Esc only cancels; Esc ends Brush and keeps
 * what was brushed.
 */

export function askAreaHintText(
  mode: Exclude<AskAreaHintMode, 'idle'>,
  state: Readonly<{ finder?: AskAreaFinderState; hasMark?: boolean; }> = {},
  platform = currentPlatformLabel()
): string {
  if (state.finder === 'downloading') {
    // No Esc words: Esc ends the mode but not the download, which Ask's own Cancel stops.
    return 'Downloading the object finder…';
  }
  if (state.finder === 'preparing') {
    return OBJECT_FINDER_STARTS;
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
function effectBrushAction(tool: ToolIdInFamily<'effect-brush'>, platform: string): string {
  const swap = ' (' + altKeyName(platform) + ' swaps them)';
  switch (tool) {
    case 'blurSharpen': return 'Drag to blur or sharpen' + swap + ', Shift-click for a line';
    case 'dodgeBurn': return 'Drag to lighten or darken' + swap + ', Shift-click for a line';
    case 'smudge': return 'Drag to smear color, Shift-click for a line';
    case 'sponge': return 'Drag to add or remove color' + swap + ', Shift-click for a line';
  }
}
/** The `maskState` of a layer's own mask: a disabled mask shows no stroke. */
export function maskHintState(layer: { maskEnabled: boolean } | null): StatusHintContext['maskState'] {
  return layer && !layer.maskEnabled ? 'off' : undefined;
}
function canEditRasterLayer(context: StatusHintContext): boolean {
  return context.activeLayer?.type === 'raster' && !context.activeLayer.locked;
}
/** Any unlocked layer's mask takes paint: an adjustment or a group has no pixels, but its mask does. */
function canPaintTarget(context: StatusHintContext): boolean {
  return context.editingMask ? Boolean(context.activeLayer && !context.activeLayer.locked) : canEditRasterLayer(context);
}
function targetName(context: StatusHintContext): string {
  return context.editingMask ? 'mask' : 'pixels';
}
function selectionClearHint(context: StatusHintContext): string {
  return context.hasSelection ? ' ' + shortcutGlyphLabel(SHORTCUTS.selectNone) + ' deselects.' : '';
}
/**
 * Idle selection hints. With nothing selected they name the keys that shape the outline; with a selection,
 * Shift and Alt combine instead, so the hint names that and the way to deselect.
 */
function selectionStatusHint(tool: SelectionToolId, context: StatusHintContext, alt: string): string {
  const combine = 'Shift adds, ' + alt + ' subtracts.' + selectionClearHint(context);
  const startWith = 'start with Shift to add, ' + alt + ' to subtract.' + selectionClearHint(context);

  if (tool === 'wand') {
    return context.hasSelection ? 'Click to select similar pixels; ' + combine : WAND_TOOL_HINT;
  }

  if (tool === 'quickSelect') {
    const sizes = SHORTCUTS.brushSizeDown + '/' + SHORTCUTS.brushSizeUp + ' changes size.';
    return context.hasSelection
      ? 'Paint to add up to the edges, ' + alt + ' subtracts; ' + sizes + selectionClearHint(context)
      : 'Click a thing to select it, or paint over it, Esc cancels; ' + sizes;
  }

  if (tool === 'magneticLasso') {
    return context.hasSelection
      ? 'Click an edge and follow it, Enter closes; ' + startWith
      : 'Click an edge, then follow it; a click adds a point, Backspace undoes one, Enter closes, Esc cancels.';
  }

  if (tool === 'lasso' && context.lassoMode === 'polygon') {
    return context.hasSelection
      ? 'Click points, Enter closes; ' + startWith
      : 'Click points, Enter closes; Shift snaps to 45°, Backspace undoes one, Esc cancels.';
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
    if (tool === 'lasso' && context.steady) {
      return (carries ? 'Drag near an edge to snap, or drag inside to move; ' : 'Drag near an edge to snap; ') + combine;
    }
    return (carries ? 'Drag to select, or drag inside to move; ' : 'Drag to select; ') + combine;
  }

  return tool === 'marquee'
    ? 'Drag to select, Esc cancels; Shift keeps sides equal, ' + alt + ' centers, Space moves it.'
    : context.steady
      ? 'Drag roughly around a thing to snap to its edge, Esc cancels; Space moves it.'
      : 'Drag around an area, Esc cancels; Space moves the outline.';
}
/**
 * The status-bar and tool-tooltip hint for the active tool. Idle hints lead with
 * the primary action and stay short enough for the one-line status hint (the
 * test holds every tool to 100 characters); refusals say why a press would fail.
 * `platform` spells the modifier key and exists for tests.
 */

export function statusHintText(activeTool: ToolId, context: StatusHintContext, platform = currentPlatformLabel()): string {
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

  if (context.findingSpecks) {
    // Its own bar tells about the rings, once there are any.
    return 'Find Specks is open, Esc closes it.';
  }

  if (context.findingCables) {
    return 'Click a line to leave it out, drag to add one, Esc closes.';
  }

  if (context.changingWords === 'picking') return 'Change Words is open, Esc closes it.';
  if (context.changingWords === 'editing') return 'Pull a side for more room, a corner for a sign seen from the side; Enter keeps, Esc cancels.';

  // Quick mask changes what a stroke means, so it outranks every per-tool
  // branch below — including the unlocked-raster-layer guards, because a
  // rerouted stroke writes the selection mask and needs no layer at all.
  if (context.quickMaskActive) {
    if (toolHasFamily(activeTool, 'basic-paint')) {
      return context.steady && (activeTool === 'brush' || activeTool === 'eraser')
        ? 'Drag to paint the mask inside the edge, hold still to smooth; ' + shortcutGlyphLabel(SHORTCUTS.quickMask) + ' leaves quick mask.'
        : QUICK_MASK_PAINT_HINT;
    }

    if (QUICK_MASK_REFUSED_TOOL_IDS.has(activeTool)) {
      return QUICK_MASK_REFUSAL_HINT;
    }

    return QUICK_MASK_OTHER_TOOL_HINT;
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
      if (context.steady && (activeTool === 'brush' || activeTool === 'eraser')) {
        return activeTool === 'eraser'
          ? 'Drag to hide inside the edge, hold still to smooth; ' + sizes
          : 'Black hides, white reveals, ' + SHORTCUTS.swapColors + ' swaps; stays inside the edge, hold still to smooth; ' + sizes;
      }
      const result = activeTool === 'eraser'
        ? 'Drag to hide'
        : 'Black hides, white reveals, ' + SHORTCUTS.swapColors + ' swaps';
      return result + '; Shift-click draws a line, Esc resets it; ' + sizes;
    }

    if (context.steady && (activeTool === 'brush' || activeTool === 'eraser')) {
      if (activeTool === 'brush' && context.paintBlendMode === 'color') {
        return 'Drag to tint inside the edge you began on, hold still to smooth; ' + sizes;
      }
      return (activeTool === 'eraser' ? 'Drag to erase' : 'Drag to paint') + ', hold still to smooth into a line, arc or circle; ' + sizes;
    }

    const stroke = activeTool === 'eraser'
      ? 'Drag to ' + (context.activeLayer?.transparencyLocked ? 'paint the background color' : 'erase to transparent') + ', Shift-click for a line'
      : 'Drag to paint, Shift-click for a line';
    return stroke + '; Esc resets it; ' + sizes;
  }

  if (toolHasFamily(activeTool, 'effect-brush')) {
    if (!canEditRasterLayer(context) || context.editingMask) {
      return 'Select an unlocked pixel layer to use this brush.';
    }
    if (context.steady && (activeTool === 'dodgeBurn' || activeTool === 'sponge')) {
      const action = activeTool === 'dodgeBurn' ? 'Drag to lighten or darken inside the edge you began on' : 'Drag to change color inside the edge you began on';
      return action + '; ' + SHORTCUTS.brushSizeDown + '/' + SHORTCUTS.brushSizeUp + ' changes size.';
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

    return healStatusHint(platform, context.healSampled, context.retouchSourceSet);
  }

  if (activeTool === 'historyBrush') {
    if (!canEditRasterLayer(context) || context.editingMask) {
      return 'Select an unlocked pixel layer to use this brush.';
    }

    return 'Drag to bring a place back as it was ' + (context.historyStep ? `at “${context.historyStep}”` : 'opened') + ', Shift-click for a line; '
      + SHORTCUTS.brushSizeDown + '/' + SHORTCUTS.brushSizeUp + ' changes size.';
  }

  if (activeTool === 'liquify') {
    if (!canEditRasterLayer(context)) {
      return 'Select an unlocked pixel layer to liquify.';
    }

    return 'Drag to warp, Esc cancels; ' + altKeyName(platform) + ' reverses Grow, Shrink and Twirl; ' + SHORTCUTS.brushSizeDown + '/' + SHORTCUTS.brushSizeUp + ' changes size.';
  }

  if (activeTool === 'move') {
    if (!canEditRasterLayer(context) && !(context.transformsSet && !context.activeLayer?.locked)) {
      return 'Select an unlocked pixel layer to move it.';
    }

    return context.photoInFrame ? 'Double-click to move the photo inside its frame; drag moves the frame with it.' : 'Drag, or nudge with arrows (Shift: 10 px).';
  }

  if (activeTool === 'transform') {
    if (!context.transformsSet && !canEditRasterLayer(context)) {
      return 'Select an unlocked pixel layer to transform.';
    }

    return context.transformRotating ? TRANSFORM_ROTATING_HINT : transformStatusHint(context.transformsSet ? 'scale' : context.transformMode, platform);
  }

  if (isSelectionTool(activeTool)) {
    return selectionStatusHint(activeTool, context, alt);
  }

  if (activeTool === 'crop') {
    return 'Drag a box or pull its handles; drag outside to straighten. Double-click applies, Esc starts over.';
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

  // The shape or words in hand keep their frame (madeFrame.ts), so the hint says what its handles do.
  const framed = context.activeLayer !== null && !context.activeLayer.locked;
  if (activeTool === 'text') {
    if (framed && context.activeLayer?.text) return 'Drag a corner to scale, an edge to move, just outside a corner to turn; click inside to edit. Arrows nudge it, Delete removes it.';
    return 'Click to add text, or drag a box for it. Click existing text to edit it.';
  }

  if (activeTool === 'shape') {
    if (framed && context.activeLayer?.vector) return 'Drag a handle to resize, just outside a corner to turn, the middle to move; drag elsewhere for a new shape. Arrows nudge it, Delete removes it.';
    return 'Drag to draw; Shift keeps sides equal, ' + alt + ' draws from the center, Space moves it, Esc cancels.';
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
    return 'Click to pick a color; ' + alt + '-click sets the other color.';
  }

  if (activeTool === 'measure') {
    return 'Drag along something to measure it; ' + alt + ' lets the ends go off its edge.';
  }

  if (activeTool === 'zoom') {
    return 'Click to zoom in, ' + alt + '-click out, drag to frame; double-click the Zoom tool for 100%.';
  }

  if (activeTool === 'hand') {
    return 'Drag to move around, or hold Space with most other tools; double-click the Hand tool to fit.';
  }

  // A new tool stops the type check here until it has a hint.
  return activeTool satisfies never;
}

export function toolTooltipMeta(tool: ToolId, context: StatusHintContext): ToolTooltipMeta {
  const label = TOOL_LABELS[tool];
  const shortcut = TOOL_SHORTCUTS[tool];

  return {
    ariaLabel: shortcutAccessibleLabel(label, shortcut),
    hint: statusHintText(tool, context),
    label,
    shortcut,
  };
}

export function statusHintMeta(tool: ToolId, context: StatusHintContext): StatusHintMeta {
  const hint = statusHintText(tool, context);

  return {
    ariaLabel: 'Tool hint: ' + hint,
    label: hint,
    tooltip: hint,
  };
}

/** How to start with Direct Selection while no shape or path layer is active. */
export const DIRECT_SELECT_LAYER_REQUIRED_HINT = 'Click a shape or path to edit its anchors.';
/**
 * The two routes to a clone or healing source, sized for the status line and
 * spelled for the platform. `CLONE_SOURCE_ROUTES_BRIEF` says the same thing for
 * surfaces that have not learned the platform word yet.
 */

export function cloneSourceRoutesHint(platform: string): string {
  return altKeyName(platform) + '-click or Set source';
}
/** Spot Healing finds its own texture; Sampled needs a source first, then keeps it. */

export function healStatusHint(platform = currentPlatformLabel(), sampled = false, sourceSet = false): string {
  if (!sampled) return `Click a speck, or drag along a line to find and heal it; ${altKeyName(platform)}-click picks a source.`;
  return sourceSet
    ? `Drag to heal, Shift-click for a line; ${altKeyName(platform)}-click picks a new source.`
    : `${cloneSourceRoutesHint(platform)} picks clean texture to copy, then drag over the mark.`;
}

export const TRANSFORM_ROTATING_HINT = 'Drag around the layer to turn it; Shift snaps to 15°; release applies, Esc cancels.';
/** Transform's idle hints. Esc and Enter belong to Distort only. */

export function transformStatusHint(mode: TransformMode | undefined, platform = currentPlatformLabel()): string {
  if (mode === 'perspective') return 'Drag a corner to pull both corners of its side, for leaning walls; release applies, Undo reverts.';
  if (mode === 'distort') {
    return 'Drag a corner to distort (Shift+' + altKeyName(platform) + ': both corners of a side, for leaning walls); release applies, Undo reverts.';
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
  toolsInFamily('quick-mask-paused')
);
