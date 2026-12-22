import { describe, expect, it, vi } from 'vitest';

import type { PaletteCommand } from './commandPaletteCore';
import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';

import {
  COMMAND_PALETTE_DISPLAY_TITLES,
  COMMAND_PALETTE_SHORTCUT_HINTS,
  commandPaletteDisplayTitle,
  commandPaletteFavoriteCommandAriaLabel,
  commandPaletteFooterHintLabel,
  commandPaletteHiddenReasonLine,
  commandPaletteSharedNeed,
} from './commandPaletteCopy';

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
      .toBe('Run pinned command Delete Layer, Layer, shortcut Cmd+Backspace');
  });

  it('explains unavailable favorites without a redundant fallback phrase', () => {
    expect(commandPaletteFavoriteCommandAriaLabel(command({
      disabledReason: 'Select an unlocked raster layer first',
      enabled: false,
    }))).toBe('Pinned command Delete Layer, Layer, unavailable: Select an unlocked raster layer first');
    expect(commandPaletteFavoriteCommandAriaLabel(command({ enabled: false })))
      .toBe('Pinned command Delete Layer, Layer, unavailable');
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

describe('commandPaletteDisplayTitle', () => {
  it.each([
    ['Adaptive Equalize (CLAHE)', 'Local Contrast'],
    ['Total Variation Denoise', 'Flatten Noise'],
    ['Copy Editor Handoff Pack', 'Copy Full Editor Report'],
    ['Rotate Layer 90° CCW', 'Rotate Layer 90° Left'],
    ['Try Sample: Handoff', 'Try Sample: Text as Code'],
  ])('prints the menu words for %s', (title, shown) => {
    expect(commandPaletteDisplayTitle({ title })).toBe(shown);
  });

  it('keeps the registered title where the plain words only read right inside their submenu', () => {
    expect(commandPaletteDisplayTitle({ title: 'Label: Red' })).toBe('Label: Red');
    expect(commandPaletteDisplayTitle({ title: 'New Curves Adjustment Layer' })).toBe('New Curves Adjustment Layer');
  });

  it('never prints another catalogue command\'s title, and every renamed title is a catalogue title', () => {
    const catalogue = new Set(PINNED_EDITOR_COMMANDS.map((entry) => entry.title));
    for (const [registered, shown] of Object.entries(COMMAND_PALETTE_DISPLAY_TITLES)) {
      expect(catalogue.has(shown), shown).toBe(false);
      expect(shown).not.toMatch(/…$/u);
      expect(registered).not.toMatch(/…$/u);
    }
    expect(catalogue.has('Adaptive Equalize (CLAHE)')).toBe(true);
  });
});

describe('commandPaletteHiddenReasonLine', () => {
  it('counts the rows left out and names the shared reason', () => {
    expect(commandPaletteHiddenReasonLine(450, menuCommandsCopy.openOrCreateDocument)).toBe('450 more commands need an open document. Type to find one.');
    expect(commandPaletteHiddenReasonLine(1, menuCommandsCopy.openOrCreateDocument)).toBe('1 more command needs an open document. Type to find one.');
    expect(commandPaletteHiddenReasonLine(12, menuCommandsCopy.returnToEditor)).toBe('12 more commands work in the editor. Type to find one.');
  });
});

describe('commandPaletteSharedNeed', () => {
  it.each([
    menuCommandsCopy.openOrCreateDocument,
    'Open or create a document before merging layers',
    'Open or create a document to select an object',
    'Open a document before configuring export dimensions.',
  ])('reads "%s" as waiting on a document', (reason) => {
    expect(commandPaletteSharedNeed(reason)).toBe('document');
  });

  it('tells the editor reason apart and leaves a layer or selection reason to its own row', () => {
    expect(commandPaletteSharedNeed(menuCommandsCopy.returnToEditor)).toBe('editor');
    expect(commandPaletteSharedNeed('Select a layer first')).toBeNull();
    expect(commandPaletteSharedNeed('Close a document before opening another.')).toBeNull();
    expect(commandPaletteSharedNeed(null)).toBeNull();
  });
});
