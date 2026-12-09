import type { ToolId } from '@/model/toolRegistry';

/** Tools whose canvas cursor is a plain crosshair; the brush-cursor tools draw their size ring over it. */
const CROSSHAIR_TOOLS: ReadonlySet<ToolId> = new Set([
  'brush', 'pencil', 'eraser', 'clone', 'heal', 'dodgeBurn', 'sponge', 'blurSharpen', 'smudge', 'liquify',
  'crop', 'gradient', 'bucket', 'pen', 'shape',
]);

export interface ToolCursorInput {
  readonly activeTool: ToolId;
  readonly altKey: boolean;
  /** The press would be refused (see `toolPressBlock`). */
  readonly pressBlocked: boolean;
  /** Alt held or "Set source" armed. */
  readonly settingSource: boolean;
}

/**
 * The canvas cursor for the active tool when no gesture, handle, selection or
 * pan cursor applies (those win in `useCanvasInteraction`). A refused press
 * shows not-allowed rather than a tool cursor that promises a stroke, and a
 * Clone/Heal press that would set the source shows the source target.
 */
export function toolCursorClass({ activeTool, altKey, pressBlocked, settingSource }: ToolCursorInput): string {
  if (pressBlocked) return 'cursor-not-allowed';
  if (settingSource && (activeTool === 'clone' || activeTool === 'heal')) return 'cursor-clone-source';
  if (activeTool === 'move' || activeTool === 'transform') return 'cursor-move';
  if (activeTool === 'zoom') return altKey ? 'cursor-zoom-tool-out' : 'cursor-zoom-tool';
  if (activeTool === 'picker') return 'cursor-picker-tool';
  if (activeTool === 'text') return 'cursor-text';
  return CROSSHAIR_TOOLS.has(activeTool) ? 'cursor-crosshair' : 'cursor-default';
}
