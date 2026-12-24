import type { ToolId } from '@/model/toolRegistry';

/** Tools whose canvas cursor is a plain crosshair; the brush-cursor tools draw their size ring over it. */
const CROSSHAIR_TOOLS: ReadonlySet<ToolId> = new Set([
  'brush', 'pencil', 'eraser', 'clone', 'heal', 'dodgeBurn', 'sponge', 'blurSharpen', 'smudge', 'liquify', 'quickSelect',
  'crop', 'gradient', 'bucket', 'pen', 'shape',
]);

/** Paint and fill tools where holding Alt temporarily switches to the Eyedropper. */
export const ALT_EYEDROPPER_TOOLS: ReadonlySet<ToolId> = new Set(['brush', 'pencil', 'bucket', 'gradient']);

export interface ToolCursorInput {
  readonly activeTool: ToolId;
  readonly altKey: boolean;
  /** The press would be refused (see `toolPressBlock`). */
  readonly pressBlocked: boolean;
  /** Alt held or "Set source" armed. */
  readonly settingSource: boolean;
  /** Quick Mask routes paint strokes to the selection mask rather than sampling colour. */
  readonly quickMaskActive?: boolean;
  /** The brush ring is too small on screen to show around the system crosshair. */
  readonly tinyBrush?: boolean;
}

/**
 * The canvas cursor for the active tool when no gesture, handle, selection or
 * pan cursor applies (those win in `useCanvasInteraction`). A refused press
 * shows not-allowed rather than a tool cursor that promises a stroke, and a
 * Clone/Heal press that would set the source shows the source target.
 */
export function toolCursorClass({ activeTool, altKey, pressBlocked, settingSource, quickMaskActive = false, tinyBrush = false }: ToolCursorInput): string {
  if (pressBlocked) return 'cursor-not-allowed';
  if (settingSource && (activeTool === 'clone' || activeTool === 'heal')) return 'cursor-clone-source';
  if (altKey && !quickMaskActive && ALT_EYEDROPPER_TOOLS.has(activeTool)) return 'cursor-picker-tool';
  if (activeTool === 'move' || activeTool === 'transform') return 'cursor-move';
  if (activeTool === 'zoom') return altKey ? 'cursor-zoom-tool-out' : 'cursor-zoom-tool';
  if (activeTool === 'picker') return 'cursor-picker-tool';
  if (activeTool === 'text') return 'cursor-text';
  if (tinyBrush) return 'cursor-brush-precise';
  return CROSSHAIR_TOOLS.has(activeTool) ? 'cursor-crosshair' : 'cursor-default';
}
