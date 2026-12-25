import type { CanvasSeatRect } from '@/lib/shell/canvasFitInsets';
import { useEditorStore } from '@/state/editorStore';

/** The selected area as it lies on the screen, in page pixels: what the person works on, so hints and cards keep off it. */
export function selectedAreaOnScreen(): CanvasSeatRect | null {
  const { document: photo, viewport: { panX, panY, zoom } } = useEditorStore.getState();
  const area = photo?.selection?.bounds;
  const room = area ? document.getElementById('canvas-workspace')?.getBoundingClientRect() : undefined;
  if (!area || !room) return null;
  const left = room.left + panX + area.x * zoom, top = room.top + panY + area.y * zoom;
  return { left, top, right: left + area.w * zoom, bottom: top + area.h * zoom };
}
