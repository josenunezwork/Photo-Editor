import { useEffect } from 'react';

import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useEditorStore, type ToolId } from '@/state/editorStore';

export const SHORTCUTS = {
  newDocument: 'Cmd+N',
  open: 'Cmd+O',
  save: 'Cmd+S',
  export: 'Shift+Cmd+E',
  undo: 'Cmd+Z',
  redo: 'Shift+Cmd+Z',
  redoAlt: 'Ctrl+Y',
  selectAll: 'Cmd+A',
  selectNone: 'Cmd+D',
  selectInvert: 'Shift+Cmd+I',
  newLayer: 'Shift+Cmd+N',
  duplicateLayer: 'Cmd+J',
  groupLayer: 'Cmd+G',
  mergeDown: 'Cmd+E',
  fit: 'Cmd+0',
  actualSize: 'Cmd+1',
  zoomIn: 'Cmd++',
  zoomOut: 'Cmd+-',
  brushSizeDown: '[',
  brushSizeUp: ']',
  brushHardnessDown: 'Shift+[',
  brushHardnessUp: 'Shift+]',
  swapColors: 'X',
  defaultColors: 'D',
} as const;

export const TOOL_SHORTCUTS: Record<ToolId, string> = {
  move: 'V',
  transform: 'Cmd+T',
  marquee: 'M',
  lasso: 'L',
  wand: 'W',
  crop: 'C',
  brush: 'B',
  pencil: 'N',
  eraser: 'E',
  bucket: 'Shift+G',
  gradient: 'G',
  clone: 'S',
  text: 'T',
  picker: 'I',
  zoom: 'Z',
  hand: 'H',
};

interface KeymapDialogs {
  openNewDocument: () => void;
  openExport: () => void;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

export function useGlobalKeymap(actions: CanvasActions | null, dialogs: KeymapDialogs): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target) || event.repeat && event.code === 'Space') {
        return;
      }

      const key = event.key.toLowerCase();
      const command = event.metaKey || event.ctrlKey;
      const store = useEditorStore.getState();
      const hasDocument = store.document !== null;

      if (command) {
        if (key === 'z') {
          if (event.shiftKey) {
            store.redo();
          } else {
            store.undo();
          }

          event.preventDefault();
          return;
        }

        if (key === 'y' && !event.metaKey) {
          store.redo();
          event.preventDefault();
          return;
        }

        if (key === 'n') {
          if (event.shiftKey) {
            store.addLayer();
          } else {
            dialogs.openNewDocument();
          }

          event.preventDefault();
          return;
        }

        if (key === 'o') {
          void actions?.openFilePicker();
          event.preventDefault();
          return;
        }

        if (key === 's') {
          void actions?.saveProject();
          event.preventDefault();
          return;
        }

        if (key === 'e') {
          if (event.shiftKey) {
            if (hasDocument) {
              dialogs.openExport();
            }
          } else {
            actions?.mergeDown();
          }

          event.preventDefault();
          return;
        }

        if (key === 'j') {
          store.duplicateActiveLayer();
          event.preventDefault();
          return;
        }

        if (key === 'g') {
          store.groupActiveLayer();
          event.preventDefault();
          return;
        }

        if (key === 'a') {
          store.selectAll();
          event.preventDefault();
          return;
        }

        if (key === 'd') {
          store.selectNone();
          event.preventDefault();
          return;
        }

        if (key === 'i' && event.shiftKey) {
          store.invertSelection();
          event.preventDefault();
          return;
        }

        if (key === 't') {
          store.setActiveTool('transform');
          event.preventDefault();
          return;
        }

        if (event.key === '0') {
          actions?.fitToWindow();
          event.preventDefault();
          return;
        }

        if (event.key === '1') {
          actions?.actualSize();
          event.preventDefault();
          return;
        }

        if (event.key === '+' || event.key === '=') {
          store.zoomTo(store.viewport.zoom * 1.2);
          event.preventDefault();
          return;
        }

        if (event.key === '-') {
          store.zoomTo(store.viewport.zoom / 1.2);
          event.preventDefault();
          return;
        }

        return;
      }

      if (event.altKey) {
        return;
      }

      if (event.key === '[' || event.key === ']') {
        const direction = event.key === ']' ? 1 : -1;
        const options = store.toolOptions;

        if (event.shiftKey) {
          store.updateToolOptions({ brushHardness: clampPercent(options.brushHardness + direction * 5) });
        } else {
          store.updateToolOptions({ brushSize: clampBrushSize(options.brushSize + direction * brushSizeStep(options.brushSize)) });
        }

        event.preventDefault();
        return;
      }

      if (key === 'x') {
        store.setForegroundColor(store.backgroundColor);
        store.setBackgroundColor(store.foregroundColor);
        event.preventDefault();
        return;
      }

      if (key === 'd') {
        store.setForegroundColor('#f2f2f4');
        store.setBackgroundColor('#17171a');
        event.preventDefault();
        return;
      }

      const tool = toolForKey(key, event.shiftKey, store.activeTool);

      if (tool) {
        store.setActiveTool(tool);
        event.preventDefault();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [actions, dialogs]);
}

function toolForKey(key: string, shiftKey: boolean, activeTool: ToolId): ToolId | null {
  if (key === 'v') return 'move';
  if (key === 'm') return activeTool === 'marquee' ? cycleMarqueeShape() : 'marquee';
  if (key === 'l') return 'lasso';
  if (key === 'w') return 'wand';
  if (key === 'c') return 'crop';
  if (key === 'b') return 'brush';
  if (key === 'n') return 'pencil';
  if (key === 'e') return 'eraser';
  if (key === 'g') return shiftKey ? 'bucket' : 'gradient';
  if (key === 'i') return 'picker';
  if (key === 'z') return 'zoom';
  if (key === 'h') return 'hand';
  if (key === 't') return 'text';
  return null;
}

function cycleMarqueeShape(): ToolId {
  const { toolOptions, updateToolOptions } = useEditorStore.getState();
  updateToolOptions({ marqueeShape: toolOptions.marqueeShape === 'rectangle' ? 'ellipse' : 'rectangle' });
  return 'marquee';
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

function clampBrushSize(value: number): number {
  return Math.min(512, Math.max(1, Math.round(value)));
}

function brushSizeStep(size: number): number {
  if (size >= 96) return 10;
  if (size >= 32) return 5;
  return 1;
}
