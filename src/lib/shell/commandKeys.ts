import { shortcutDisplayLabel } from './shortcutLabels';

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
  ['editor.file.save-project-as', 'Alt+Cmd+S'],
  ['tool:liquify', 'Shift+Cmd+X'],
  ['editor.view.actual-size', 'Alt+Cmd+0'],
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

/** The command this key press runs, or null. */
export function commandForKey(event: KeyPress): string | null {
  const command = event.metaKey || event.ctrlKey;
  return COMMAND_KEYS.find(([, keys]) => {
    const parts = keys.split('+');
    const key = parts.pop()!;
    return parts.includes('Cmd') === command && parts.includes('Alt') === event.altKey && parts.includes('Shift') === event.shiftKey && pressed(event, key);
  })?.[0] ?? null;
}
