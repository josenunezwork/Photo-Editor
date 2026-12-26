import { TOOL_IDS, toolShortcutHelpLabel } from '@/model/toolRegistry';
import { ASK_SHORTCUT_HINTS } from './askShortcutHints';
import { COMMAND_PALETTE_SHORTCUT_HINTS } from './commandPaletteShortcutHints';
import { commandKeyLabel, commandKeyLabels } from './commandKeys';
import { CULL_SHORTCUT_HINTS } from './cullShortcutHints';
import { EXPORT_IMAGE_COPY } from './exportImageCopy';
import {
  PROJECT_GRID_SHORTCUT_HINTS,
  QUICK_LOOK_SHORTCUT_HINTS,
  REVIEW_INSPECTOR_SHORTCUT_HINTS,
  REVIEW_PHOTO_SHORTCUT_HINTS,
  type ShortcutContext,
  type ShortcutHint,
} from './shortcutContexts';
import { PASTE_OR_PLACE_SHORTCUT, PRIMARY_SHORTCUT_VALUES } from './shortcutAria';
import { SHORTCUTS, TOOL_SHORTCUTS, shortcutDisplayLabel } from './shortcutLabels';

// The keyboard-shortcuts sheet: its rows and its search. The sheet loads when it is opened, so nothing the start-up
// graph reaches (`keymap.ts` included) may import or re-export this file; a chord's accessible spelling is in
// `shortcutAria.ts`.

const displayShortcut = (shortcut: string) => shortcutDisplayLabel(shortcut);

const MASK_TO_SELECTION_SHORTCUT = displayShortcut('Cmd+click / Cmd+Shift+click / Cmd+Alt+click / Cmd+Shift+Alt+click mask');
const LAYER_ALPHA_TO_SELECTION_SHORTCUT = displayShortcut('Cmd+click / Cmd+Shift+click / Cmd+Alt+click / Cmd+Shift+Alt+click layer thumbnail');
// These act only while text is being typed on the photo; there Cmd+B and Cmd+I are not Color Balance and Invert.
const TEXT_STYLE_SHORTCUT = displayShortcut('Cmd+B / Cmd+I');
const TEXT_SIZE_SHORTCUT = displayShortcut('Shift+Cmd+> / Shift+Cmd+<');
const TEXT_MOVE_SHORTCUT = displayShortcut('Cmd+drag');
const LAYER_FOCUS_ONLY_SHORTCUT = displayShortcut('Cmd+Arrows');
const SAVE_AS_SHORTCUT = displayShortcut('Shift+Cmd+S');
const ALL_LAYERS_SHORTCUT = displayShortcut('Cmd+Alt+A');
const NEW_LAYER_NOW_SHORTCUT = displayShortcut('Alt+Shift+Cmd+N');
const FILL_OPAQUE_SHORTCUT = displayShortcut('Alt+Shift+Backspace / Shift+Cmd+Backspace');
const MENU_COMMAND_KEYS = commandKeyLabels();
const SHORTCUTS_IN_WORDS = { close: displayShortcut('Cmd+W'), transform: displayShortcut('Cmd+T') };

const PRIMARY_SEARCH_SHORTCUT_VALUES = new Set<string>([
  ...PRIMARY_SHORTCUT_VALUES,
  SHORTCUTS.quickExport,
  SHORTCUTS.projectHub,
  SHORTCUTS.fillBackground,
  MASK_TO_SELECTION_SHORTCUT,
  LAYER_ALPHA_TO_SELECTION_SHORTCUT,
  TEXT_STYLE_SHORTCUT,
  TEXT_SIZE_SHORTCUT,
  TEXT_MOVE_SHORTCUT,
  LAYER_FOCUS_ONLY_SHORTCUT,
  SAVE_AS_SHORTCUT,
  NEW_LAYER_NOW_SHORTCUT,
  FILL_OPAQUE_SHORTCUT,
  ALL_LAYERS_SHORTCUT,
  ...MENU_COMMAND_KEYS.filter((keys) => /Cmd|Ctrl/.test(keys)),
  ...[...COMMAND_PALETTE_SHORTCUT_HINTS, ...ASK_SHORTCUT_HINTS]
    .filter(({ shortcut }) => shortcut.startsWith('Cmd+'))
    .map(({ shortcut }) => displayShortcut(shortcut)),
]);
// Paste depends on the browser's native shortcut, which is Cmd+V on the Mac.
PRIMARY_SEARCH_SHORTCUT_VALUES.delete(PASTE_OR_PLACE_SHORTCUT);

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

export const KEYBOARD_SHORTCUT_SECTIONS: ShortcutHelpSection[] = [
  {
    title: 'General',
    // Each shortcut is published in one section: the command palette's chord
    // lives with the palette's own keys and Project Hub's with the hub's, so
    // General keeps only what has no section of its own.
    rows: [
      { action: 'Open Ask', shortcut: SHORTCUTS.ask },
      { action: 'Preferences', shortcut: SHORTCUTS.preferences },
      { action: 'Keyboard shortcuts', shortcut: SHORTCUTS.keyboardShortcuts },
      // Not folded into the row above: that row is pinned to
      // `SHORTCUTS.keyboardShortcuts` byte-for-byte, and '? or F1' would break
      // the invariant that every published chord is a real record value.
      { action: 'Keyboard shortcuts (alternate)', shortcut: 'F1' },
      { action: 'Go to notifications, and back', shortcut: 'F8' },
      { action: 'Go to the menu bar', shortcut: 'F10' },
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
      { action: 'Zoom in or out with any tool while Space is held', shortcut: displayShortcut('Cmd+click / Alt+click') },
      { action: 'Move the layer with a paint or selection tool in hand', shortcut: displayShortcut('Cmd+drag') },
      { action: 'Copy the layer as you move it', shortcut: 'Alt+drag' },
      { action: 'Constrain move to axis', shortcut: 'Shift+drag' },
      { action: 'Nudge the layer, crop, selection or focused gradient handle', shortcut: 'Arrow keys' },
      { action: 'Nudge by 10 px', shortcut: 'Shift+Arrows' },
      { action: 'Apply a crop, transform, or path', shortcut: 'Enter' },
      // `useCanvasInteraction.ts` cancels a lasso and a magnetic-lasso trace on
      // Escape too; round 5 widened the Enter row above and left this one behind.
      { action: 'Cancel a crop, transform, path, or lasso', shortcut: 'Esc' },
      { action: 'Put the gradient handles away and keep the gradient', shortcut: 'Enter / Esc' },
      { action: 'Remove the last lasso point', shortcut: 'Delete / Backspace' },
      { action: 'Remove the focused gradient color stop', shortcut: 'Delete / Backspace' },
      { action: 'Delete the focused guide', shortcut: 'Delete / Backspace' },
      { action: 'Leave Zen mode', shortcut: 'Esc' },
      { action: 'Join to the last stroke with a straight line', shortcut: 'Shift+click' },
      { action: 'Set the clone or heal source', shortcut: 'Alt+click' },
      { action: 'Pick the other color (foreground or background)', shortcut: 'Alt+click' },
      { action: 'Pick a color while painting or filling', shortcut: 'Alt+click' },
      { action: 'Zoom out with the Zoom tool', shortcut: 'Alt+click' },
      { action: 'Bold or italic while typing text on the photo', shortcut: TEXT_STYLE_SHORTCUT },
      { action: 'Larger or smaller letters while typing', shortcut: TEXT_SIZE_SHORTCUT },
      { action: 'Room between the selected letters', shortcut: 'Alt+← / Alt+→' },
      { action: 'Room between the lines, with letters selected', shortcut: 'Alt+↑ / Alt+↓' },
      { action: 'Move the text you are typing', shortcut: TEXT_MOVE_SHORTCUT },
      { action: 'Zoom smoothly with the Zoom tool', shortcut: 'Alt+drag' },
      { action: 'Put the view back during a Zoom tool drag', shortcut: 'Esc' },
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
    title: 'Projects',
    rows: [
      { action: 'Open or close Projects', shortcut: SHORTCUTS.projectHub },
      { action: 'Find a project or photo', shortcut: '/' },
      { action: 'Move between sections', shortcut: 'Arrow keys' },
      { action: 'Jump to first or last section', shortcut: 'Home / End' },
      { action: 'Move through search results', shortcut: '↑ / ↓' },
      { action: 'Open search result', shortcut: 'Enter' },
      { action: 'Clear or close search', shortcut: 'Esc' },
    ],
  },
  {
    title: 'Document Tabs',
    // The focused tablist handles these bare keys in documentTabStripKeyboardAction;
    // no modifier chord or global editor shortcut is registered for them.
    rows: [
      { action: 'Switch to the previous or next document tab (wraps)', shortcut: '← / →' },
      { action: 'Switch to the first or last document tab', shortcut: 'Home / End' },
      { action: 'Move the focused document tab left or right', shortcut: 'Shift+← / Shift+→' },
      { action: 'Close the focused document tab', shortcut: 'Delete / Backspace' },
      { action: 'Open the focused document tab’s menu', shortcut: 'Shift+F10' },
    ],
  },
  {
    title: 'Search Commands',
    // Sourced from `COMMAND_PALETTE_SHORTCUT_HINTS` (commandPaletteShortcutHints.ts)
    // so the cheat sheet and the palette's key handler share one source of truth;
    // the palette footer no longer lists them, so this sheet is where they are found. Chord text is spelled for the platform here,
    // exactly as every SHORTCUTS entry is.
    rows: [
      { action: 'Open Search Commands', shortcut: SHORTCUTS.commandPalette },
      ...COMMAND_PALETTE_SHORTCUT_HINTS.map((hint) => ({
        action: hint.action,
        shortcut: shortcutDisplayLabel(hint.shortcut),
      })),
    ],
  },
  {
    title: 'Cull',
    // Sourced from `CULL_SHORTCUT_HINTS` (src/lib/shell/cullKeys.ts) so the cheat-sheet
    // and the overlay's own key model share one source of truth.
    rows: CULL_SHORTCUT_HINTS.map((hint) => ({ ...hint })),
  },
  {
    title: 'Ask',
    // Sourced from `ASK_SHORTCUT_HINTS` (src/lib/shell/askKeys.ts), the rows Ask's own handlers and Keys list read.
    // They act only with focus in Ask, its draft bar or the engine's result review, so `[`, `]` and `H` there are
    // not the brush and Hand keys. `/` reaches the request box from anywhere that takes no typing, and the Point and
    // Brush chords work from inside it.
    rows: ASK_SHORTCUT_HINTS.map((hint) => ({ action: hint.action, shortcut: shortcutDisplayLabel(hint.shortcut) })),
  },
  {
    title: 'File',
    rows: [
      { action: 'New canvas', shortcut: SHORTCUTS.newDocument },
      { action: 'Open file', shortcut: SHORTCUTS.open },
      { action: 'Save', shortcut: SHORTCUTS.save },
      { action: 'Save Project As', shortcut: SAVE_AS_SHORTCUT },
      { action: EXPORT_IMAGE_COPY.title, shortcut: SHORTCUTS.export },
      { action: 'Export alternate', shortcut: commandKeyLabel('editor.file.export-as')! },
      { action: 'Quick Export', shortcut: SHORTCUTS.quickExport },
      { action: 'Print', shortcut: SHORTCUTS.print },
    ],
  },
  {
    title: 'Edit',
    rows: [
      { action: 'Cut pixels', shortcut: SHORTCUTS.cut },
      { action: 'Copy selected area, or the chosen layers when nothing is selected', shortcut: SHORTCUTS.copy },
      { action: 'Copy adjustments', shortcut: SHORTCUTS.copyAdjustments },
      { action: 'Paste adjustments', shortcut: SHORTCUTS.pasteAdjustments },
      { action: 'Copy full editor report', shortcut: SHORTCUTS.copyEditorHandoffPack },
      { action: 'Paste or place photo', shortcut: PASTE_OR_PLACE_SHORTCUT },
      { action: 'Paste into the selection, as a mask', shortcut: commandKeyLabel('editor.edit.paste-into')! },
      { action: 'Clear selected pixels', shortcut: SHORTCUTS.clearSelection },
      { action: 'Fill selection or layer with foreground color', shortcut: SHORTCUTS.fillForeground },
      { action: 'Fill selection or layer with background color', shortcut: SHORTCUTS.fillBackground },
      { action: 'The same two fills, keeping what is transparent', shortcut: FILL_OPAQUE_SHORTCUT },
      { action: 'Fill with a color, black, white, gray or what is around', shortcut: SHORTCUTS.fill },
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
      { action: 'Black & White adjustment', shortcut: commandKeyLabel('editor.image.black-white')! },
      { action: 'Auto Levels', shortcut: commandKeyLabel('editor.image.auto-levels')! },
      { action: 'Auto Contrast', shortcut: commandKeyLabel('editor.image.auto-contrast')! },
      { action: 'Auto Color', shortcut: commandKeyLabel('editor.image.auto-color')! },
      { action: 'Content-Aware Scale', shortcut: commandKeyLabel('editor.image.content-aware-scale')! },
      { action: 'Lens Correction', shortcut: commandKeyLabel('editor.filter.lens-correction')! },
      { action: 'Repeat last filter with the same settings', shortcut: SHORTCUTS.repeatLastFilter },
    ],
  },
  {
    title: 'Select',
    rows: [
      { action: 'Select all', shortcut: SHORTCUTS.selectAll },
      { action: 'Select none (deselect)', shortcut: SHORTCUTS.selectNone },
      { action: 'Reselect the last selection', shortcut: SHORTCUTS.reselect },
      { action: 'Invert selection', shortcut: SHORTCUTS.selectInvert },
      { action: 'Quick mask', shortcut: SHORTCUTS.quickMask },
      { action: 'Feather the selection', shortcut: commandKeyLabel('editor.select.feather')! },
      { action: 'Refine the edge of the selection', shortcut: commandKeyLabel('editor.select.refine-edge')! },
      { action: 'Select the bright parts (luminosity)', shortcut: commandKeyLabel('editor.select.luminosity')! },
      { action: 'Select the outline of a shape', shortcut: commandKeyLabel('editor.layer.vector-path-to-selection')! },
      { action: 'Switch an active Marquee between rectangle and ellipse', shortcut: TOOL_SHORTCUTS.marquee },
      { action: 'Add to, subtract from or intersect a selection', shortcut: 'Shift+drag / Alt+drag / Shift+Alt+drag' },
      { action: 'Draw a marquee with equal sides, or from its center', shortcut: 'Shift+drag / Alt+drag' },
      { action: 'Move a marquee or lasso outline while drawing it', shortcut: 'Space+drag' },
      { action: 'Snap a Polygon Lasso edge to 45°', shortcut: 'Shift+click' },
      { action: 'View layer mask alone', shortcut: 'Alt+click mask' },
      { action: 'Enable or disable layer mask', shortcut: 'Shift+click mask' },
      { action: 'Mask to selection (replace / add / subtract / intersect)', shortcut: MASK_TO_SELECTION_SHORTCUT },
      { action: 'Layer alpha to selection (replace / add / subtract / intersect)', shortcut: LAYER_ALPHA_TO_SELECTION_SHORTCUT },
      { action: 'Copy mask to another layer', shortcut: 'Alt+drag mask' },
      { action: 'Duplicate a layer where you drop it', shortcut: 'Alt+drag layer' },
    ],
  },
  {
    title: 'Layer',
    rows: [
      { action: 'New layer', shortcut: SHORTCUTS.newLayer },
      { action: 'New layer without the dialog', shortcut: NEW_LAYER_NOW_SHORTCUT },
      { action: 'New layer via copy (duplicates the layer when nothing is selected)', shortcut: SHORTCUTS.duplicateLayer },
      { action: 'New layer via cut: moves the selected pixels to their own layer', shortcut: SHORTCUTS.layerViaCut },
      { action: 'Group selected layers', shortcut: SHORTCUTS.groupLayer },
      { action: 'Ungroup layer', shortcut: SHORTCUTS.ungroupLayer },
      { action: 'Move layer down', shortcut: SHORTCUTS.moveLayerDown },
      { action: 'Move layer up', shortcut: SHORTCUTS.moveLayerUp },
      { action: 'Move layer to bottom', shortcut: SHORTCUTS.moveLayerToBottom },
      { action: 'Move layer to top', shortcut: SHORTCUTS.moveLayerToTop },
      { action: 'Select layer below', shortcut: SHORTCUTS.selectLayerBelow },
      { action: 'Select layer above', shortcut: SHORTCUTS.selectLayerAbove },
      { action: 'Add the layer below or above to the selected ones', shortcut: 'Alt+Shift+[ / Alt+Shift+]' },
      { action: 'Select the bottom or top layer', shortcut: 'Alt+, / Alt+.' },
      { action: 'Lock or unlock the transparent pixels', shortcut: '/' },
      { action: 'Stamp the visible layers into a new one', shortcut: commandKeyLabel('editor.layer.stamp-visible')! },
      { action: 'Stamp the selected layers into a new one', shortcut: commandKeyLabel('editor.layer.stamp-selected')! },
      { action: 'Repeat the last Free Transform', shortcut: commandKeyLabel('editor.edit.transform-again')! },
      { action: 'Repeat the last Free Transform on a copy', shortcut: commandKeyLabel('editor.edit.transform-again-on-copy')! },
      { action: 'Create or release clipping mask', shortcut: SHORTCUTS.toggleClippingMask },
      { action: 'Clip a layer to the one below it, or release it', shortcut: 'Alt+click between rows' },
      { action: 'Expand or collapse every group', shortcut: 'Alt+click group arrow' },
      { action: 'Merge down', shortcut: SHORTCUTS.mergeDown },
      { action: 'Move through the layer list without selecting', shortcut: LAYER_FOCUS_ONLY_SHORTCUT },
      { action: 'Add or remove the focused layer from the selection', shortcut: 'Space' },
      { action: 'Open a group, or go to the focused layer’s controls', shortcut: '→' },
      { action: 'Close a group, or go to its parent group', shortcut: '←' },
      { action: 'Go back from a layer’s controls to its row', shortcut: 'Esc' },
      { action: 'Go from Search layers to the first match', shortcut: '↓' },
      { action: 'Make the first match in Search layers active', shortcut: 'Enter' },
      { action: 'Move through channels or history bookmarks', shortcut: '↑ / ↓' },
      { action: 'Open the focused layer’s menu', shortcut: 'Shift+F10' },
      { action: 'Rename focused layer', shortcut: 'F2 / Enter' },
      { action: 'Delete focused layer', shortcut: 'Delete / Backspace' },
      { action: 'Set layer or active paint tool opacity; two quick digits make 45%', shortcut: SHORTCUTS.opacity },
      { action: 'Select every layer', shortcut: ALL_LAYERS_SHORTCUT },
      { action: 'Next or previous layer blend mode', shortcut: 'Shift++ / Shift+-' },
      { action: 'Blend mode by its Photoshop letter: M Multiply, S Screen, O Overlay, N Normal', shortcut: 'Alt+Shift+M' },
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
      { action: 'Snap to guides', shortcut: commandKeyLabel('editor.view.toggle-snap-to-guides')! },
      { action: 'Show or hide the Layers panel', shortcut: 'F7' },
      { action: 'Show or hide the Color panel', shortcut: 'F6' },
      { action: 'Show or hide the outline of the selection', shortcut: SHORTCUTS.selectionEdges },
      { action: 'Compare Before and After', shortcut: SHORTCUTS.compareEffects },
      { action: 'Hold to see Before; with a mask targeted, show its overlay', shortcut: SHORTCUTS.peekBeforeEffects },
      { action: 'Hold to see Before for the selected adjustment only', shortcut: SHORTCUTS.peekBeforeSelectedEffect },
      { action: 'Two Up: another open document beside this one', shortcut: SHORTCUTS.twoUp },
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
    // The one place for a hand that knows Photoshop: keys a browser tab never hands over, and keys that differ here.
    title: 'Coming from Photoshop',
    rows: [
      { action: `Free Transform when the browser takes ${SHORTCUTS_IN_WORDS.transform}`, shortcut: 'V, then Shift with V' },
      { action: `Start a blank photo when the browser takes ${SHORTCUTS.newDocument}`, shortcut: '+ beside the tabs' },
      { action: `Close one photo; ${SHORTCUTS_IN_WORDS.close} closes the browser tab`, shortcut: '× on its tab' },
      { action: 'Hide the panels, as Tab does in Photoshop', shortcut: 'F, Zen mode' },
      { action: 'Paint a selection as a mask; Q alone is Quick Selection', shortcut: 'Shift with Q' },
      { action: 'Go on to the next tool in the same place in the rail', shortcut: 'Shift with its letter' },
    ],
  },
  {
    title: 'Brush and Color',
    rows: [
      { action: 'Brush size down', shortcut: SHORTCUTS.brushSizeDown },
      { action: 'Brush size up', shortcut: SHORTCUTS.brushSizeUp },
      { action: 'Brush hardness down', shortcut: SHORTCUTS.brushHardnessDown },
      { action: 'Brush hardness up', shortcut: SHORTCUTS.brushHardnessUp },
      { action: 'Brush tip, eraser tip or gradient before or after this one; with Shift the first or last', shortcut: ', / .' },
      { action: 'Set brush flow', shortcut: SHORTCUTS.brushFlow },
      { action: 'Resize the brush on the photo; drag up or down for hardness', shortcut: SHORTCUTS.brushAdjustDrag },
      { action: 'Size and hardness of the brush in hand', shortcut: 'Right-click' },
      { action: 'Fine crosshair in place of the brush ring', shortcut: 'Caps Lock' },
      { action: 'Swap colors', shortcut: SHORTCUTS.swapColors },
      { action: 'Reset colors', shortcut: SHORTCUTS.defaultColors },
    ],
  },
];

const hintRows = (hints: readonly ShortcutHint[]): ShortcutHelpRow[] => hints.map((hint) => ({
  action: hint.action,
  shortcut: shortcutDisplayLabel(hint.shortcut),
}));

const REGISTRY_SECTIONS: Readonly<Record<string, ShortcutHelpSection>> = {
  'Project photos': { title: 'Project photos', rows: hintRows(PROJECT_GRID_SHORTCUT_HINTS) },
  'Quick Look': { title: 'Quick Look', rows: hintRows(QUICK_LOOK_SHORTCUT_HINTS) },
  'Review photos': { title: 'Review photos', rows: hintRows(REVIEW_PHOTO_SHORTCUT_HINTS) },
  'Review inspector': { title: 'Review inspector', rows: hintRows(REVIEW_INSPECTOR_SHORTCUT_HINTS) },
};

const sectionTitled = (title: string): ShortcutHelpSection[] => {
  const section = REGISTRY_SECTIONS[title] ?? KEYBOARD_SHORTCUT_SECTIONS.find((candidate) => candidate.title === title);
  return section ? [section] : [];
};

/** The editor's sections as the sheet shows them: what a hand reaches for while editing first, moving around the app last. */
const EDITOR_SECTION_ORDER: readonly string[] = [
  'General', 'Edit', 'Tools', 'Brush and Color', 'Canvas and Pointer', 'View',
  'Layer', 'Select', 'Image', 'File', 'Coming from Photoshop', 'Document Tabs', 'Search Commands', 'Projects',
];

/** A second key for a command, printed beside the first instead of on a row of its own. */
const SECOND_KEY_ROWS: Readonly<Record<string, string>> = {
  'Keyboard shortcuts (alternate)': 'Keyboard shortcuts',
  'Redo alternate': 'Redo',
  'Export alternate': EXPORT_IMAGE_COPY.title,
};

function joinSecondKeys(section: ShortcutHelpSection): ShortcutHelpSection {
  const second = section.rows.filter((row) => row.action in SECOND_KEY_ROWS);
  if (second.length === 0) return section;
  return {
    ...section,
    rows: section.rows.filter((row) => !(row.action in SECOND_KEY_ROWS)).map((row) => {
      const alternate = second.find((candidate) => SECOND_KEY_ROWS[candidate.action] === row.action);
      return alternate ? { ...row, shortcut: `${row.shortcut} / ${alternate.shortcut}` } : row;
    }),
  };
}

const SCREEN_ONLY_TITLES = new Set(['Cull', 'Ask']);
const EVERYWHERE_TITLES = ['General', 'Search Commands'];

/**
 * The sections whose keys work on the given screen, first the screen's own and then what works everywhere.
 * The editor and Ask keep the whole editor map; the other screens list only their own keys, so a key that does
 * nothing there is never offered.
 */
export function shortcutSectionsForContext(context: ShortcutContext): ShortcutHelpSection[] {
  return sectionsForContext(context).map(joinSecondKeys);
}

function sectionsForContext(context: ShortcutContext): ShortcutHelpSection[] {
  const editorSections = KEYBOARD_SHORTCUT_SECTIONS
    .filter((section) => !SCREEN_ONLY_TITLES.has(section.title))
    .sort((a, b) => EDITOR_SECTION_ORDER.indexOf(a.title) - EDITOR_SECTION_ORDER.indexOf(b.title));
  switch (context) {
    case 'editor':
      // A bare `/` opens Ask here too. In the Hub it goes to the search field, so only the editor's row carries it.
      return editorSections.map((section) => (
        section.title === 'General'
          ? { ...section, rows: section.rows.map((row) => (row.shortcut === SHORTCUTS.ask ? { ...row, shortcut: `${row.shortcut} / /` } : row)) }
          : section
      ));
    case 'ask':
      // `Ask` already lists `Open Ask` at the top of its section, so drop the duplicate row from `General`.
      return [
        ...sectionTitled('Ask'),
        ...editorSections.map((section) => (
          section.title === 'General'
            ? { ...section, rows: section.rows.filter((row) => row.shortcut !== SHORTCUTS.ask) }
            : section
        )),
      ];
    case 'hub': {
      const hubSection = KEYBOARD_SHORTCUT_SECTIONS.find((candidate) => candidate.title === 'Projects');
      return [
        {
          title: 'Projects',
          rows: [
            { action: 'Open file', shortcut: SHORTCUTS.open },
            { action: 'New canvas', shortcut: SHORTCUTS.newDocument },
            ...(hubSection?.rows ?? []),
          ],
        },
        ...EVERYWHERE_TITLES.flatMap(sectionTitled),
      ];
    }
    case 'project':
      // On a project's page `/` finds a photo, so the Hub's own meaning for it is left out.
      return [...sectionTitled('Project photos'), ...sectionTitled('Cull'),
        ...sectionTitled('Projects').map((section) => ({ ...section, rows: section.rows.filter((row) => row.shortcut !== '/') })),
        ...EVERYWHERE_TITLES.flatMap(sectionTitled)];
    case 'quicklook':
      return sectionTitled('Quick Look');
    case 'review':
      // Review is a modal dialog, so the global keymap stands down: Search Commands, Ask and Preferences do nothing there.
      return [...sectionTitled('Review photos'), ...sectionTitled('Review inspector')];
  }
}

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
  'command palette': 'search commands',
  'project hub': 'projects',
  eyedropper: 'color picker',
  'new document': 'new canvas',
  handoff: 'full editor report',
  palette: 'search commands',
  deselect: 'select none',
  'default colors': 'reset colors',
  fullscreen: 'zen mode',
  'full screen': 'zen mode',
  help: 'keyboard shortcuts',
  'bigger brush': 'brush size up',
  'larger brush': 'brush size up',
  'smaller brush': 'brush size down',
  'softer brush': 'brush hardness down',
  'harder brush': 'brush hardness up',
  'make a copy': 'new layer via copy',
  '⌘': 'cmd',
  '⌃': 'ctrl',
  '⌥': 'alt',
  '⇧': 'shift',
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
  const typedQuery = query.trim().toLowerCase().replaceAll('colour', 'color');
  const normalizedQuery = SHORTCUT_SEARCH_ALIASES[typedQuery] ?? typedQuery;
  const queryChord = shortcutSearchChord(typedQuery);
  const primaryChord = queryChord === null ? null : shortcutSearchChord(typedQuery, true);

  if (!normalizedQuery) {
    return sections.map((section) => ({ ...section, rows: [...section.rows] }));
  }

  // One character is a key someone pressed or wants to know about: "b" is Brush, not every action with a b in it.
  if (Array.from(normalizedQuery).length === 1) {
    return keepRows(sections, (row) => shortcutRowHasKey(row, normalizedQuery));
  }

  const literal = sections
    .map((section) => {
      const sectionMatches = section.title.toLowerCase().includes(normalizedQuery);
      const rows = sectionMatches
        ? section.rows
        : section.rows.filter((row) => shortcutRowMatches(row, normalizedQuery, queryChord, primaryChord));

      return { ...section, rows: [...rows] };
    })
    .filter((section) => section.rows.length > 0);
  const words = normalizedQuery.split(/\s+/);
  if (literal.length > 0 || queryChord !== null || words.length < 2) return literal;

  // Nothing reads exactly like that, so take the words in any order: "size brush", "layer rename".
  return keepRows(sections, (row, section) => {
    const text = `${section.title} ${row.action} ${row.shortcut}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

function keepRows(
  sections: ShortcutHelpSection[],
  keep: (row: ShortcutHelpRow, section: ShortcutHelpSection) => boolean,
): ShortcutHelpSection[] {
  return sections
    .map((section) => ({ ...section, rows: section.rows.filter((row) => keep(row, section)) }))
    .filter((section) => section.rows.length > 0);
}

/** Whether one of the row's chords ends in this key: `z` finds Z and Cmd+Z, `3` finds 1–5, `+` finds Cmd++. */
function shortcutRowHasKey(row: ShortcutHelpRow, key: string): boolean {
  return row.shortcut.toLowerCase().split(' / ').flatMap((chord) => chord.split(/,\s+|\s+/)).some((chord) => {
    const last = chord.endsWith('++') ? '+' : chord.slice(chord.lastIndexOf('+', chord.length - 2) + 1);
    const range = /^(\d)–(\d)$/.exec(last);
    return range ? key >= range[1]! && key <= range[2]! : last === key;
  });
}

export function shortcutSearchEmptyState(query: string): ShortcutSearchEmptyState | null {
  const trimmed = query.trim();

  if (!trimmed) {
    return null;
  }

  return {
    actionLabel: 'Clear Search',
    body: 'No shortcuts match “' + trimmed + '”.',
    title: 'No matching shortcuts',
  };
}

function shortcutRowMatches(
  row: ShortcutHelpRow,
  normalizedQuery: string,
  queryChord: string | null,
  primaryChord: string | null,
): boolean {
  if (row.action.toLowerCase().includes(normalizedQuery)) return true;
  if (queryChord === null) return row.shortcut.toLowerCase().includes(normalizedQuery);

  const rowAliasesPrimary = PRIMARY_SEARCH_SHORTCUT_VALUES.has(row.shortcut);
  return row.shortcut.split(/\s+\/\s+/).some((chord) => {
    // A row can join a primary chord with one that is Ctrl on every platform (Redo), so each chord answers for itself.
    const aliasesPrimary = rowAliasesPrimary || PRIMARY_SEARCH_SHORTCUT_VALUES.has(chord);
    const expected = aliasesPrimary ? primaryChord : queryChord;
    return expected !== null
      && shortcutSearchChord(chord.replace(/ (?:mask|layer thumbnail)$/, ''), aliasesPrimary) === expected;
  });
}
