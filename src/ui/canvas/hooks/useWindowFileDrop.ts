import { useEffect, useState } from 'react';
import { isDraggingFileOut } from '@/lib/export/dragOut';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

/** What a drag shows before the drop: how many items, the type when there is only one, and whether Option asks for a tab of its own. */
export interface WindowFileDrag { readonly count: number; readonly type: string; readonly altKey: boolean }

/** A browser that hides the items during the drag still counts as one of unknown type. */
function describeDrag(event: DragEvent): WindowFileDrag {
  const items = Array.from(event.dataTransfer?.items ?? []).filter((item) => item.kind === 'file');
  return { count: Math.max(1, items.length), type: items.length === 1 ? items[0]!.type.toLowerCase() : '', altKey: event.altKey };
}

/** Window fallback lets panels keep their own drop actions without opening a file twice. */
export function useWindowFileDrop(onDrop: (event: DragEvent) => void): WindowFileDrag | null {
  const [active, setActive] = useState<WindowFileDrag | null>(null);
  useEffect(() => {
    let depth = 0;
    const reset = () => { depth = 0; setActive(null); };
    // dragover fires many times a second: an unchanged drag must keep the same object, or the whole canvas re-renders.
    const show = (event: DragEvent) => {
      const next = event.defaultPrevented ? null : describeDrag(event);
      setActive((shown) => (shown && next && shown.count === next.count && shown.type === next.type && shown.altKey === next.altKey ? shown : next));
    };
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const enter = (event: DragEvent) => {
      if (!hasFiles(event) || isDraggingFileOut()) return;
      depth += 1;
      show(event);
    };
    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      const ownDrag = isDraggingFileOut();
      // Before preventDefault: a drag that a panel already prevented shows no hint here.
      if (!ownDrag) show(event);
      // Prevented and refused: left alone, a dropped file would replace the page.
      event.preventDefault();
      if (ownDrag && event.dataTransfer) event.dataTransfer.dropEffect = 'none';
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setActive(null);
    };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
      if (!isDraggingFileOut()) onDrop(event);
    };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') reset(); };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    // Capture retires the hint even when a project card consumes the drop.
    window.addEventListener('drop', reset, true);
    window.addEventListener('drop', drop);
    window.addEventListener('dragend', reset);
    window.addEventListener('blur', reset);
    const removeKey = addCanvasKeyListener(window, 'keydown', key, { runsBehindHub: 'Escape hides the file-drop hint' });
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', reset, true);
      window.removeEventListener('drop', drop);
      window.removeEventListener('dragend', reset);
      window.removeEventListener('blur', reset);
      removeKey();
    };
  }, [onDrop]);
  return active;
}
