import type { ToolId, ToolOptionsState } from '@/model/EditorValueTypes';

/** Every tool that offers the Steady switch in its options bar. */
export type SteadyToolId = 'lasso' | 'brush' | 'eraser' | 'dodgeBurn' | 'sponge';

export type SteadyOptionKey = 'lassoSteady' | 'brushSteady' | 'eraserSteady' | 'dodgeBurnSteady' | 'spongeSteady';

const OPTION_KEYS: Readonly<Record<SteadyToolId, SteadyOptionKey>> = {
  lasso: 'lassoSteady',
  brush: 'brushSteady',
  eraser: 'eraserSteady',
  dodgeBurn: 'dodgeBurnSteady',
  sponge: 'spongeSteady',
};

/**
 * Default Steady state per tool. Freehand Lasso starts on because mouse hand-shake along a real edge is almost
 * never wanted, areas without a clear edge stay as drawn, and one Undo restores the drawn outline.
 */
export const DEFAULT_STEADY_OPTIONS: Readonly<Record<SteadyOptionKey, boolean>> = {
  lassoSteady: true,
  brushSteady: false,
  eraserSteady: false,
  dodgeBurnSteady: false,
  spongeSteady: false,
};

export function steadyOptionKey(tool: ToolId, options?: Pick<ToolOptionsState, 'lassoMode'>): SteadyOptionKey | null {
  if (tool === 'lasso') return options && options.lassoMode !== 'freehand' ? null : 'lassoSteady';
  return tool in OPTION_KEYS ? OPTION_KEYS[tool as SteadyToolId] : null;
}

export function isSteadyEnabled(tool: ToolId, options: ToolOptionsState): boolean {
  const key = steadyOptionKey(tool, options);
  if (!key) return false;
  return options[key] ?? DEFAULT_STEADY_OPTIONS[key];
}

/** True when a stroke with this tool keeps inside the edge of the thing it began on. */
export function steadyEdgeKeepActive(
  tool: ToolId,
  options: ToolOptionsState,
  editingMask: boolean,
  quickMaskActive: boolean,
): boolean {
  if (!isSteadyEnabled(tool, options)) return false;
  if (tool === 'dodgeBurn' || tool === 'sponge') return true;
  if (tool === 'brush') return editingMask || quickMaskActive || options.paintBlendMode === 'color';
  if (tool === 'eraser') return editingMask || quickMaskActive;
  return false;
}

/** True when holding the pointer still at the end of a stroke smooths it into a line, arc or circle. */
export function steadyHoldShapeActive(tool: ToolId, options: ToolOptionsState): boolean {
  if (!isSteadyEnabled(tool, options)) return false;
  return tool === 'brush' || tool === 'eraser';
}

/** One switch, one word ("Steady") across every tool that has it, with the tool's own short tooltip. */
export function steadySwitchMeta(
  tool: ToolId,
  options: ToolOptionsState,
  editingMask: boolean,
  quickMaskActive: boolean,
): { readonly label: 'Steady'; readonly ariaLabel: string; readonly tooltip: string } {
  const keepsEdge = tool === 'dodgeBurn' || tool === 'sponge'
    || ((tool === 'brush' || tool === 'eraser') && (editingMask || quickMaskActive))
    || (tool === 'brush' && options.paintBlendMode === 'color');
  const holdsCurve = tool === 'brush' || tool === 'eraser';
  const tooltip = tool === 'lasso'
    ? 'Snap the finished outline onto clear edges nearby'
    : keepsEdge && holdsCurve
      ? 'Keep the stroke inside the edge you began on, or hold still for a smooth line, arc or circle'
      : keepsEdge
        ? 'Keep the stroke from spilling over the edge you began on'
        : 'Hold still at the end of a stroke to turn it into a smooth line, arc or circle';
  return { label: 'Steady', ariaLabel: 'Steady', tooltip };
}
