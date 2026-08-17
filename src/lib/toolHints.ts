import type { ToolId } from '@/model/EditorValueTypes';
import { SHORTCUTS, TOOL_LABELS, TOOL_SHORTCUTS, shortcutAccessibleLabel } from '@/lib/keymap';

type ToolHintLayerType = 'adjustment' | 'group' | 'raster';

export interface ToolHintLayer {
  locked: boolean;
  type: ToolHintLayerType;
}

export interface ToolHintContext {
  activeLayer: ToolHintLayer | null;
  editingMask: boolean;
  hasDocument: boolean;
  hasSelection: boolean;
}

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

const PAINT_TOOLS = new Set<ToolId>(['brush', 'pencil', 'eraser']);
const EFFECT_BRUSH_TOOLS = new Set<ToolId>(['dodgeBurn', 'sponge', 'blurSharpen', 'smudge']);
const SELECTION_TOOLS = new Set<ToolId>(['marquee', 'lasso', 'wand']);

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

  if (PAINT_TOOLS.has(activeTool)) {
    if (!canEditRasterLayer(context)) {
      return 'Select an unlocked raster layer to paint.';
    }

    return 'Drag to paint ' + targetName(context) + '; ' + SHORTCUTS.brushSizeDown + '/' + SHORTCUTS.brushSizeUp + ' changes brush size.';
  }

  if (EFFECT_BRUSH_TOOLS.has(activeTool)) {
    if (!canEditRasterLayer(context) || context.editingMask) {
      return 'Select unlocked raster-layer pixels to use this brush.';
    }
    return 'Drag over layer pixels to apply the effect; ' + SHORTCUTS.brushSizeDown + '/' + SHORTCUTS.brushSizeUp + ' changes brush size.';
  }

  if (activeTool === 'clone') {
    if (!canEditRasterLayer(context)) {
      return 'Select an unlocked raster layer to clone.';
    }

    return 'Alt-click to set the clone source, then drag to paint ' + targetName(context) + '.';
  }

  if (activeTool === 'heal') {
    if (!canEditRasterLayer(context)) {
      return 'Select an unlocked raster layer to heal.';
    }

    return 'Click or drag to auto-find a heal source; Alt-click sets one manually, then blend texture into ' + targetName(context) + '.';
  }

  if (activeTool === 'patch') {
    if (!canEditRasterLayer(context)) {
      return 'Select an unlocked raster layer to patch.';
    }
    return context.hasSelection
      ? 'Drag from the selected target to a source area; release to blend the patch.'
      : 'Make a target selection, then drag it to a source area.';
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

    return 'Drag handles to scale, drag outside to rotate, Enter applies, Esc cancels.';
  }

  if (activeTool === 'magneticLasso') {
    return 'Click to drop anchors that snap to edges; Backspace removes the last, Enter closes.' + selectionClearHint(context);
  }

  if (SELECTION_TOOLS.has(activeTool)) {
    return 'Drag to define the selection; use the options bar for New/Add/Subtract/Intersect.' + selectionClearHint(context);
  }

  if (activeTool === 'crop') {
    return 'Draw a crop box, refine handles or fields, Enter applies, Esc cancels.';
  }

  if (activeTool === 'bucket') {
    return 'Click to fill a similar region; threshold and sampling live in the options bar.';
  }

  if (activeTool === 'gradient') {
    return 'Drag from start to end to place the gradient recipe.';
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
    return 'Drag anchors or handles on the active shape or path layer; Alt-drag breaks a tangent, Arrows nudge (Shift = 10 px).';
  }

  if (activeTool === 'picker') {
    return 'Click to sample the active color target; Alt-click samples the opposite target.';
  }

  if (activeTool === 'zoom') {
    return 'Click to zoom in, Alt-click to zoom out, or use the viewport controls.';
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
