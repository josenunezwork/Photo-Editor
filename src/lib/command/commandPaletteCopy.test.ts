import { describe, expect, it, vi } from 'vitest';

import type { PaletteCommand } from './commandPaletteCore';
import { COMMAND_PALETTE_SHORTCUT_HINTS, commandPaletteFavoriteCommandAriaLabel, commandPaletteFooterHintLabel } from './commandPaletteCopy';

function command(overrides: Partial<PaletteCommand> = {}): PaletteCommand {
  return {
    enabled: true,
    group: 'Layer',
    id: 'layer.delete',
    run: vi.fn(),
    title: 'Delete Layer',
    ...overrides,
  };
}

describe('commandPaletteFavoriteCommandAriaLabel', () => {
  it('keeps the visible command context in a runnable favorite label', () => {
    expect(commandPaletteFavoriteCommandAriaLabel(command({ shortcut: 'Cmd+Backspace' })))
      .toBe('Run favorite command Delete Layer, Layer, shortcut Cmd+Backspace');
  });

  it('explains unavailable favorites without a redundant fallback phrase', () => {
    expect(commandPaletteFavoriteCommandAriaLabel(command({
      disabledReason: 'Select an unlocked raster layer first',
      enabled: false,
    }))).toBe('Favorite command Delete Layer, Layer, unavailable: Select an unlocked raster layer first');
    expect(commandPaletteFavoriteCommandAriaLabel(command({ enabled: false })))
      .toBe('Favorite command Delete Layer, Layer, unavailable');
  });
});

describe('commandPaletteFooterHintLabel', () => {
  const footers = COMMAND_PALETTE_SHORTCUT_HINTS.map((hint) => hint.footer);

  it('spells the footer chords with Mac glyphs on a Mac', () => {
    expect(footers.map((footer) => commandPaletteFooterHintLabel(footer, 'MacIntel'))).toEqual([
      '↑↓ move', 'Enter run', '⌥S pin', '⌘Home/End jump', 'Esc close',
    ]);
  });

  it('spells the footer chords in words elsewhere', () => {
    expect(footers.map((footer) => commandPaletteFooterHintLabel(footer, 'Win32'))).toEqual([
      '↑↓ move', 'Enter run', 'Alt+S pin', 'Ctrl+Home/End jump', 'Esc close',
    ]);
  });
});
