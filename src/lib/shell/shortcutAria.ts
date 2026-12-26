import { SHORTCUTS, TOOL_SHORTCUTS, shortcutDisplayLabel } from './shortcutLabels';

// The accessible spelling of a chord (`aria-keyshortcuts`). `keymap.ts` re-exports the public names.

const PRIMARY_SHORTCUT_KEYS = [
  'commandPalette',
  'ask',
  'preferences',
  'newDocument',
  'open',
  'save',
  'export',
  'print',
  'copyEditorHandoffPack',
  'copyAdjustments',
  'pasteAdjustments',
  'cut',
  'copy',
  'undo',
  'redo',
  'selectAll',
  'selectNone',
  'reselect',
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
  'repeatLastFilter',
  'fit',
  'actualSize',
  'zoomIn',
  'zoomOut',
  'showRulers',
  'showGuides',
  'showPixelGrid',
] as const satisfies ReadonlyArray<keyof typeof SHORTCUTS>;

export const PASTE_OR_PLACE_SHORTCUT = shortcutDisplayLabel('Cmd+V');

export const PRIMARY_SHORTCUT_VALUES = new Set<string>([
  ...PRIMARY_SHORTCUT_KEYS.map((key) => SHORTCUTS[key]),
  TOOL_SHORTCUTS.transform,
  PASTE_OR_PLACE_SHORTCUT,
]);

const ARIA_KEY_MODIFIERS: Record<string, string> = {
  Cmd: 'Meta',
  Ctrl: 'Control',
  Option: 'Alt',
};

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
