import { useEffect } from 'react';

import { useEditorStore } from '@/state/editorStore';
import type { ToolId } from '@/model/EditorValueTypes';
import { nextZoomPercent } from '@/lib/viewportZoom';
import { effectComparisonOwnsEscape } from '@/lib/effectComparison';
import { effectSoloOwnsEscape, type EffectSoloTarget } from '@/lib/effectSoloPreview';
import { openProjectHub } from '@/lib/projectHub';
import { CULL_SHORTCUT_HINTS } from '@/lib/cullKeys';

export type ShortcutPlatform = 'mac' | 'other';

/**
 * The small canvas capability set the global keymap needs. Keeping this
 * structural interface in lib prevents a lib → ui dependency while allowing
 * CanvasActions to remain the richer UI-owned action surface.
 */
export interface GlobalKeymapActions {
  previewEffectSolo: (target: EffectSoloTarget | null) => boolean;
  openFilePicker: () => Promise<void>;
  saveProject: () => Promise<void>;
  copyCompositeToClipboard: () => Promise<void>;
  cutPixelsToClipboard: () => Promise<void>;
  fitToWindow: () => void;
  actualSize: () => void;
}

/**
 * The platform string the shortcut labels are derived from.
 *
 * Non-browser hosts (Vitest's `node` environment, `vite-node` scripts, generated
 * artifacts) must resolve deterministically, or every published `Cmd+…` label
 * would silently depend on the machine that ran the build. `navigator` alone can
 * no longer answer "is this a browser?": Node 21+ ships a **global `navigator`**
 * whose `platform` reports the host OS ('Win32' on Windows), so the old
 * `typeof navigator === 'undefined'` guard stopped firing outside browsers the
 * moment the toolchain moved past Node 20 — turning every asserted `Cmd` chord
 * into `Ctrl` on a Windows/Linux runner. A real browser always exposes `window`
 * too, so requiring **both** restores the intended "browser or bust" test on
 * every Node version.
 *
 * Exported for the platform-pinned tests; prefer `shortcutPlatform` /
 * `shortcutDisplayLabel` everywhere else.
 */
export function currentPlatformLabel(): string {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    // Keep non-browser consumers (tests, scripts, generated artifacts) deterministic.
    return 'MacIntel';
  }

  return navigator.platform || navigator.userAgent;
}

export function shortcutPlatform(platform = currentPlatformLabel()): ShortcutPlatform {
  return /mac|iphone|ipad|ipod/i.test(platform) ? 'mac' : 'other';
}

export function shortcutDisplayLabel(shortcut: string, platform = currentPlatformLabel()): string {
  const primaryModifier = shortcutPlatform(platform) === 'mac' ? 'Cmd' : 'Ctrl';
  return shortcut.replace(/\bCmd\b/g, primaryModifier);
}

const displayShortcut = (shortcut: string) => shortcutDisplayLabel(shortcut);

export const SHORTCUTS = {
  commandPalette: displayShortcut('Cmd+K'),
  keyboardShortcuts: '?',
  newDocument: displayShortcut('Cmd+N'),
  open: displayShortcut('Cmd+O'),
  save: displayShortcut('Cmd+S'),
  export: displayShortcut('Shift+Cmd+E'),
  copyEditorHandoffPack: displayShortcut('Shift+Cmd+H'),
  cut: displayShortcut('Cmd+X'),
  copy: displayShortcut('Cmd+C'),
  undo: displayShortcut('Cmd+Z'),
  redo: displayShortcut('Shift+Cmd+Z'),
  redoAlt: 'Ctrl+Y',
  selectAll: displayShortcut('Cmd+A'),
  selectNone: displayShortcut('Cmd+D'),
  selectInvert: displayShortcut('Shift+Cmd+I'),
  // GIMP's own Quick Mask binding. Not a Cmd chord, so no displayShortcut.
  quickMask: 'Shift+Q',
  newLayer: displayShortcut('Shift+Cmd+N'),
  duplicateLayer: displayShortcut('Cmd+J'),
  groupLayer: displayShortcut('Cmd+G'),
  mergeDown: displayShortcut('Cmd+E'),
  fit: displayShortcut('Cmd+0'),
  actualSize: displayShortcut('Cmd+1'),
  zoomIn: displayShortcut('Cmd++'),
  zoomOut: displayShortcut('Cmd+-'),
  showRulers: displayShortcut('Cmd+R'),
  showGuides: displayShortcut('Cmd+;'),
  showPixelGrid: displayShortcut("Cmd+'"),
  compareEffects: 'Y',
  peekBeforeEffects: '\\',
  brushSizeDown: '[',
  brushSizeUp: ']',
  brushHardnessDown: 'Shift+[',
  brushHardnessUp: 'Shift+]',
  swapColors: 'X',
  defaultColors: 'D',
  zenMode: 'F',
  // Cmd+Shift+H (the natural "Hub" mnemonic) is already claimed by
  // `copyEditorHandoffPack`, so the Project Hub leave-editor chord uses
  // Cmd+Shift+P ("Project") instead.
  projectHub: displayShortcut('Cmd+Shift+P'),
} as const;

export const TOOL_SHORTCUTS: Record<ToolId, string> = {
  move: 'V',
  transform: displayShortcut('Cmd+T'),
  marquee: 'M',
  lasso: 'L',
  magneticLasso: 'Shift+W',
  directSelect: 'A',
  wand: 'W',
  crop: 'C',
  brush: 'B',
  pencil: 'N',
  eraser: 'E',
  bucket: 'Shift+G',
  gradient: 'G',
  clone: 'S',
  heal: 'J',
  dodgeBurn: 'O',
  sponge: 'Shift+O',
  blurSharpen: 'Shift+U',
  smudge: 'U',
  liquify: 'Shift+L',
  text: 'T',
  pen: 'P',
  shape: 'Shift+P',
  picker: 'I',
  zoom: 'Z',
  hand: 'H',
};

const PRIMARY_SHORTCUT_KEYS = [
  'commandPalette',
  'newDocument',
  'open',
  'save',
  'export',
  'copyEditorHandoffPack',
  'cut',
  'copy',
  'undo',
  'redo',
  'selectAll',
  'selectNone',
  'selectInvert',
  'newLayer',
  'duplicateLayer',
  'groupLayer',
  'mergeDown',
  'fit',
  'actualSize',
  'zoomIn',
  'zoomOut',
  'showRulers',
  'showGuides',
  'showPixelGrid',
] as const satisfies ReadonlyArray<keyof typeof SHORTCUTS>;

const PRIMARY_SHORTCUT_VALUES = new Set<string>([
  ...PRIMARY_SHORTCUT_KEYS.map((key) => SHORTCUTS[key]),
  TOOL_SHORTCUTS.transform,
  displayShortcut('Cmd+V'),
]);

/** Canonical, user-facing tool names shared by the toolbar and command palette. */
export const TOOL_LABELS: Record<ToolId, string> = {
  move: 'Move',
  transform: 'Free Transform',
  marquee: 'Marquee',
  lasso: 'Lasso',
  magneticLasso: 'Magnetic Lasso',
  directSelect: 'Direct Selection',
  wand: 'Magic Wand',
  crop: 'Crop',
  brush: 'Brush',
  pencil: 'Pencil',
  eraser: 'Eraser',
  bucket: 'Bucket Fill',
  gradient: 'Gradient',
  clone: 'Clone',
  heal: 'Healing Brush',
  dodgeBurn: 'Dodge / Burn',
  sponge: 'Sponge',
  blurSharpen: 'Blur / Sharpen',
  smudge: 'Smudge',
  liquify: 'Liquify',
  text: 'Text',
  pen: 'Pen',
  shape: 'Shape',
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
      { action: 'Project Hub', shortcut: SHORTCUTS.projectHub },
      { action: 'Constrain move to axis', shortcut: 'Shift+drag' },
    ],
  },
  {
    title: 'Project Hub',
    rows: [
      { action: 'Open or close Project Hub', shortcut: SHORTCUTS.projectHub },
      { action: 'Move between hub sections', shortcut: 'Arrow keys' },
      { action: 'Jump to first or last section', shortcut: 'Home / End' },
      { action: 'Move through search results', shortcut: '↑ ↓' },
      { action: 'Open search result', shortcut: 'Enter' },
      { action: 'Clear or close search', shortcut: 'Esc' },
    ],
  },
  {
    title: 'Cull Mode',
    // Sourced from `CULL_SHORTCUT_HINTS` (src/lib/cullKeys.ts) so the cheat-sheet
    // and the overlay's own key model share one source of truth.
    rows: CULL_SHORTCUT_HINTS.map((hint) => ({ ...hint })),
  },
  {
    title: 'File',
    rows: [
      { action: 'New document', shortcut: SHORTCUTS.newDocument },
      { action: 'Open file', shortcut: SHORTCUTS.open },
      { action: 'Save project', shortcut: SHORTCUTS.save },
      { action: 'Export for Web', shortcut: SHORTCUTS.export },
    ],
  },
  {
    title: 'Edit',
    rows: [
      { action: 'Cut pixels', shortcut: SHORTCUTS.cut },
      { action: 'Copy composite', shortcut: SHORTCUTS.copy },
      { action: 'Copy editor handoff pack', shortcut: SHORTCUTS.copyEditorHandoffPack },
      { action: 'Paste or place image', shortcut: displayShortcut('Cmd+V') },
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
      { action: 'Toggle quick mask', shortcut: SHORTCUTS.quickMask },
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
      { action: 'Magnetic lasso', shortcut: TOOL_SHORTCUTS.magneticLasso },
      { action: 'Magic wand', shortcut: TOOL_SHORTCUTS.wand },
      { action: 'Crop', shortcut: TOOL_SHORTCUTS.crop },
      { action: 'Brush', shortcut: TOOL_SHORTCUTS.brush },
      { action: 'Pencil', shortcut: TOOL_SHORTCUTS.pencil },
      { action: 'Eraser', shortcut: TOOL_SHORTCUTS.eraser },
      { action: 'Gradient', shortcut: TOOL_SHORTCUTS.gradient },
      { action: 'Bucket fill', shortcut: TOOL_SHORTCUTS.bucket },
      { action: 'Clone stamp', shortcut: TOOL_SHORTCUTS.clone },
      { action: 'Healing brush', shortcut: TOOL_SHORTCUTS.heal },
      { action: 'Dodge / Burn', shortcut: TOOL_SHORTCUTS.dodgeBurn },
      { action: 'Sponge', shortcut: TOOL_SHORTCUTS.sponge },
      { action: 'Blur / Sharpen', shortcut: TOOL_SHORTCUTS.blurSharpen },
      { action: 'Smudge', shortcut: TOOL_SHORTCUTS.smudge },
      { action: 'Liquify', shortcut: TOOL_SHORTCUTS.liquify },
      { action: 'Text', shortcut: TOOL_SHORTCUTS.text },
      { action: 'Pen', shortcut: TOOL_SHORTCUTS.pen },
      { action: 'Direct Selection (edit path anchors)', shortcut: TOOL_SHORTCUTS.directSelect },
      { action: 'Shape', shortcut: TOOL_SHORTCUTS.shape },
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
    body: 'No shortcut actions or key chords match “' + trimmed + '”. Clear search to show the full shortcut map.',
    title: 'No matching shortcuts',
  };
}

export function ariaKeyShortcut(shortcut: string): string {
  const primaryShortcut = shortcut.includes('Cmd') || PRIMARY_SHORTCUT_VALUES.has(shortcut);

  if (primaryShortcut) {
    const metaChord = normalizeAriaKeyShortcut(shortcut, 'Meta');
    const controlChord = normalizeAriaKeyShortcut(shortcut, 'Control');
    return metaChord + ' ' + controlChord;
  }

  return normalizeAriaKeyShortcut(shortcut);
}

function normalizeAriaKeyShortcut(shortcut: string, primaryModifier?: 'Control' | 'Meta'): string {
  return shortcut
    .split('+')
    .map((part) => {
      if (primaryModifier && (part === 'Cmd' || part === 'Ctrl')) {
        return primaryModifier;
      }

      return ARIA_KEY_MODIFIERS[part] ?? part;
    })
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

const LOCAL_SHORTCUT_BOUNDARY_SELECTOR = '[role="listbox"], [role="option"], [role="treegrid"], [role="row"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';
const EDITABLE_SHORTCUT_BOUNDARY_SELECTOR = '[role="combobox"], ' + LOCAL_SHORTCUT_BOUNDARY_SELECTOR;

/**
 * The automation workspace owns its own dialogs and native form navigation.
 * It is intentionally recognized before the editor's global keymap so an
 * automation-control shortcut can never mutate the active editor document.
 */
export const AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE = 'data-automation-workspace-host';
/** A full-stage UI that is not an editor must yield every editor shortcut. */
export const NON_EDITOR_WORKSPACE_BOUNDARY_ATTRIBUTE = 'data-non-editor-workspace-host';

export function isAutomationWorkspaceTarget(target: EventTarget | null): boolean {
  // Full-stage workspaces may receive a browser/body-targeted shortcut after
  // focus is intentionally moved off their controls. The host advertises that
  // state on the document root, so hidden editor mutations still yield.
  if (typeof document !== 'undefined' && document.documentElement.dataset.nonEditorWorkspaceActive === 'true') return true;
  return typeof HTMLElement !== 'undefined'
    && target instanceof HTMLElement
    && target.closest(`[${AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE}], [${NON_EDITOR_WORKSPACE_BOUNDARY_ATTRIBUTE}]`) !== null;
}

/** Whether the editor's global keymap must yield the complete event to automation UI. */
export function shouldIgnoreGlobalEditorKeymapEvent(event: Pick<KeyboardEvent, 'target'>): boolean {
  return isAutomationWorkspaceTarget(event.target);
}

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

/**
 * Strict text-entry check: true only for form fields and contenteditable hosts.
 * Unlike {@link isEditableTarget} it ignores the shortcut-boundary roles
 * (dialog/listbox/option/…), so overlays that ARE dialogs/listboxes — Cull Mode —
 * can run their own single-key models while still yielding to real typing.
 */
export function isTextEntryTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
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

interface CommandPaletteKeyboardEvent {
  ctrlKey: boolean;
  key: string;
  metaKey: boolean;
  target: EventTarget | null;
}

export function isCommandPaletteShortcut(event: CommandPaletteKeyboardEvent): boolean {
  return !isEditableTarget(event.target)
    && (event.metaKey || event.ctrlKey)
    && event.key.toLowerCase() === 'k';
}

/** Minimal keyboard-event shape consumed by {@link editorKeymapAllowedInHub}. */
export interface HubKeymapEvent {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * While the Project Hub is open the editor surface is unmounted, so the global
 * editor keymap early-returns for everything EXCEPT this allowlist. Otherwise a
 * hub-focused keystroke would silently flip zen mode ('f'), swap/reset colors
 * ('x'/'d'), pick a tool, or set the background layer's opacity (digits) —
 * exactly the mutations the command palette already refuses with its "Open or
 * create a document first" gating. Pure and event-shaped so both branches are
 * unit-testable in the Node vitest env.
 *
 * Allowed in hub mode:
 * - `Cmd/Ctrl+K` — command palette;
 * - `Cmd/Ctrl+N` (no Shift) — new document (Shift+N is New Layer, which needs a
 *   live document and stays gated out);
 * - `Cmd/Ctrl+Shift+P` — toggle the Project Hub;
 * - `?` or `F1` (no command/Alt) — keyboard-shortcuts cheat-sheet.
 */
export function editorKeymapAllowedInHub(event: HubKeymapEvent): boolean {
  const command = event.metaKey || event.ctrlKey;
  const key = event.key.toLowerCase();

  if (command && key === 'k') {
    return true;
  }

  if (command && !event.shiftKey && key === 'n') {
    return true;
  }

  if (command && event.shiftKey && key === 'p') {
    return true;
  }

  if ((event.key === '?' || event.key === 'F1') && !command && !event.altKey) {
    return true;
  }

  return false;
}

export function useGlobalKeymap(actions: GlobalKeymapActions | null, dialogs: KeymapDialogs): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Automation owns its host and portaled dialog surfaces. In particular,
      // Cmd/Ctrl+Z here must not undo the currently isolated editor document.
      if (shouldIgnoreGlobalEditorKeymapEvent(event)) {
        return;
      }

      // Editable controls own their text-editing chords. The palette stays global
      // everywhere else without stealing Cmd/Ctrl+K from inputs or rich editors.
      if (isCommandPaletteShortcut(event)) {
        dialogs.toggleCommandPalette();
        event.preventDefault();
        return;
      }

      const store = useEditorStore.getState();

      // In Project Hub mode the editor chrome is unmounted; only a tiny allowlist
      // of global chords stays live so hub-focused keys can't mutate the editor
      // behind the hub (zen/colors/tools/opacity). Cmd/Ctrl+K is handled above and
      // is redundantly allowed by the predicate for testability.
      if (store.hubOpen && !editorKeymapAllowedInHub(event)) {
        return;
      }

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

        // Cmd+Shift+P leaves the editor for the Project Hub, routing through the
        // same `openProjectHub` facade as the Window▸Project Hub menu command.
        if (key === 'p' && event.shiftKey) {
          openProjectHub();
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

      // Shift+Q toggles the quick mask (GIMP's own binding): paint the selection
      // as an image with brush/pencil/eraser instead of dragging outlines. Dead
      // while the Project Hub is open because the chord is deliberately absent
      // from `editorKeymapAllowedInHub`.
      if (key === 'q' && event.shiftKey) {
        if (event.repeat) {
          return;
        }

        if (hasDocument) {
          store.toggleQuickMask();
        }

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

export function toolForKey(key: string, shiftKey: boolean, activeTool: ToolId): ToolId | null {
  if (key === 'v') return 'move';
  if (key === 'm') return activeTool === 'marquee' ? cycleMarqueeShape() : 'marquee';
  if (key === 'l') return shiftKey ? 'liquify' : 'lasso';
  if (key === 'w') return shiftKey ? 'magneticLasso' : 'wand';
  if (key === 'c') return 'crop';
  if (key === 'b') return 'brush';
  if (key === 'n') return 'pencil';
  if (key === 'e') return 'eraser';
  if (key === 'g') return shiftKey ? 'bucket' : 'gradient';
  if (key === 's' && !shiftKey) return 'clone';
  if (key === 'j' && !shiftKey) return 'heal';
  if (key === 'o') return shiftKey ? 'sponge' : 'dodgeBurn';
  if (key === 'u') return shiftKey ? 'blurSharpen' : 'smudge';
  // Cmd/Ctrl+Shift+P (Project Hub) is claimed by the command branch above, so
  // the bare and Shift chords are free for the vector pair.
  if (key === 'p') return shiftKey ? 'shape' : 'pen';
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
