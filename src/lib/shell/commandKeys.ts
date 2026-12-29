import { shortcutDisplayLabel, shortcutPlatform } from './shortcutLabels';

/** Photoshop's key for Export As. A browser on the Mac closes all its windows on it, unless the page takes it. */
const EXPORT_AS_KEY = 'Alt+Shift+Cmd+W';

/**
 * Photoshop's keys for commands the menus already have. The key map runs the command by its id, with the menu's own
 * refusals, and the menu bar prints the key beside a row that has none.
 */
const COMMAND_KEYS: ReadonlyArray<readonly [id: string, keys: string]> = [
  ['editor.select.feather', 'Shift+F6'],
  ['editor.select.refine-edge', 'Alt+Cmd+R'],
  ['editor.select.luminosity', 'Alt+Cmd+2'],
  ['editor.image.auto-levels', 'Shift+Cmd+L'],
  ['editor.image.auto-contrast', 'Alt+Shift+Cmd+L'],
  ['editor.image.auto-color', 'Shift+Cmd+B'],
  ['editor.image.black-white', 'Alt+Shift+Cmd+B'],
  ['editor.image.content-aware-scale', 'Alt+Shift+Cmd+C'],
  ['editor.filter.lens-correction', 'Shift+Cmd+R'],
  ['editor.layer.stamp-visible', 'Alt+Shift+Cmd+E'],
  ['editor.layer.stamp-selected', 'Alt+Cmd+E'],
  ['editor.edit.paste-into', 'Alt+Shift+Cmd+V'],
  // Shift+Cmd+T opens the last closed tab in a browser, so the page never hears it.
  ['editor.edit.transform-again', 'Alt+Cmd+T'],
  ['editor.edit.transform-again-on-copy', 'Alt+Shift+Cmd+T'],
  ['editor.layer.vector-path-to-selection', 'Cmd+Enter'],
  ['editor.view.toggle-snap-to-guides', 'Shift+Cmd+;'],
  ['editor.window.toggle-layers-panel', 'F7'],
  ['editor.window.toggle-color-panel', 'F6'],
  ['editor.file.quick-export', "Shift+Cmd+'"],
  // Of two keys for one command, the first is the one shown.
  ['editor.file.save-project-as', 'Shift+Cmd+S'],
  ['editor.file.save-project-as', 'Alt+Cmd+S'],
  // Its row shows Shift+Cmd+E, the shorter one.
  ['editor.file.export-as', EXPORT_AS_KEY],
  ['tool:liquify', 'Shift+Cmd+X'],
  ['editor.view.actual-size', 'Alt+Cmd+0'],
];

/**
 * Commands whose menu row already prints its own shortcut (`SHORTCUTS.*`), routed through the menu
 * command runner so a disabled key reports the menu row's reason instead of staying silent.
 */
const MENU_SHORTCUT_COMMANDS: ReadonlyArray<readonly [id: string, keys: string]> = [
  ['editor.image.image-size', 'Alt+Cmd+I'],
  ['editor.image.canvas-size', 'Alt+Cmd+C'],
  ['editor.layer.create-clipping-mask', 'Alt+Cmd+G'],
  ['editor.layer.new-layer', 'Shift+Cmd+N'],
  ['editor.select.reselect', 'Shift+Cmd+D'],
  ['editor.select.invert', 'Shift+Cmd+I'],
  ['editor.layer.ungroup-layer', 'Shift+Cmd+G'],
  ['editor.image.desaturate', 'Shift+Cmd+U'],
  ['editor.file.print', 'Cmd+P'],
  ['editor.view.toggle-guides', 'Cmd+;'],
  ['editor.view.toggle-pixel-grid', "Cmd+'"],
  ['editor.filter.repeat-last-filter', 'Cmd+F'],
  ['editor.layer.layer-via-copy', 'Cmd+J'],
  ['editor.select.all', 'Cmd+A'],
  ['editor.image.levels', 'Cmd+L'],
  ['editor.image.curves', 'Cmd+M'],
  ['editor.image.hue-saturation', 'Cmd+U'],
  ['editor.image.color-balance', 'Cmd+B'],
  ['editor.image.invert', 'Cmd+I'],
  ['editor.view.toggle-selection-edges', 'Ctrl+H'],
  ['editor.layer.toggle-transparency-lock', '/'],
  ['editor.view.toggle-before-after-compare', 'Y'],
  ['editor.view.toggle-zen-mode', 'F'],
  ['editor.select.toggle-quick-mask', 'Shift+Q'],
];

/** The key a command's row prints, spelled for this platform. */
export function commandKeyLabel(id: string): string | undefined {
  const keys = COMMAND_KEYS.find(([command]) => command === id)?.[1];
  return keys && shortcutDisplayLabel(keys);
}

export const commandKeyLabels = (): string[] => COMMAND_KEYS.map(([, keys]) => shortcutDisplayLabel(keys));

const CODES: Readonly<Record<string, string>> = { "'": 'Quote', ';': 'Semicolon' };

type KeyPress = Pick<KeyboardEvent, 'altKey' | 'code' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'>;

/** Shift and Option change the character a key types, so a letter that is not one is read from the physical key. */
function pressed(event: KeyPress, key: string): boolean {
  if (/^[A-Z]$/.test(key)) return (/^[a-z]$/i.test(event.key) ? event.key.toUpperCase() : event.code.replace('Key', '')) === key;
  if (/^\d$/.test(key)) return event.code === `Digit${key}` || event.code === `Numpad${key}`;
  return event.key === key || (key in CODES && event.code === CODES[key]);
}

/** Whether this key press is `keys`, spelled as above. */
function isPressOf(event: KeyPress, keys: string): boolean {
  const parts = keys.split('+');
  const key = parts.pop()!;
  const primary = parts.includes('Ctrl')
    ? event.ctrlKey && !event.metaKey
    : parts.includes('Cmd') === (event.metaKey || event.ctrlKey);
  return primary && parts.includes('Alt') === event.altKey
    && parts.includes('Shift') === event.shiftKey && pressed(event, key);
}

/** The command this key press runs, or null. */
export function commandForKey(event: KeyPress): string | null {
  return (COMMAND_KEYS.find(([, keys]) => isPressOf(event, keys))
    ?? MENU_SHORTCUT_COMMANDS.find(([, keys]) => isPressOf(event, keys)))?.[0] ?? null;
}

export const isExportAsKey = (event: KeyPress): boolean => isPressOf(event, EXPORT_AS_KEY);

/** Save, Export, and going to another photo or the projects: these take the photo as it stands. */
const PHOTO_KEYS = [
  'Cmd+S', 'Shift+Cmd+S', 'Alt+Cmd+S', 'Alt+Shift+Cmd+S', 'Shift+Cmd+E', EXPORT_AS_KEY, "Shift+Cmd+'", 'Cmd+P', 'Cmd+O', 'Shift+Cmd+P',
];
const WINDOW_AND_VIEW_KEYS = [
  'Cmd+K', 'Cmd+/', 'Cmd+,', 'Cmd+N', 'Cmd+0', 'Alt+Cmd+0', 'Cmd+1', 'Cmd+=', 'Cmd+-', 'Cmd+R', 'Cmd+;', 'Shift+Cmd+;', "Cmd+'",
];

/**
 * The app's keys that also work while the cursor stands in a text field, as none of them writes text or changes the photo.
 * Every other key stays the field's, Undo and copying among them. `photo`: what was typed belongs in the photo first.
 *
 * On a Mac only with Command: Control and a letter move the cursor there. Elsewhere only without Alt, which types a
 * character together with Ctrl on many keyboards.
 */
export function keyWhileTyping(event: KeyPress): 'photo' | 'other' | null {
  if (!event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
    && (event.key === 'F6' || event.key === 'F7' || event.key === 'F10')) return 'other';
  if (shortcutPlatform() === 'mac' ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey || event.altKey) return null;
  if (PHOTO_KEYS.some(keys => isPressOf(event, keys))) return 'photo';
  return WINDOW_AND_VIEW_KEYS.some(keys => isPressOf(event, keys)) || (event.key === '+' && !event.altKey) ? 'other' : null;
}
