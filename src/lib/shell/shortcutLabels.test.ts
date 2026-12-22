import { describe, expect, it } from 'vitest';

import { SHORTCUTS, shortcutGestureLabel, shortcutGlyphLabel } from './shortcutLabels';

const MAC = 'MacIntel';
const WINDOWS = 'Win32';

describe('shortcutGlyphLabel', () => {

  it('leaves gestures, bare keys and prose untouched on both platforms', () => {
    for (const platform of [MAC, WINDOWS]) {
      expect(shortcutGlyphLabel('Alt+click', platform)).toBe('Alt+click');
      expect(shortcutGlyphLabel('Shift+click mask', platform)).toBe('Shift+click mask');
      expect(shortcutGlyphLabel('?', platform)).toBe('?');
      expect(shortcutGlyphLabel('1–9, 0', platform)).toBe('1–9, 0');
      expect(shortcutGlyphLabel('⌘Z', platform)).toBe('⌘Z');
    }
    expect(shortcutGlyphLabel('Alt+Delete / Alt+Backspace', MAC)).toBe('⌥Delete / ⌥Backspace');
    expect(shortcutGlyphLabel('Shift+Cmd+[ / Cmd+]', WINDOWS)).toBe('Ctrl+Shift+[ / Ctrl+]');
  });

  it('normalizes Arrows chords on Mac and non-Mac platforms', () => {
    expect(shortcutGlyphLabel('Shift+Arrows', MAC)).toBe('⇧Arrows');
    expect(shortcutGlyphLabel('Shift+Arrows', WINDOWS)).toBe('Shift+Arrows');
    expect(shortcutGlyphLabel('Shift+Cmd+Arrows', MAC)).toBe('⇧⌘Arrows');
    expect(shortcutGlyphLabel('Shift+Cmd+Arrows', WINDOWS)).toBe('Ctrl+Shift+Arrows');
    expect(shortcutGlyphLabel('Arrows', MAC)).toBe('Arrows');
    expect(shortcutGlyphLabel('Arrows', WINDOWS)).toBe('Arrows');
    expect(shortcutGlyphLabel('Shift+Arrows nudge', MAC)).toBe('Shift+Arrows nudge');
    expect(shortcutGlyphLabel('Shift+Arrows nudge', WINDOWS)).toBe('Shift+Arrows nudge');
  });

  it('publishes one plain shortcut per command, never a pair of alternatives', () => {
    // The palette and its favorites read `shortcut ` + this string aloud.
    const pairs = Object.entries(SHORTCUTS).filter(([, shortcut]) => shortcut.includes(' / '));
    expect(pairs).toEqual([]);
    expect(SHORTCUTS.fillBackground).toBe('Cmd+Backspace');
    expect(SHORTCUTS.fillForeground).toBe('Alt+Backspace');
  });

  it('gives every published chord one modifier order per platform', () => {
    for (const shortcut of Object.values(SHORTCUTS)) {
      const other = shortcutGlyphLabel(shortcut, WINDOWS);
      for (const chord of other.split(' / ')) {
        const mods = chord.split('+').slice(0, -1).filter((mod) => ['Ctrl', 'Alt', 'Shift'].includes(mod));
        expect([...mods].sort((a, b) => ['Ctrl', 'Alt', 'Shift'].indexOf(a) - ['Ctrl', 'Alt', 'Shift'].indexOf(b))).toEqual(mods);
      }
      expect(shortcutGlyphLabel(shortcut, MAC)).not.toMatch(/\bCmd\+/);
    }
  });
});

describe('shortcutGestureLabel', () => {

  it('leaves other platforms and non-gestures unchanged', () => {
    expect(shortcutGestureLabel('Alt+click mask', WINDOWS)).toBe('Alt+click mask');
    expect(shortcutGestureLabel('Ctrl+Shift+click mask', WINDOWS)).toBe('Ctrl+Shift+click mask');
    expect(shortcutGestureLabel('Alt+S', MAC)).toBe('Alt+S');
    expect(shortcutGestureLabel('Shift+Hello+click', MAC)).toBe('Shift+Hello+click');
  });
});
