import type { ToolId } from '@/model/toolRegistry';
import { TOOL_CANVAS } from '@/ui/canvas/toolCanvas';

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
  const { altPicksColor, cursor } = TOOL_CANVAS[activeTool];
  if (altKey && !quickMaskActive && altPicksColor) return 'cursor-picker-tool';
  if (altKey && activeTool === 'move') return 'cursor-copy';
  if (altKey && activeTool === 'zoom') return 'cursor-zoom-tool-out';
  // Only a cursor that says nothing about the tool gives way to the precise one.
  return tinyBrush && (cursor === 'cursor-crosshair' || cursor === 'cursor-default') ? 'cursor-brush-precise' : cursor;
}
