import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import type { ToolId, ToolOptionsState } from '@/model/EditorValueTypes';

export type SteadyToolId = 'lasso' | 'brush' | 'eraser' | 'dodgeBurn' | 'sponge' | 'blurSharpen';
export type SteadyOptionKey = 'lassoSteady' | 'brushSteady' | 'eraserSteady' | 'dodgeBurnSteady' | 'spongeSteady' | 'blurSharpenSteady';

const OPTION_KEYS: Readonly<Record<SteadyToolId, SteadyOptionKey>> = {
  lasso: 'lassoSteady', brush: 'brushSteady', eraser: 'eraserSteady', dodgeBurn: 'dodgeBurnSteady', sponge: 'spongeSteady', blurSharpen: 'blurSharpenSteady',
};
/** Every one starts off: a careful outline must stay as it was drawn, and snapping can roughen it. */
export const DEFAULT_STEADY_OPTIONS: Readonly<Record<SteadyOptionKey, boolean>> = {
  lassoSteady: false, brushSteady: false, eraserSteady: false, dodgeBurnSteady: false, spongeSteady: false, blurSharpenSteady: false,
};

export function steadyOptionKey(tool: ToolId, options?: Pick<ToolOptionsState, 'lassoMode'>): SteadyOptionKey | null {
  if (tool === 'lasso') return options && options.lassoMode !== 'freehand' ? null : 'lassoSteady';
  return tool in OPTION_KEYS ? OPTION_KEYS[tool as SteadyToolId] : null;
}
export function isSteadyEnabled(tool: ToolId, options: ToolOptionsState): boolean {
  const key = steadyOptionKey(tool, options);
  return key ? (options[key] ?? DEFAULT_STEADY_OPTIONS[key]) : false;
}
export function steadyEdgeKeepActive(tool: ToolId, options: ToolOptionsState, editingMask: boolean, quickMaskActive: boolean): boolean {
  if (!isSteadyEnabled(tool, options)) return false;
  if (tool === 'dodgeBurn' || tool === 'sponge' || tool === 'blurSharpen') return true;
  return tool === 'brush' ? editingMask || quickMaskActive || options.paintBlendMode === 'color' : tool === 'eraser' && (editingMask || quickMaskActive);
}
export function steadyHoldShapeActive(tool: ToolId, options: ToolOptionsState): boolean {
  return isSteadyEnabled(tool, options) && (tool === 'brush' || tool === 'eraser');
}
export function steadySwitchMeta(tool: ToolId, options: ToolOptionsState, editingMask: boolean, quickMaskActive: boolean) {
  const keepsEdge = tool === 'dodgeBurn' || tool === 'sponge' || tool === 'blurSharpen' || ((tool === 'brush' || tool === 'eraser') && (editingMask || quickMaskActive)) || (tool === 'brush' && options.paintBlendMode === 'color');
  const holdsCurve = tool === 'brush' || tool === 'eraser';
  const tooltip = tool === 'lasso'
    ? 'Snap the finished outline onto clear edges nearby'
    : keepsEdge && holdsCurve ? 'Keep the stroke inside the edge you began on, or hold still for a smooth line, arc or circle'
      : keepsEdge ? 'Keep the stroke from spilling over the edge you began on'
        : 'Hold still at the end of a stroke to turn it into a smooth line, arc or circle';
  return { label: 'Steady' as const, ariaLabel: 'Steady', tooltip };
}
export function steadySwitchProps(tool: ToolId, options: ToolOptionsState, editingMask: boolean, quickMaskActive: boolean, update: (o: Partial<ToolOptionsState>) => void) {
  const key = steadyOptionKey(tool, options);
  if (!key) return null;
  const pressed = isSteadyEnabled(tool, options);
  return { meta: steadySwitchMeta(tool, options, editingMask, quickMaskActive), pressed, onToggle: () => update({ [key]: !pressed }) };
}
export function steadyPaletteCommands(p: { readonly activeTool: ToolId; readonly toolOptions: ToolOptionsState; readonly setActiveTool: (t: ToolId) => void; readonly updateToolOptions: (o: Partial<ToolOptionsState>) => void }): PaletteCommand[] {
  const activeKey = steadyOptionKey(p.activeTool, p.toolOptions);
  return [
    { id: 'human:tool-options:steady-lasso', title: 'Steady: Snap Lasso to Edges', group: 'Tool Options', keywords: 'steady hand lasso snap outline edge freehand select', humanOnly: true, enabled: true, run: () => { p.setActiveTool('lasso'); p.updateToolOptions({ lassoMode: 'freehand', lassoSteady: true }); } },
    { id: 'human:tool-options:steady-smooth', title: 'Steady: Smooth Brush Curves', group: 'Tool Options', keywords: 'steady hand brush eraser smooth curve line arc circle hold still', humanOnly: true, enabled: true, run: () => { const t = p.activeTool === 'eraser' ? 'eraser' : 'brush'; p.setActiveTool(t); p.updateToolOptions(t === 'eraser' ? { eraserSteady: true } : { brushSteady: true }); } },
    { id: 'human:tool-options:steady-edge-keep', title: 'Steady: Keep Strokes Inside Edges', group: 'Tool Options', keywords: 'steady hand keep to the edge stay inside spill dodge burn sponge blur sharpen tint mask', humanOnly: true, enabled: true, run: () => { if (activeKey && p.activeTool !== 'lasso') p.updateToolOptions({ [activeKey]: true }); else { p.setActiveTool('dodgeBurn'); p.updateToolOptions({ dodgeBurnSteady: true }); } } },
  ];
}
