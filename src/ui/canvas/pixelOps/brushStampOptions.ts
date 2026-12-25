import { useEditorStore } from '@/state/editorStore';
import type { BrushOptions } from '@/tools/paint/brush';
import { getStarterBrushTips } from '@/tools/paint/brushTip';

type EditorState = ReturnType<typeof useEditorStore.getState>;

/** The active tool's tip, angle and pressure. `CanvasView` reads it while rendering, for the brush ring, so it loads at start-up. */
export function brushStampOptions(tool: EditorState['activeTool'], options: EditorState['toolOptions']): Pick<BrushOptions, 'tip' | 'tipAngle' | 'tipFollowDirection' | 'pressureMode'> {
  if (tool !== 'brush' && tool !== 'eraser') {
    return { tip: null, tipAngle: 0, tipFollowDirection: false, ...(tool === 'pencil' ? { pressureMode: options.brushPressure } : {}) };
  }
  const id = tool === 'eraser' ? options.eraserTipId : options.brushTipId;
  const decoded = id ? useEditorStore.getState().decodedBrushTips[id] : undefined;
  const tip = id ? getStarterBrushTips().find((entry) => entry.id === id) ?? decoded ?? null : null;
  return {
    tip,
    pressureMode: options.brushPressure,
    tipAngle: tool === 'eraser' ? options.eraserTipAngle : options.brushTipAngle,
    tipFollowDirection: tool === 'eraser' ? options.eraserTipFollowDirection : options.brushTipFollowDirection,
  };
}
