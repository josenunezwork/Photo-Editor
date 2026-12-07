import { useMaskViewStore } from '@/lib/layer/maskViewStore';
import { requestLayerDuplicate } from '@/lib/layer/layerDuplicateRequest';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { useEffect } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import type { ToolId } from '@/model/EditorValueTypes';
import type { Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { canLayerClipToBelow } from '@/model/LayerClipping';
import { stepViewportZoomAtCenter } from './viewportZoomNavigation';
import { openToneAdjustmentOfType } from './toneAdjustmentEntry';
import { effectComparisonOwnsEscape } from '@/lib/effect/effectComparison';
import { effectSoloOwnsEscape, type EffectSoloTarget } from '@/lib/effect/effectSoloPreview';
import { openProjectHub } from '@/lib/shell/projectHub';
import { hasOpenModalLayer } from '@/lib/shell/focusLayer';
import { CULL_SHORTCUT_HINTS } from '@/lib/shell/cullKeys';
import { ASK_SHORTCUT_HINTS } from '@/lib/shell/askKeys';
import { COMMAND_PALETTE_SHORTCUT_HINTS } from '@/lib/command/commandPaletteCopy';
import { TOOL_IDS, toolDefinition, toolHasFamily, toolIdForKey, toolShortcutDisplay, toolShortcutHelpLabel } from '@/model/toolRegistry';
import { healEffectiveDiameter, healMaxDiameter } from '@/lib/shell/healReadout';
import { BRUSH_SIZE_MAX, BRUSH_SIZE_MIN } from '@/lib/shell/toolStatus';
import { EXPORT_IMAGE_COPY } from './exportImageCopy';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Shortcut Contracts and Bindings — Platform-aware labels, tool shortcuts, and primary chord ownership.
//   2. Shortcut Help and Search — Help rows, categorized shortcuts, search aliases, and accessible chord labels.
//   3. Shortcut Boundaries and Scope — Dialog and focus boundaries, history chords, and Hub eligibility.
//   4. Global Editor Dispatch — Keyboard listener and ordered dispatch to editor actions.
//   5. Tool, Layer, and Brush Key Helpers — Tool cycling, layer navigation, opacity, and brush adjustments.
// Search for "── N." to jump. Readers that parse this file as text: src/model/toolRegistry.contract.test.ts.

// ── 1. Shortcut Contracts and Bindings ─────────────────────────────────────────
export type ShortcutPlatform = 'mac' | 'other';

/**
 * The small canvas capability set the global keymap needs. Keeping this
 * structural interface in lib prevents a lib → ui dependency while allowing
 * CanvasActions to remain the richer UI-owned action surface.
 */
export interface GlobalKeymapActions {
  previewEffectSolo: (target: EffectSoloTarget | null) => boolean;
  openFilePicker: () => Promise<void>;
  saveProject: () => Promise<boolean>;
  canSaveCurrentDocumentInHub?: () => boolean;
  saveCurrentDocument?: () => Promise<boolean>;
  leaveEditorForProjectHub?: () => Promise<void>;
  copyCompositeToClipboard: () => Promise<void>;
  cutPixelsToClipboard: () => Promise<void>;
  showToast?: (message: string, tone: 'info') => void;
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
  quickExport: displayShortcut('Alt+Shift+Cmd+E'),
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
  ungroupLayer: displayShortcut('Shift+Cmd+G'),
  moveLayerDown: displayShortcut('Cmd+['),
  moveLayerUp: displayShortcut('Cmd+]'),
  moveLayerToBottom: displayShortcut('Shift+Cmd+['),
  moveLayerToTop: displayShortcut('Shift+Cmd+]'),
  selectLayerBelow: 'Alt+[',
  selectLayerAbove: 'Alt+]',
  toggleClippingMask: displayShortcut('Cmd+Alt+G'),
  mergeDown: displayShortcut('Cmd+E'),
  imageSize: displayShortcut('Cmd+Alt+I'),
  canvasSize: displayShortcut('Cmd+Alt+C'),
  levels: displayShortcut('Cmd+L'),
  curves: displayShortcut('Cmd+M'),
  hueSaturation: displayShortcut('Cmd+U'),
  colorBalance: displayShortcut('Cmd+B'),
  invertColors: displayShortcut('Cmd+I'),
  desaturate: displayShortcut('Shift+Cmd+U'),
  clearSelection: 'Delete',
  fillForeground: 'Alt+Delete / Alt+Backspace',
  fillBackground: displayShortcut('Cmd+Delete / Cmd+Backspace'),
  opacity: '1–9, 0',
  fit: displayShortcut('Cmd+0'),
  actualSize: displayShortcut('Cmd+1'),
  zoomIn: displayShortcut('Cmd++'),
  zoomOut: displayShortcut('Cmd+-'),
  showRulers: displayShortcut('Cmd+R'),
  showGuides: displayShortcut('Cmd+;'),
  showPixelGrid: displayShortcut("Cmd+'"),
  compareEffects: 'Y',
  peekBeforeEffects: '\\',
  peekBeforeSelectedEffect: 'Shift+\\',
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

/**
 * Display strings for every tool shortcut, derived from the registry rather than restated.
 * `toolShortcutDisplay` returns bare keys already formatted and chords raw, so only the chord
 * arm needs this module's platform formatting.
 */
export const TOOL_SHORTCUTS: Record<ToolId, string> = Object.fromEntries(
  TOOL_IDS.map((id) => {
    const shortcut = toolShortcutDisplay(id);

    return [id, shortcut === null ? '' : shortcut.kind === 'chord' ? displayShortcut(shortcut.chord) : shortcut.display];
  }),
) as Record<ToolId, string>;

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
  'ungroupLayer',
  'moveLayerDown',
  'moveLayerUp',
  'moveLayerToBottom',
  'moveLayerToTop',
  'toggleClippingMask',
  'mergeDown',
  'imageSize',
  'canvasSize',
  'levels',
  'curves',
  'hueSaturation',
  'colorBalance',
  'invertColors',
  'desaturate',
  'fit',
  'actualSize',
  'zoomIn',
  'zoomOut',
  'showRulers',
  'showGuides',
  'showPixelGrid',
] as const satisfies ReadonlyArray<keyof typeof SHORTCUTS>;

const PASTE_OR_PLACE_SHORTCUT = displayShortcut('Cmd+V');
const MASK_TO_SELECTION_SHORTCUT = displayShortcut('Cmd+click / Cmd+Shift+click / Cmd+Alt+click / Cmd+Shift+Alt+click mask');

const PRIMARY_SHORTCUT_VALUES = new Set<string>([
  ...PRIMARY_SHORTCUT_KEYS.map((key) => SHORTCUTS[key]),
  TOOL_SHORTCUTS.transform,
  PASTE_OR_PLACE_SHORTCUT,
]);

const PRIMARY_SEARCH_SHORTCUT_VALUES = new Set<string>([
  ...PRIMARY_SHORTCUT_VALUES,
  SHORTCUTS.quickExport,
  SHORTCUTS.projectHub,
  SHORTCUTS.fillBackground,
  MASK_TO_SELECTION_SHORTCUT,
  ...[...COMMAND_PALETTE_SHORTCUT_HINTS, ...ASK_SHORTCUT_HINTS]
    .filter(({ shortcut }) => shortcut.startsWith('Cmd+'))
    .map(({ shortcut }) => displayShortcut(shortcut)),
]);
// Paste depends on the browser's native shortcut, which is Cmd+V on the Mac.
PRIMARY_SEARCH_SHORTCUT_VALUES.delete(PASTE_OR_PLACE_SHORTCUT);

/**
 * Canonical, user-facing tool names shared by the toolbar and command palette. The registry owns
 * them; this re-export exists only so the long-standing `@/lib/shell/keymap` import path keeps working.
 */
export { TOOL_LABELS } from '@/model/toolRegistry';

// ── 2. Shortcut Help and Search ────────────────────────────────────────────────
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
    // Each shortcut is published in one section: the command palette's chord
    // lives with the palette's own keys and Project Hub's with the hub's, so
    // General keeps only what has no section of its own.
    rows: [
      { action: 'Keyboard shortcuts', shortcut: SHORTCUTS.keyboardShortcuts },
      // Not folded into the row above: that row is pinned to
      // `SHORTCUTS.keyboardShortcuts` byte-for-byte, and '? or F1' would break
      // the invariant that every published chord is a real record value.
      { action: 'Keyboard shortcuts (alternate)', shortcut: 'F1' },
      { action: 'Constrain move to axis', shortcut: 'Shift+drag' },
    ],
  },
  {
    // The keys the canvas itself owns. None of them is a `SHORTCUTS` or
    // `TOOL_SHORTCUTS` record entry, so the one-directional invariant above
    // cannot see them: listed here or not at all, and without them a search of
    // the sheet for "pan", "space" or "escape" returns nothing.
    title: 'Canvas and Pointer',
    rows: [
      { action: 'Hold to pan the canvas', shortcut: 'Space+drag' },
      { action: 'Nudge the active layer or crop', shortcut: 'Arrow keys' },
      { action: 'Nudge by 10 px', shortcut: 'Shift+Arrows' },
      { action: 'Apply a crop, transform, or path', shortcut: 'Enter' },
      // `useCanvasInteraction.ts` cancels a lasso and a magnetic-lasso trace on
      // Escape too; round 5 widened the Enter row above and left this one behind.
      { action: 'Cancel a crop, transform, path, or lasso', shortcut: 'Esc' },
      { action: 'Leave Zen mode', shortcut: 'Esc' },
      { action: 'Set the clone or heal source', shortcut: 'Alt+click' },
      { action: 'Sample the opposite color target', shortcut: 'Alt+click' },
      { action: 'Zoom out with the Zoom tool', shortcut: 'Alt+click' },
      // The canvas has honoured pinch-zoom and two-finger pan since
      // `viewportForPinch`, and no user-facing string in the product said so:
      // a phone opens the sample at 13% with a 28px zoom stepper as the only
      // visible way out. This section already publishes pointer-only gestures
      // (`Space+drag`, the three `Alt+click` rows), so the gesture goes here
      // rather than into a second section the sheet would have to grow.
      { action: 'Zoom and pan the canvas by touch', shortcut: 'Pinch or drag with two fingers' },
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
    title: 'Document Tabs',
    // The focused tablist handles these bare keys in documentTabStripKeyboardAction;
    // no modifier chord or global editor shortcut is registered for them.
    rows: [
      { action: 'Switch to the previous or next document tab (wraps)', shortcut: 'Left / Right Arrow' },
      { action: 'Switch to the first or last document tab', shortcut: 'Home / End' },
      { action: 'Close the focused document tab', shortcut: 'Delete / Backspace' },
    ],
  },
  {
    title: 'Command Palette',
    // Sourced from `COMMAND_PALETTE_SHORTCUT_HINTS` (src/lib/command/commandPaletteCopy.ts)
    // so the cheat sheet, the palette's footer strip and its key handler share one
    // source of truth: held only in that footer, these five keys are unreachable
    // from the sheet's search. Chord text is spelled for the platform here,
    // exactly as every SHORTCUTS entry is.
    rows: [
      { action: 'Open the command palette', shortcut: SHORTCUTS.commandPalette },
      ...COMMAND_PALETTE_SHORTCUT_HINTS.map((hint) => ({
        action: hint.action,
        shortcut: shortcutDisplayLabel(hint.shortcut),
      })),
    ],
  },
  {
    title: 'Cull Mode',
    // Sourced from `CULL_SHORTCUT_HINTS` (src/lib/shell/cullKeys.ts) so the cheat-sheet
    // and the overlay's own key model share one source of truth.
    rows: CULL_SHORTCUT_HINTS.map((hint) => ({ ...hint })),
  },
  {
    title: 'Ask',
    // Sourced from `ASK_SHORTCUT_HINTS` (src/lib/shell/askKeys.ts), the rows Ask's own handlers and Keys list read.
    // They act only with focus in Ask, its draft bar or the engine's result review, so `[`, `]` and `H` there are
    // not the brush and Hand keys.
    rows: ASK_SHORTCUT_HINTS.map((hint) => ({ action: hint.action, shortcut: shortcutDisplayLabel(hint.shortcut) })),
  },
  {
    title: 'File',
    rows: [
      { action: 'New document', shortcut: SHORTCUTS.newDocument },
      { action: 'Open file', shortcut: SHORTCUTS.open },
      { action: 'Save project', shortcut: SHORTCUTS.save },
      { action: EXPORT_IMAGE_COPY.title, shortcut: SHORTCUTS.export },
      { action: 'Quick Export', shortcut: SHORTCUTS.quickExport },
    ],
  },
  {
    title: 'Edit',
    rows: [
      { action: 'Cut pixels', shortcut: SHORTCUTS.cut },
      { action: 'Copy composite', shortcut: SHORTCUTS.copy },
      { action: 'Copy editor handoff pack', shortcut: SHORTCUTS.copyEditorHandoffPack },
      { action: 'Paste or place image', shortcut: PASTE_OR_PLACE_SHORTCUT },
      { action: 'Clear selected pixels', shortcut: SHORTCUTS.clearSelection },
      { action: 'Fill selection or layer with foreground color', shortcut: SHORTCUTS.fillForeground },
      { action: 'Fill selection or layer with background color', shortcut: SHORTCUTS.fillBackground },
      { action: 'Undo', shortcut: SHORTCUTS.undo },
      { action: 'Redo', shortcut: SHORTCUTS.redo },
      { action: 'Redo alternate', shortcut: SHORTCUTS.redoAlt },
    ],
  },
  {
    title: 'Image',
    rows: [
      { action: 'Image size', shortcut: SHORTCUTS.imageSize },
      { action: 'Canvas size', shortcut: SHORTCUTS.canvasSize },
      { action: 'Levels adjustment', shortcut: SHORTCUTS.levels },
      { action: 'Curves adjustment', shortcut: SHORTCUTS.curves },
      { action: 'Hue-Saturation adjustment', shortcut: SHORTCUTS.hueSaturation },
      { action: 'Color Balance adjustment', shortcut: SHORTCUTS.colorBalance },
      { action: 'Invert colors', shortcut: SHORTCUTS.invertColors },
      { action: 'Desaturate', shortcut: SHORTCUTS.desaturate },
    ],
  },
  {
    title: 'Select',
    rows: [
      { action: 'Select all', shortcut: SHORTCUTS.selectAll },
      { action: 'Deselect', shortcut: SHORTCUTS.selectNone },
      { action: 'Invert selection', shortcut: SHORTCUTS.selectInvert },
      { action: 'Toggle quick mask', shortcut: SHORTCUTS.quickMask },
      { action: 'View layer mask alone', shortcut: 'Alt+click mask' },
      { action: 'Enable or disable layer mask', shortcut: 'Shift+click mask' },
      { action: 'Mask to selection (replace / add / subtract / intersect)', shortcut: MASK_TO_SELECTION_SHORTCUT },
      { action: 'Copy mask to another layer', shortcut: 'Alt+drag mask' },
    ],
  },
  {
    title: 'Layer',
    rows: [
      { action: 'New layer', shortcut: SHORTCUTS.newLayer },
      { action: 'Duplicate layer', shortcut: SHORTCUTS.duplicateLayer },
      { action: 'Group layer', shortcut: SHORTCUTS.groupLayer },
      { action: 'Ungroup layer', shortcut: SHORTCUTS.ungroupLayer },
      { action: 'Move layer down', shortcut: SHORTCUTS.moveLayerDown },
      { action: 'Move layer up', shortcut: SHORTCUTS.moveLayerUp },
      { action: 'Move layer to bottom', shortcut: SHORTCUTS.moveLayerToBottom },
      { action: 'Move layer to top', shortcut: SHORTCUTS.moveLayerToTop },
      { action: 'Select layer below', shortcut: SHORTCUTS.selectLayerBelow },
      { action: 'Select layer above', shortcut: SHORTCUTS.selectLayerAbove },
      { action: 'Create or release clipping mask', shortcut: SHORTCUTS.toggleClippingMask },
      { action: 'Merge down', shortcut: SHORTCUTS.mergeDown },
      { action: 'Set layer or active paint tool opacity', shortcut: SHORTCUTS.opacity },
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
      { action: 'Mask overlay when targeting a mask; hold to peek before effects on pixels', shortcut: SHORTCUTS.peekBeforeEffects },
      { action: 'Hold to peek without the selected adjustment', shortcut: SHORTCUTS.peekBeforeSelectedEffect },
      { action: 'Zen mode (distraction-free)', shortcut: SHORTCUTS.zenMode },
    ],
  },
  {
    title: 'Tools',
    // Derived in toolbar order, so a tool documents itself the moment it joins the registry — the
    // hand-written list is what let Direct Selection publish an `A` row no dispatch branch honoured.
    rows: TOOL_IDS.map((id) => ({ action: toolShortcutHelpLabel(id), shortcut: TOOL_SHORTCUTS[id] })),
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

// Whole-query aliases match spoken key names and common action names while leaving partial searches literal.
const SHORTCUT_SEARCH_ALIASES: Record<string, string> = {
  escape: 'esc',
  option: 'alt',
  resize: 'image size',
  'resize image': 'image size',
  'resize photo': 'image size',
  'scale image': 'image size',
  'resize canvas': 'canvas size',
  'export for web': EXPORT_IMAGE_COPY.title.toLowerCase(),
};

const SHORTCUT_SEARCH_MODIFIER = /^(⌘|⌃|⌥|⇧|command|control|option|shift|meta|cmd|ctrl|alt)/i;
const SHORTCUT_SEARCH_MODIFIER_NAMES: Record<string, string> = {
  '⌘': 'meta', command: 'meta', cmd: 'meta', meta: 'meta',
  '⌃': 'control', control: 'control', ctrl: 'control',
  '⌥': 'alt', option: 'alt', alt: 'alt',
  '⇧': 'shift', shift: 'shift',
};

/** Only complete chords normalize modifier names and glyphs, so plain key queries keep text search. */
function shortcutSearchChord(value: string, aliasPrimaryModifier = false): string | null {
  let remaining = value.trim();
  const modifiers = new Set<string>();

  while (true) {
    const match = SHORTCUT_SEARCH_MODIFIER.exec(remaining);
    if (!match) break;

    const token = match[0];
    const afterToken = remaining.slice(token.length);
    if (/^[a-z]/i.test(token) && afterToken.length > 0 && !/^[\s+⌘⌃⌥⇧]/.test(afterToken)) {
      return null;
    }

    const modifier = SHORTCUT_SEARCH_MODIFIER_NAMES[token.toLowerCase()];
    const normalizedModifier = aliasPrimaryModifier && (modifier === 'meta' || modifier === 'control')
      ? 'primary'
      : modifier;
    if (modifiers.has(normalizedModifier)) return null;
    modifiers.add(normalizedModifier);

    remaining = afterToken.trimStart();
    if (remaining.startsWith('+') && (remaining.length > 1 || /^[a-z]/i.test(token))) {
      remaining = remaining.slice(1).trimStart();
    }
  }

  if (modifiers.size === 0) return null;

  const key = remaining.trim().toLowerCase();
  if (!/^(?:[a-z0-9]+|[^\s\w])$/u.test(key)) return null;

  return `${[...modifiers].sort().join('+')}:${key}`;
}

export function filterShortcutSections(sections: ShortcutHelpSection[], query: string): ShortcutHelpSection[] {
  const typedQuery = query.trim().toLowerCase();
  const normalizedQuery = SHORTCUT_SEARCH_ALIASES[typedQuery] ?? typedQuery;
  const queryChord = shortcutSearchChord(typedQuery);
  const primaryChord = queryChord === null ? null : shortcutSearchChord(typedQuery, true);

  if (!normalizedQuery) {
    return sections.map((section) => ({ ...section, rows: [...section.rows] }));
  }

  return sections
    .map((section) => {
      const sectionMatches = section.title.toLowerCase().includes(normalizedQuery);
      const rows = sectionMatches
        ? section.rows
        : section.rows.filter((row) => shortcutRowMatches(row, normalizedQuery, queryChord, primaryChord));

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

function shortcutRowMatches(
  row: ShortcutHelpRow,
  normalizedQuery: string,
  queryChord: string | null,
  primaryChord: string | null,
): boolean {
  if (row.action.toLowerCase().includes(normalizedQuery)) return true;
  if (queryChord === null) return row.shortcut.toLowerCase().includes(normalizedQuery);

  const aliasesPrimary = PRIMARY_SEARCH_SHORTCUT_VALUES.has(row.shortcut);
  const expected = aliasesPrimary ? primaryChord : queryChord;
  return expected !== null && row.shortcut.split(/\s+\/\s+/).some((chord) => (
    shortcutSearchChord(chord.replace(/ mask$/, ''), aliasesPrimary) === expected
  ));
}

// ── 3. Shortcut Boundaries and Scope ───────────────────────────────────────────
interface KeymapDialogs {
  toggleCommandPalette: () => void;
  toggleShortcuts: () => void;
  openNewDocument: () => void;
  openNewLayer: () => void;
  openExport: () => void;
  quickExport?: () => void;
  openMergeDown: () => void;
  openUngroupLayer?: () => void;
  openImageSize?: () => void;
  openCanvasSize?: () => void;
  copyEditorHandoffPack: () => void;
}

const LOCAL_SHORTCUT_BOUNDARY_SELECTOR = '[role="listbox"], [role="option"], [role="treegrid"], [role="row"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';
// Radix restores focus to the closed Select button after a pick. Let editor shortcuts work there.
const EDITABLE_SHORTCUT_BOUNDARY_SELECTOR = '[role="combobox"]:not(button[aria-expanded="false"]), [data-editor-notice-seat], ' + LOCAL_SHORTCUT_BOUNDARY_SELECTOR;
const EDITOR_CONTROL_SHORTCUT_BOUNDARY_SELECTOR = '[data-editor-control-shortcuts]';
/** The grid roles whose keyboard model owns row navigation. */
const GRID_NAVIGATION_BOUNDARY_SELECTOR = '[role="treegrid"], [role="row"]';
const DOCUMENT_NAVIGATION_BOUNDARY_SELECTOR = GRID_NAVIGATION_BOUNDARY_SELECTOR + ', [role="option"][data-history-index]';
/** Layered surfaces that own the WHOLE event, command chords included. */
const OVERLAY_SHORTCUT_BOUNDARY_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"]';

/**
 * Automation owns its own keys by default, including during document isolation.
 * The Ask column can share editor commands while it sits beside the live document.
 */
export const AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE = 'data-automation-workspace-host';
export const CREATIVE_STUDIO_WORKSPACE_BOUNDARY_ATTRIBUTE = 'data-creative-studio-root';

export function isAutomationWorkspaceTarget(target: EventTarget | null): boolean {
  // An icon-only control's pointer target is the lucide `<svg>`/`<path>`, which is an
  // SVGElement, not an HTMLElement. `closest` is defined on Element, so the narrower check
  // only made every icon button invisible to this exemption — and the canvas tab-transition
  // fence then cancelled the press at `pointerdown`, suppressing the compatibility `click`
  // altogether (R74). The boundary itself is unchanged: only targets inside the two marked
  // subtrees are exempt. `Element` is preferred; `HTMLElement` is the fallback for hosts
  // that define only it (the shell's stub test environment).
  const base = typeof Element !== 'undefined' ? Element : typeof HTMLElement !== 'undefined' ? HTMLElement : null;
  return base !== null
    && target instanceof base
    && (target.closest(`[${AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE}]`) !== null
      || target.closest(`[${CREATIVE_STUDIO_WORKSPACE_BOUNDARY_ATTRIBUTE}]`) !== null);
}

function editorControlShortcutTarget(target: EventTarget | null): Element | null {
  return typeof Element !== 'undefined' && target instanceof Element
    && target.closest(EDITOR_CONTROL_SHORTCUT_BOUNDARY_SELECTOR) ? target : null;
}

type HistoryShortcutEvent = Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'>;
type EditorKeymapEvent = HistoryShortcutEvent & Pick<KeyboardEvent, 'defaultPrevented' | 'isComposing' | 'keyCode' | 'target'>;

function documentHistoryShortcut(event: HistoryShortcutEvent): 'undo' | 'redo' | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && !event.metaKey && !event.shiftKey) return 'redo';
  return null;
}

function askSharesEditorCommand(event: EditorKeymapEvent): boolean {
  const { target } = event;
  if (!(event.metaKey || event.ctrlKey) || event.key === 'Escape' || event.defaultPrevented
    || event.isComposing || event.keyCode === 229 || typeof Element === 'undefined' || !(target instanceof Element)) return false;

  // An inner automation surface owns its keys even when it is displayed inside Ask.
  const host = target.closest(`[${AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE}]`);
  if (!host?.hasAttribute('data-ask-document-shortcuts')
    || target.closest(`[${CREATIVE_STUDIO_WORKSPACE_BOUNDARY_ATTRIBUTE}]`)
    || isEditableTarget(target) || target.closest(EDITABLE_SHORTCUT_BOUNDARY_SELECTOR + ', [role="textbox"]')) return false;

  // A selection in an Ask reply still has the browser's text selection shortcuts.
  const key = event.key.toLowerCase();
  if (!event.shiftKey && !event.altKey && (key === 'a' || key === 'c' || key === 'x')
    && target.ownerDocument.getSelection()?.isCollapsed === false) return false;

  const editor = useEditorStore.getState();
  const tabs = useDocumentTabsStore.getState();
  return editor.document !== null && !editor.hubOpen && !editor.automationDocumentIsolationActive
    && editor.automationIsolationQuarantine === null && editor.studioPublicationTransitionQuarantine === null
    && !tabs.busy && !tabs.transitioning && tabs.automationLease === null && tabs.automationIsolation === null;
}

export function shouldIgnoreGlobalEditorKeymapEvent(event: EditorKeymapEvent): boolean {
  // A focusout with no destination can leave the event aimed at the body
  // while a modal still owns the keyboard.
  if (hasOpenModalLayer()) return true;
  if (isAutomationWorkspaceTarget(event.target)) return !askSharesEditorCommand(event);
  const controlTarget = editorControlShortcutTarget(event.target);
  if (!controlTarget) return false;

  // Inspector controls keep canvas keys local while sharing the document's history.
  // Nested text fields and overlays still own their shortcuts.
  return !documentHistoryShortcut(event) || event.defaultPrevented || event.isComposing || event.keyCode === 229
    || isTextEntryTarget(controlTarget) || Boolean(controlTarget.closest(EDITABLE_SHORTCUT_BOUNDARY_SELECTOR));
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
  return isStandardEditableTarget(target) || editorControlShortcutTarget(target) !== null || hasOpenModalLayer();
}

function isStandardEditableTarget(target: EventTarget | null): boolean {
  return isTextEntryTarget(target)
    || (target instanceof HTMLElement && Boolean(target.closest?.(EDITABLE_SHORTCUT_BOUNDARY_SELECTOR)));
}

/**
 * Whether the target sits in the Layers treegrid or one of its navigable rows.
 *
 * Deliberately narrower than {@link isEditableTarget}: it excludes real text entry
 * (the same distinction {@link isTextEntryTarget} was written for) and excludes a
 * row nested inside a dialog, alert dialog or menu, because those surfaces own the
 * whole event and a Cmd+Z escaping one would undo the document behind it.
 */
export function isGridNavigationBoundary(target: EventTarget | null): boolean {
  return isDocumentNavigationBoundary(target, GRID_NAVIGATION_BOUNDARY_SELECTOR);
}

function isDocumentNavigationBoundary(target: EventTarget | null, selector: string): boolean {
  if (isTextEntryTarget(target) || !(target instanceof HTMLElement)) {
    return false;
  }

  return Boolean(target.closest?.(selector))
    && !target.closest?.(OVERLAY_SHORTCUT_BOUNDARY_SELECTOR);
}

/**
 * Layers and History own row navigation. Their focused rows still route common
 * document commands such as Undo and Save through the editor keymap. Use the
 * History row marker so other listboxes retain their local shortcuts.
 */
function commandChordSurvivesBoundary(
  event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'target'>,
): boolean {
  return (event.metaKey || event.ctrlKey)
    && isDocumentNavigationBoundary(event.target, DOCUMENT_NAVIGATION_BOUNDARY_SELECTOR);
}

interface CommandPaletteKeyboardEvent {
  ctrlKey: boolean;
  key: string;
  metaKey: boolean;
  target: EventTarget | null;
}

export function isCommandPaletteShortcut(event: CommandPaletteKeyboardEvent): boolean {
  return (!isEditableTarget(event.target) || commandChordSurvivesBoundary(event))
    && (event.metaKey || event.ctrlKey)
    && event.key.toLowerCase() === 'k';
}

/**
 * Canvas listeners read the live Hub state because the mounted, inert canvas
 * still receives keys through `window`. The shell keymap has its own Hub
 * allowlist in {@link editorKeymapAllowedInHub}.
 */
export function editorSurfaceKeysSuspended(): boolean {
  return useEditorStore.getState().hubOpen;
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
 * While the Project Hub is open, the global editor keymap early-returns for
 * everything outside this allowlist. Otherwise a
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
 * - `Cmd/Ctrl+S` — save guidance or file copy for the resident project photo;
 * - `Cmd/Ctrl+Shift+P` — toggle the Project Hub;
 * - `?` or `F1` (no command/Alt) — keyboard-shortcuts cheat-sheet.
 */
export function editorKeymapAllowedInHub(event: HubKeymapEvent, canSaveProjectPhoto = false): boolean {
  const command = event.metaKey || event.ctrlKey;
  const key = event.key.toLowerCase();

  if (command && key === 'k') {
    return true;
  }

  if (command && !event.shiftKey && key === 'n') {
    return true;
  }

  if (command && !event.shiftKey && !event.altKey && key === 's') {
    return canSaveProjectPhoto;
  }

  if (command && event.shiftKey && key === 'p') {
    return true;
  }

  if ((event.key === '?' || event.key === 'F1') && !command && !event.altKey) {
    return true;
  }

  return false;
}

// ── 4. Global Editor Dispatch ──────────────────────────────────────────────────
export function useGlobalKeymap(actions: GlobalKeymapActions | null, dialogs: KeymapDialogs): void {
  // Canvas gateway updates replace the callbacks while a key can still be held.
  // Only leaving the keymap, not refreshing its listeners, ends that hold.
  useEffect(() => () => {
    const store = useEditorStore.getState();
    if (store.compareEffectsPeek) store.setCompareEffectsPeek(false);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Keep isolated and local shortcuts behind their automation boundary.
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

      // In Project Hub mode only a small allowlist of global chords stays live,
      // so hub-focused keys can't mutate the editor
      // behind the hub (zen/colors/tools/opacity). Cmd/Ctrl+K is handled above and
      // is redundantly allowed by the predicate for testability.
      if (store.hubOpen && !editorKeymapAllowedInHub(event, actions?.canSaveCurrentDocumentInHub?.())) {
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

      if (
        (isStandardEditableTarget(event.target) && !commandChordSurvivesBoundary(event)
          && !(event.code === 'Backslash' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
            && store.activeEditTarget?.kind === 'mask' && isGridNavigationBoundary(event.target)))
        || event.repeat && event.code === 'Space'
      ) {
        // Layers handles its keys before this window listener. Route only tool
        // bindings here so unclaimed keys cannot change opacity or edit the canvas.
        if (!event.defaultPrevented && !event.isComposing && event.keyCode !== 229
          && !event.metaKey && !event.ctrlKey && !event.altKey
          && isDocumentNavigationBoundary(event.target, '[role="treegrid"]')) {
          const tool = toolForKey(event.key.toLowerCase(), event.shiftKey, store.activeTool);
          if (tool) {
            store.setActiveTool(tool);
            event.preventDefault();
          }
        }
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
      const admitEdit = () => {
        const reason = fullResolutionBlockReason(store.document?.id);
        if (!reason) return true;
        actions?.showToast?.(reason, 'info');
        return false;
      };

      const historyShortcut = documentHistoryShortcut(event);
      if (historyShortcut) {
        if (admitEdit()) store[historyShortcut]('press');
        event.preventDefault();
        return;
      }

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
        const alt = event.altKey;
        const shift = event.shiftKey;
        const bracket = bracketDirection(event);

        if (alt && !shift) {
          const letter = optionChordLetter(event);

          if (letter === 'i') {
            if (hasDocument && admitEdit()) {
              dialogs.openImageSize?.();
            }
            event.preventDefault();
            return;
          }

          if (letter === 'c') {
            if (hasDocument && admitEdit()) {
              dialogs.openCanvasSize?.();
            }
            event.preventDefault();
            return;
          }

          if (letter === 'g') {
            const activeLayer = activeLayerOf(store.document);
            if (store.document && activeLayer && (activeLayer.clipToBelow || canLayerClipToBelow(store.document.layers, activeLayer.id)) && admitEdit()) {
              store.setLayerClipToBelow(activeLayer.id, !activeLayer.clipToBelow);
            }
            event.preventDefault();
            return;
          }

          return;
        }

        if (shift && !alt) {
          if (key === 'n') {
            if (hasDocument && admitEdit()) {
              dialogs.openNewLayer();
            }
            event.preventDefault();
            return;
          }

          if (key === 'h') {
            dialogs.copyEditorHandoffPack();
            event.preventDefault();
            return;
          }

          // Cmd+Shift+P leaves the editor for the Project Hub, routing through the
          // same `openProjectHub` facade as the Window▸Project Hub menu command.
          if (key === 'p') {
            if (actions?.leaveEditorForProjectHub) void actions.leaveEditorForProjectHub();
            else openProjectHub();
            event.preventDefault();
            return;
          }

          if (key === 'e') {
            if (hasDocument) {
              dialogs.openExport();
            }
            event.preventDefault();
            return;
          }

          if (key === 'i') {
            if (admitEdit()) store.invertSelection();
            event.preventDefault();
            return;
          }

          if (key === 'g') {
            const activeLayer = activeLayerOf(store.document);
            if (hasDocument && activeLayer?.type === 'group' && admitEdit()) {
              dialogs.openUngroupLayer?.();
            }
            event.preventDefault();
            return;
          }

          if (key === 'u') {
            if (hasDocument && admitEdit()) {
              store.addEffectToActiveLayer('desaturate');
            }
            event.preventDefault();
            return;
          }

          if (bracket !== null) {
            if (hasDocument && admitEdit()) {
              store.moveActiveLayerToBoundary(bracket);
            }
            event.preventDefault();
            return;
          }

          if (event.key === '+') {
            stepViewportZoomAtCenter(useEditorStore.getState, 'in');
            event.preventDefault();
            return;
          }

          return;
        }

        if (alt && shift) {
          // Cmd+Alt+Shift+E repeats the last export. `code` is checked as well because
          // Option+E is a dead key on macOS layouts, so `key` is not reliably 'e' there.
          if (key === 'e' || event.code === 'KeyE') {
            if (hasDocument) {
              dialogs.quickExport?.();
            }
            event.preventDefault();
            return;
          }

          return;
        }

        if (key === 'n') {
          dialogs.openNewDocument();
          event.preventDefault();
          return;
        }

        if (key === 'o') {
          void actions?.openFilePicker();
          event.preventDefault();
          return;
        }

        if (key === 's') {
          void (actions?.saveCurrentDocument ?? actions?.saveProject)?.();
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

        if (key === 'x') {
          if (hasDocument && admitEdit()) {
            void actions?.cutPixelsToClipboard();
          }

          event.preventDefault();
          return;
        }

        if (key === 'e') {
          if (hasDocument && admitEdit()) {
            dialogs.openMergeDown();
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

        if (key === "'" || event.code === 'Quote') {
          if (hasDocument) {
            store.togglePixelGrid();
          }

          event.preventDefault();
          return;
        }

        if (key === 'j') {
          requestLayerDuplicate();
          event.preventDefault();
          return;
        }

        if (key === 'g') {
          if (admitEdit()) store.groupActiveLayer();
          event.preventDefault();
          return;
        }

        if (key === 'a') {
          if (admitEdit()) store.selectAll();
          event.preventDefault();
          return;
        }

        if (key === 'd') {
          if (admitEdit()) store.selectNone();
          event.preventDefault();
          return;
        }

        if (key === 't') {
          store.setActiveTool('transform');
          event.preventDefault();
          return;
        }

        if (key === 'l') {
          if (hasDocument && admitEdit()) {
            openToneAdjustmentOfType('levels', () => store.addEffectToActiveLayer('levels'));
          }
          event.preventDefault();
          return;
        }

        if (key === 'm') {
          if (hasDocument && admitEdit()) {
            openToneAdjustmentOfType('curves', () => store.addEffectToActiveLayer('curves'));
          }
          event.preventDefault();
          return;
        }

        if (key === 'u') {
          if (hasDocument && admitEdit()) {
            openToneAdjustmentOfType('hue-saturation', () => store.addEffectToActiveLayer('hue-saturation'), false);
          }
          event.preventDefault();
          return;
        }

        if (key === 'b') {
          if (hasDocument && admitEdit()) {
            store.addEffectToActiveLayer('color-balance');
          }
          event.preventDefault();
          return;
        }

        if (key === 'i') {
          if (hasDocument && admitEdit()) {
            store.addEffectToActiveLayer('invert-perceptual');
          }
          event.preventDefault();
          return;
        }

        if (bracket !== null) {
          if (hasDocument && admitEdit()) {
            store.moveActiveLayer(bracket);
          }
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
          stepViewportZoomAtCenter(useEditorStore.getState, 'in');
          event.preventDefault();
          return;
        }

        if (event.key === '-') {
          stepViewportZoomAtCenter(useEditorStore.getState, 'out');
          event.preventDefault();
          return;
        }

        return;
      }

      if (event.altKey) {
        if (!event.shiftKey) {
          const bracket = bracketDirection(event);
          if (bracket !== null && store.document) {
            const targetId = adjacentLayerId(store.document, bracket);
            if (targetId && admitEdit()) {
              store.setActiveLayer(targetId);
            }
            event.preventDefault();
          }
        }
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

        const layer = activeLayerOf(store.document);
        if (store.document && layer?.hasMask && store.activeEditTarget?.kind === 'mask' && store.activeEditTarget.layerId === layer.id) {
          useMaskViewStore.getState().toggle(store.document.id, layer.id, 'overlay');
          event.preventDefault();
          return;
        }
        store.setCompareEffectsPeek(true);

        if (useEditorStore.getState().compareEffectsPeek) {
          event.preventDefault();
        }

        return;
      }

      // Bare digit keys set the active paint/fill tool's opacity when one is active,
      // or the active layer's opacity otherwise (1–9 → 10–90%, 0 → 100%).
      if (/^[0-9]$/.test(event.key) && !event.shiftKey) {
        if (applyOpacityKey(store, Number(event.key), admitEdit)) {
          event.preventDefault();
        }

        return;
      }

      const brushAdjustment = brushKeyAdjustment(event);

      if (brushAdjustment) {
        const { direction } = brushAdjustment;
        const options = store.toolOptions;

        if (brushAdjustment.kind === 'hardness') {
          store.updateToolOptions({ brushHardness: clampPercent(options.brushHardness + direction * 5) });
        } else {
          const size = store.activeTool === 'heal' ? healEffectiveDiameter(options.brushSize, options.healAutomatic === true) : options.brushSize;
          store.updateToolOptions({ brushSize: clampBrushSize(size + direction * brushSizeStep(size), store.activeTool, options.healAutomatic === true) });
        }

        event.preventDefault();
        return;
      }

      if (key === 'x' && !event.shiftKey) {
        store.swapColors();
        event.preventDefault();
        return;
      }

      if (key === 'd' && !event.shiftKey) {
        store.resetColors();
        event.preventDefault();
        return;
      }

      // F toggles zen (distraction-free) mode — a full-bleed canvas with chrome hidden.
      if (key === 'f' && !event.shiftKey) {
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

        if (hasDocument && admitEdit()) {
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
    };
  }, [actions, dialogs]);
}
// ── 5. Tool, Layer, and Brush Key Helpers ──────────────────────────────────────

/**
 * The tool a bare key selects. Dispatch itself lives in the registry, which owns every tool's
 * shortcut; this wrapper only adds the one stateful case the registry deliberately keeps out of a
 * pure function — re-pressing M cycles the marquee shape rather than reselecting the tool.
 */
export function toolForKey(key: string, shiftKey: boolean, activeTool: ToolId): ToolId | null {
  const tool = toolIdForKey(key, shiftKey);

  if (!tool) {
    return null;
  }

  const { shortcut } = toolDefinition(tool);

  if (shortcut?.kind === 'key' && shortcut.cyclesOption === 'marqueeShape' && activeTool === tool) {
    return cycleMarqueeShape();
  }

  return tool;
}

function cycleMarqueeShape(): ToolId {
  const { toolOptions, updateToolOptions } = useEditorStore.getState();
  updateToolOptions({ marqueeShape: toolOptions.marqueeShape === 'rectangle' ? 'ellipse' : 'rectangle' });
  return 'marquee';
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

/**
 * The `[`/`]` clamp. Exported with `brushSizeStep` because these two functions
 * are the whole keyboard brush-size path and nothing else can reach it: the
 * handler lives inside `useGlobalKeymap`, which is mounted by MenuBar. The range
 * is `toolStatus`'s, so the keys and the Size slider cannot drift apart again.
 */
export function clampBrushSize(value: number, tool?: ToolId, automatic = false): number {
  return Math.min(tool === 'heal' ? healMaxDiameter(automatic) : BRUSH_SIZE_MAX, Math.max(BRUSH_SIZE_MIN, Math.round(value)));
}

export function brushSizeStep(size: number): number {
  if (size >= 96) return 10;
  if (size >= 32) return 5;
  return 1;
}

/** What a bracket press asks of the brush: which property, and in which direction. */
export interface BrushKeyAdjustment {
  direction: 1 | -1;
  kind: 'hardness' | 'size';
}

/** Resolve `[` / `]` (physical key or character) to `-1` / `1`, or `null` for non-bracket keys. */
function bracketDirection(event: Pick<KeyboardEvent, 'code' | 'key'>): -1 | 1 | null {
  if (event.code === 'BracketLeft' || event.key === '[') {
    return -1;
  }

  if (event.code === 'BracketRight' || event.key === ']') {
    return 1;
  }

  return null;
}

/**
 * The letter of a chord that includes Option. macOS applies Option to the reported character
 * even while Cmd is held (Option+I is a dead key, Option+C is 'ç', Option+G is '©'), so `key`
 * alone never matched there. A reported ASCII letter wins, so a remapped layout keeps its own
 * letters; only a replaced character falls back to the physical key.
 */
function optionChordLetter(event: Pick<KeyboardEvent, 'code' | 'key'>): string {
  const key = event.key.toLowerCase();
  if (/^[a-z]$/.test(key)) return key;

  return /^Key([A-Z])$/.exec(event.code)?.[1]?.toLowerCase() ?? key;
}

/** Return the id of the layer one step below (-1) or above (+1) the active layer in stack order. */
export function adjacentLayerId(document: Document, direction: -1 | 1): string | null {
  if (document.layers.length === 0) {
    return null;
  }

  const index = document.layers.findIndex((layer) => layer.id === document.activeLayerId);

  if (index < 0) {
    return null;
  }

  return document.layers[index + direction]?.id ?? null;
}

/** Apply a bare 0–9 opacity key to the active paint/fill tool, or the active layer otherwise. */
export function applyOpacityKey(
  store: Pick<
    ReturnType<typeof useEditorStore.getState>,
    'activeTool' | 'document' | 'setLayerOpacity' | 'updateToolOptions'
  >,
  digit: number,
  admitLayerEdit: () => boolean = () => true,
): boolean {
  const percent = digit === 0 ? 100 : digit * 10;

  if (toolHasFamily(store.activeTool, 'paint-dab') && store.activeTool !== 'smudge') {
    store.updateToolOptions({ brushOpacity: percent });
    return true;
  }

  if (store.activeTool === 'bucket' || store.activeTool === 'gradient') {
    store.updateToolOptions({ fillOpacity: percent });
    return true;
  }

  const activeLayer = activeLayerOf(store.document);

  if (!activeLayer) {
    return false;
  }

  if (admitLayerEdit()) store.setLayerOpacity(activeLayer.id, percent / 100);
  return true;
}

/**
 * Resolve a bracket press into a brush adjustment, or `null` when the key is not
 * a bracket at all.
 *
 * `Shift+[` and `Shift+]` are published by the cheat sheet and by both manual
 * pages, and until now they could never fire: on every standard layout
 * Shift+BracketLeft emits `event.key === '{'`, so a handler keyed on the produced
 * CHARACTER never entered the branch that reads `shiftKey`. The physical key is
 * therefore read first — the same code-not-key idiom this file already uses for
 * `Quote` and `Backslash` — and the character stays as the fallback so layouts
 * that put the brackets on some other physical key keep the size path.
 *
 * Exported beside {@link clampBrushSize} and {@link brushSizeStep} for the same
 * reason: the handler lives inside `useGlobalKeymap`, which only MenuBar mounts,
 * so these three functions are the whole testable keyboard brush path.
 */
export function brushKeyAdjustment(
  event: Pick<KeyboardEvent, 'code' | 'key' | 'shiftKey'>,
): BrushKeyAdjustment | null {
  const direction = bracketDirection(event);

  if (direction === null) {
    return null;
  }

  return { direction, kind: event.shiftKey ? 'hardness' : 'size' };
}
