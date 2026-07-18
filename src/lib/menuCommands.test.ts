import { describe, expect, it } from 'vitest';

import {
  HUB_FILE_MENU_COMMAND_TITLES,
  isHubFileMenuCommandTitle,
  menuItemRequiresInput,
  stripMenuCommandTitle,
} from './menuCommands';

describe('stripMenuCommandTitle', () => {
  it('drops the checkmark prefix', () => {
    expect(stripMenuCommandTitle('✓ Snap to Guides')).toBe('Snap to Guides');
  });

  it('yields the same title for the Unicode ellipsis and the legacy ASCII form', () => {
    expect(stripMenuCommandTitle('New…')).toBe('New');
    expect(stripMenuCommandTitle('New...')).toBe('New');
    expect(stripMenuCommandTitle('Export for Web…')).toBe('Export for Web');
    expect(stripMenuCommandTitle('Export for Web...')).toBe('Export for Web');
  });

  it('leaves labels without a trailing ellipsis untouched', () => {
    expect(stripMenuCommandTitle('Save Project')).toBe('Save Project');
    expect(stripMenuCommandTitle('Copy to Clipboard')).toBe('Copy to Clipboard');
  });
});

describe('isHubFileMenuCommandTitle', () => {
  it('keeps only the four library-relevant File commands', () => {
    for (const title of HUB_FILE_MENU_COMMAND_TITLES) {
      expect(isHubFileMenuCommandTitle(title)).toBe(true);
    }
    expect(HUB_FILE_MENU_COMMAND_TITLES).toEqual(['New', 'Open', 'Open Recent', 'Open Folder']);
  });

  it('rejects every document-scoped File command', () => {
    for (const title of [
      'Close Document',
      'Place as Layer',
      'Try Sample',
      'Save Project',
      'Save Project As',
      'Quick Export PNG',
      'Export for Web',
      'Copy to Clipboard',
    ]) {
      expect(isHubFileMenuCommandTitle(title)).toBe(false);
    }
  });
});

describe('menuItemRequiresInput', () => {
  const dialogTitles = new Set(['Flatten Image', 'Clear History']);

  it('is true when the item carries the explicit opensDialog flag', () => {
    expect(menuItemRequiresInput(true, 'New', dialogTitles)).toBe(true);
  });

  it('is true for confirm-dialog titles even without the flag', () => {
    expect(menuItemRequiresInput(false, 'Flatten Image', dialogTitles)).toBe(true);
    expect(menuItemRequiresInput(undefined, 'Clear History', dialogTitles)).toBe(true);
  });

  it('is false for plain fire-and-forget commands', () => {
    expect(menuItemRequiresInput(false, 'Copy to Clipboard', dialogTitles)).toBe(false);
    expect(menuItemRequiresInput(undefined, 'Save Project', dialogTitles)).toBe(false);
  });
});
