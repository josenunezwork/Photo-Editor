import { useEffect } from 'react';

import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useEditorStore, type ToolId } from '@/state/editorStore';
import { nextZoomPercent } from '@/lib/viewportZoom';
import { effectComparisonOwnsEscape } from '@/lib/effectComparison';
import { effectSoloOwnsEscape } from '@/lib/effectSoloPreview';

export const SHORTCUTS = {
  commandPalette: 'Cmd+K',
  keyboardShortcuts: '?',
  newDocument: 'Cmd+N',
  open: 'Cmd+O',
  save: 'Cmd+S',
  export: 'Shift+Cmd+E',
  copyEditorHandoffPack: 'Shift+Cmd+H',
  cut: 'Cmd+X',
  copy: 'Cmd+C',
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
  showRulers: 'Cmd+R',
  showGuides: 'Cmd+;',
  showPixelGrid: "Cmd+'",
  compareEffects: 'Y',
  peekBeforeEffects: '\\',
  brushSizeDown: '[',
  brushSizeUp: ']',
  brushHardnessDown: 'Shift+[',
  brushHardnessUp: 'Shift+]',
  swapColors: 'X',
  defaultColors: 'D',
  zenMode: 'F',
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
  liquify: 'Shift+L',
  text: 'T',
  picker: 'I',
  zoom: 'Z',
  hand: 'H',
};

/** Canonical, user-facing tool names shared by the toolbar and command palette. */
export const TOOL_LABELS: Record<ToolId, string> = {
  move: 'Move',
  transform: 'Free Transform',
  marquee: 'Marquee',
  lasso: 'Lasso',
  wand: 'Magic Wand',
  crop: 'Crop',
  brush: 'Brush',
  pencil: 'Pencil',
  eraser: 'Eraser',
  bucket: 'Bucket Fill',
  gradient: 'Gradient',
  clone: 'Clone',
  liquify: 'Liquify',
  text: 'Text',
  picker: 'Color Picker',
  zoom: 'Zoom',
  hand: 'Hand',
};

export interface ShortcutHelpRow {
  action: string;
  shortcut: string;
}

export interface ShortcutHelpSection {
  title: string;
  rows: ShortcutHelpRow[];
}

export interface ShortcutSearchEmptyState {
  actionLabel: string;
  body: string;
  title: string;
}

const ARIA_KEY_MODIFIERS: Record<string, string> = {
  Cmd: 'Meta',
  Ctrl: 'Control',
  Option: 'Alt',
};

export const KEYBOARD_SHORTCUT_SECTIONS: ShortcutHelpSection[] = [
  {
    title: 'General',
    rows: [
      { action: 'Command palette', shortcut: SHORTCUTS.commandPalette },
      { action: 'Keyboard shortcuts', shortcut: SHORTCUTS.keyboardShortcuts },
      { action: 'Constrain move to axis', shortcut: 'Shift+drag' },
    ],
  },
  {
    title: 'File',
    rows: [
      { action: 'New document', shortcut: SHORTCUTS.newDocument },
      { action: 'Open file', shortcut: SHORTCUTS.open },
      { action: 'Save project', shortcut: SHORTCUTS.save },
      { action: 'Export as', shortcut: SHORTCUTS.export },
    ],
  },
  {
    title: 'Edit',
    rows: [
      { action: 'Cut pixels', shortcut: SHORTCUTS.cut },
      { action: 'Copy composite', shortcut: SHORTCUTS.copy },
      { action: 'Copy editor handoff pack', shortcut: SHORTCUTS.copyEditorHandoffPack },
      { action: 'Paste or place image', shortcut: 'Cmd+V' },
      { action: 'Undo', shortcut: SHORTCUTS.undo },
      { action: 'Redo', shortcut: SHORTCUTS.redo },
      { action: 'Redo alternate', shortcut: SHORTCUTS.redoAlt },
    ],
  },
  {
    title: 'Select',
    rows: [
      { action: 'Select all', shortcut: SHORTCUTS.selectAll },
      { action: 'Deselect', shortcut: SHORTCUTS.selectNone },
      { action: 'Invert selection', shortcut: SHORTCUTS.selectInvert },
    ],
  },
  {
    title: 'Layer',
    rows: [
      { action: 'New layer', shortcut: SHORTCUTS.newLayer },
      { action: 'Duplicate layer', shortcut: SHORTCUTS.duplicateLayer },
      { action: 'Group layer', shortcut: SHORTCUTS.groupLayer },
      { action: 'Merge down', shortcut: SHORTCUTS.mergeDown },
      { action: 'Set layer opacity', shortcut: '1–9, 0' },
    ],
  },
  {
    title: 'View',
    rows: [
      { action: 'Fit on screen', shortcut: SHORTCUTS.fit },
      { action: 'Actual size', shortcut: SHORTCUTS.actualSize },
      { action: 'Zoom in', shortcut: SHORTCUTS.zoomIn },
      { action: 'Zoom out', shortcut: SHORTCUTS.zoomOut },
      { action: 'Show or hide rulers', shortcut: SHORTCUTS.showRulers },
      { action: 'Show or hide guides', shortcut: SHORTCUTS.showGuides },
      { action: 'Show or hide pixel grid', shortcut: SHORTCUTS.showPixelGrid },
      { action: 'Compare effects before and after', shortcut: SHORTCUTS.compareEffects },
      { action: 'Hold to peek before effects', shortcut: SHORTCUTS.peekBeforeEffects },
      { action: 'Zen mode (distraction-free)', shortcut: SHORTCUTS.zenMode },
    ],
  },
  {
    title: 'Tools',
    rows: [
      { action: 'Move', shortcut: TOOL_SHORTCUTS.move },
      { action: 'Free transform', shortcut: TOOL_SHORTCUTS.transform },
      { action: 'Marquee', shortcut: TOOL_SHORTCUTS.marquee },
      { action: 'Lasso', shortcut: TOOL_SHORTCUTS.lasso },
      { action: 'Magic wand', shortcut: TOOL_SHORTCUTS.wand },
      { action: 'Crop', shortcut: TOOL_SHORTCUTS.crop },
      { action: 'Brush', shortcut: TOOL_SHORTCUTS.brush },
      { action: 'Pencil', shortcut: TOOL_SHORTCUTS.pencil },
      { action: 'Eraser', shortcut: TOOL_SHORTCUTS.eraser },
      { action: 'Gradient', shortcut: TOOL_SHORTCUTS.gradient },
      { action: 'Bucket fill', shortcut: TOOL_SHORTCUTS.bucket },
      { action: 'Clone stamp', shortcut: TOOL_SHORTCUTS.clone },
      { action: 'Liquify', shortcut: TOOL_SHORTCUTS.liquify },
      { action: 'Text', shortcut: TOOL_SHORTCUTS.text },
      { action: 'Color picker', shortcut: TOOL_SHORTCUTS.picker },
      { action: 'Zoom', shortcut: TOOL_SHORTCUTS.zoom },
      { action: 'Hand', shortcut: TOOL_SHORTCUTS.hand },
    ],
  },
  {
    title: 'Brush and Color',
    rows: [
      { action: 'Brush size down', shortcut: SHORTCUTS.brushSizeDown },
      { action: 'Brush size up', shortcut: SHORTCUTS.brushSizeUp },
      { action: 'Brush hardness down', shortcut: SHORTCUTS.brushHardnessDown },
      { action: 'Brush hardness up', shortcut: SHORTCUTS.brushHardnessUp },
      { action: 'Swap foreground/background', shortcut: SHORTCUTS.swapColors },
      { action: 'Default colors', shortcut: SHORTCUTS.defaultColors },
    ],
  },
];

export function countShortcutRows(sections: ShortcutHelpSection[]): number {
  return sections.reduce((sum, section) => sum + section.rows.length, 0);
}

export function filterShortcutSections(sections: ShortcutHelpSection[], query: string): ShortcutHelpSection[] {
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return sections.map((section) => ({ ...section, rows: [...section.rows] }));
  }

  return sections
    .map((section) => {
      const sectionMatches = section.title.toLowerCase().includes(normalizedQuery);
      const rows = sectionMatches
        ? section.rows
        : section.rows.filter((row) => shortcutRowMatches(row, normalizedQuery));

      return { ...section, rows: [...rows] };
    })
    .filter((section) => section.rows.length > 0);
}

export function shortcutSearchEmptyState(query: string): ShortcutSearchEmptyState | null {
  const trimmed = query.trim();

  if (!trimmed) {
    return null;
  }

  return {
    actionLabel: 'Clear search',
    body: 'No shortcut actions or key chords match "' + trimmed + '". Clear search to show the full shortcut map.',
    title: 'No matching shortcuts',
  };
}

export function ariaKeyShortcut(shortcut: string): string {
  return shortcut
    .split('+')
    .map((part) => ARIA_KEY_MODIFIERS[part] ?? part)
    .join('+');
}

export function shortcutAccessibleLabel(label: string, shortcut: string): string {
  return label + ' tool, shortcut ' + shortcut;
}

function shortcutRowMatches(row: ShortcutHelpRow, normalizedQuery: string): boolean {
  return row.action.toLowerCase().includes(normalizedQuery) ||
    row.shortcut.toLowerCase().includes(normalizedQuery);
}

interface KeymapDialogs {
  toggleCommandPalette: () => void;
  toggleShortcuts: () => void;
  openNewDocument: () => void;
  openNewLayer: () => void;
  openExport: () => void;
  openMergeDown: () => void;
  copyEditorHandoffPack: () => void;
}

const LOCAL_SHORTCUT_BOUNDARY_SELECTOR = '[role="listbox"], [role="option"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';
const EDITABLE_SHORTCUT_BOUNDARY_SELECTOR = '[role="combobox"], ' + LOCAL_SHORTCUT_BOUNDARY_SELECTOR;

export function isLocalShortcutBoundary(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  const combobox = target.closest?.('[role="combobox"]');
  return Boolean(
    target.closest?.(LOCAL_SHORTCUT_BOUNDARY_SELECTOR)
    || combobox?.getAttribute('aria-expanded') === 'true',
  );
}

export function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (
      target instanceof HTMLElement
      && (
        target.isContentEditable
        || Boolean(target.closest?.(EDITABLE_SHORTCUT_BOUNDARY_SELECTOR))
      )
    )
  );
}

export function useGlobalKeymap(actions: CanvasActions | null, dialogs: KeymapDialogs): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // The command palette is reachable from anywhere, including text fields.
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        dialogs.toggleCommandPalette();
        event.preventDefault();
        return;
      }

      const store = useEditorStore.getState();
      if (
        effectSoloOwnsEscape(event.key, store.effectSoloTarget)
        && !isLocalShortcutBoundary(event.target)
      ) {
        if (actions) {
          actions.previewEffectSolo(null);
        } else {
          store.setEffectSoloTarget(null);
        }
        event.preventDefault();
        return;
      }

      if (isEditableTarget(event.target) || event.repeat && event.code === 'Space') {
        return;
      }

      // "?" (Shift+/) or F1 opens the searchable keyboard-shortcuts cheat-sheet.
      if ((event.key === '?' || event.key === 'F1') && !event.metaKey && !event.ctrlKey && !event.altKey) {
        dialogs.toggleShortcuts();
        event.preventDefault();
        return;
      }

      const key = event.key.toLowerCase();
      const command = event.metaKey || event.ctrlKey;
      const hasDocument = store.document !== null;

      // Solo is handled first above. Comparison is the next local canvas view,
      // so a later Escape leaves it before it leaves Zen.
      if (effectComparisonOwnsEscape(event.key, store.compareEffectsEnabled, store.compareEffectsPeek)) {
        store.setCompareEffectsPeek(false);
        store.setCompareEffectsEnabled(false);
        event.preventDefault();
        return;
      }

      // Escape leaves zen (distraction-free) mode; when zen is off it falls
      // through so the canvas tools keep their own Escape handling.
      if (event.key === 'Escape' && store.zenMode) {
        store.setZenMode(false);
        event.preventDefault();
        return;
      }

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
            if (hasDocument) {
              dialogs.openNewLayer();
            }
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

        if (key === 'c') {
          if (hasDocument) {
            void actions?.copyCompositeToClipboard();
          }

          event.preventDefault();
          return;
        }

        if (key === 'h' && event.shiftKey) {
          dialogs.copyEditorHandoffPack();
          event.preventDefault();
          return;
        }

        if (key === 'x') {
          if (hasDocument) {
            void actions?.cutPixelsToClipboard();
          }

          event.preventDefault();
          return;
        }

        if (key === 'e') {
          if (event.shiftKey) {
            if (hasDocument) {
              dialogs.openExport();
            }
          } else {
            if (hasDocument) {
              dialogs.openMergeDown();
            }
          }

          event.preventDefault();
          return;
        }

        if (key === 'r') {
          store.toggleRulers();
          event.preventDefault();
          return;
        }

        if (key === ';') {
          if (hasDocument) {
            store.toggleGuides();
          }

          event.preventDefault();
          return;
        }

        if (key === "'" || (event.code === 'Quote' && !event.shiftKey)) {
          if (hasDocument) {
            store.togglePixelGrid();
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
          store.zoomTo(nextZoomPercent(store.viewport.zoom, 'in') / 100);
          event.preventDefault();
          return;
        }

        if (event.key === '-') {
          store.zoomTo(nextZoomPercent(store.viewport.zoom, 'out') / 100);
          event.preventDefault();
          return;
        }

        return;
      }

      if (event.altKey) {
        return;
      }

      if (key === 'y' && !event.shiftKey) {
        if (event.repeat) {
          return;
        }

        const wasEnabled = store.compareEffectsEnabled;
        store.toggleCompareEffects();

        if (useEditorStore.getState().compareEffectsEnabled !== wasEnabled) {
          event.preventDefault();
        }

        return;
      }

      if (event.code === 'Backslash' && !event.shiftKey) {
        if (event.repeat) {
          return;
        }

        store.setCompareEffectsPeek(true);

        if (useEditorStore.getState().compareEffectsPeek) {
          event.preventDefault();
        }

        return;
      }

      // Bare digit keys set the active layer's opacity (1–9 → 10–90%, 0 → 100%),
      // matching the Photoshop/GIMP shortcut.
      if (/^[0-9]$/.test(event.key)) {
        const activeLayer = store.document?.layers.find((layer) => layer.id === store.document?.activeLayerId);

        if (activeLayer) {
          store.setLayerOpacity(activeLayer.id, event.key === '0' ? 1 : Number(event.key) / 10);
          event.preventDefault();
        }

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
        store.swapColors();
        event.preventDefault();
        return;
      }

      if (key === 'd') {
        store.resetColors();
        event.preventDefault();
        return;
      }

      // F toggles zen (distraction-free) mode — a full-bleed canvas with chrome hidden.
      if (key === 'f') {
        store.toggleZenMode();
        event.preventDefault();
        return;
      }

      const tool = toolForKey(key, event.shiftKey, store.activeTool);

      if (tool) {
        store.setActiveTool(tool);
        event.preventDefault();
      }
    };

    const clearBeforeEffectsPeek = () => {
      const store = useEditorStore.getState();

      if (store.compareEffectsPeek) {
        store.setCompareEffectsPeek(false);
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Backslash') {
        clearBeforeEffectsPeek();
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        clearBeforeEffectsPeek();
      }
    };

    window.addEventListener('blur', clearBeforeEffectsPeek);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('blur', clearBeforeEffectsPeek);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      clearBeforeEffectsPeek();
    };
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
