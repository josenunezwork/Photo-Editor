import { describe, expect, it } from 'vitest';

import {
  HUB_FILE_MENU_COMMAND_TITLES,
  HUB_VIEW_MENU_COMMAND_TITLES,
  HUB_WINDOW_MENU_COMMAND_TITLES,
  hubMenuRows,
  hubPaletteCommandAvailability,
  isHubMenuCommandTitle,
  menuItemRequiresInput,
  stripMenuCommandTitle,
} from './menuCommands';
import { menuCommandsCopy } from './menuCommandsCopy';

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

describe('isHubMenuCommandTitle', () => {
  it('keeps the library-relevant File commands', () => {
    for (const title of HUB_FILE_MENU_COMMAND_TITLES) {
      expect(isHubMenuCommandTitle('File', title)).toBe(true);
    }
    expect(HUB_FILE_MENU_COMMAND_TITLES).toEqual(['New Project', 'Import Folder', 'New', 'Open', 'Open Recent', 'Review Recovery Copies', 'Open Folder in Tabs', 'Prepare Image Sizes', 'Make Marketplace-Ready Images', 'Brand Kits']);
  });

  it('keeps Appearance in View on the Hub and rejects document-scoped View items', () => {
    expect(isHubMenuCommandTitle('View', 'Appearance')).toBe(true);
    expect(isHubMenuCommandTitle('View', 'Zoom In')).toBe(false);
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
      expect(isHubMenuCommandTitle('File', title)).toBe(false);
    }
  });
});

describe('hubPaletteCommandAvailability', () => {
  it.each([false, true])('allows Edit → Preferences on the Hub with hasDocument=%s', (hasDocument) => {
    expect(hubPaletteCommandAvailability({
      enabled: true,
      group: 'Edit',
      title: stripMenuCommandTitle('Preferences…'),
    }, true, hasDocument)).toEqual({ enabled: true });
  });

  it('keeps visible Hub actions and the idempotent Hub route available', () => {
    expect(hubPaletteCommandAvailability({ enabled: true, group: 'File', title: 'Open' }, true)).toEqual({ enabled: true });
    expect(hubPaletteCommandAvailability({ enabled: true, group: 'File', title: 'Review Recovery Copies' }, true, false)).toEqual({ enabled: true });
    expect(hubPaletteCommandAvailability({ enabled: true, group: 'File', title: 'Review Recovery Copies' }, true, true)).toEqual({ enabled: true });
    expect(hubPaletteCommandAvailability({ enabled: true, group: 'Help', title: 'Keyboard Shortcuts' }, true)).toEqual({ enabled: true });
    for (const title of ['Try Sample', 'Try Sample: Editable Type', 'Try Sample: Live Stack', 'Try Sample: Handoff']) {
      expect(hubPaletteCommandAvailability({ enabled: true, group: 'File', title }, true, false)).toEqual({ enabled: true });
      expect(hubPaletteCommandAvailability({ enabled: true, group: 'File', title }, true, true)).toEqual({ enabled: true });
    }
    expect(hubPaletteCommandAvailability({ enabled: true, group: 'Edit', title: 'Paste Photo' }, true, false)).toEqual({ enabled: true });
    expect(hubPaletteCommandAvailability({ enabled: true, group: 'Edit', title: 'Paste Photo' }, true, true)).toEqual({ enabled: true });
    for (const title of HUB_VIEW_MENU_COMMAND_TITLES) {
      expect(hubPaletteCommandAvailability({ enabled: true, group: 'View', title }, true)).toEqual({ enabled: true });
    }
    for (const title of ['Switch to Dark Theme', 'Switch to Light Theme', 'System', 'Light', 'Dark']) {
      expect(hubPaletteCommandAvailability({ enabled: true, group: 'View', title }, true, false)).toEqual({ enabled: true });
    }
    for (const title of HUB_WINDOW_MENU_COMMAND_TITLES) {
      expect(hubPaletteCommandAvailability({ enabled: true, group: 'Window', title }, true)).toEqual({ enabled: true });
    }
    expect(hubPaletteCommandAvailability({ enabled: true, group: 'Window', title: 'Ask' }, true, false)).toEqual({ enabled: true });
  });

  it('preserves a normal precondition reason for an otherwise Hub-safe action', () => {
    expect(hubPaletteCommandAvailability({
      disabledReason: 'No recent files',
      enabled: false,
      group: 'File',
      title: 'Open Recent',
    }, true)).toEqual({ disabledReason: 'No recent files', enabled: false });
  });

  it('holds otherwise runnable editor commands with context-aware guidance', () => {
    for (const command of [
      { enabled: true, group: 'Edit', title: 'Undo' },
      { enabled: true, group: 'Edit', title: 'Paste / Place Image' },
      { enabled: true, group: 'Tools', title: 'Preferences' },
      { enabled: true, group: 'Window', title: 'Focus Layers Panel' },
      { enabled: true, group: 'Tools', title: 'Brush' },
      { enabled: true, group: 'Tool Options', title: 'Color Picker: Point Sample' },
      { enabled: true, group: 'Presets', title: 'Vivid' },
      { enabled: true, group: 'File', title: 'Close Document' },
    ]) {
      expect(hubPaletteCommandAvailability(command, true, true)).toEqual({
        disabledReason: menuCommandsCopy.returnToEditor,
        enabled: false,
      });
      expect(hubPaletteCommandAvailability(command, true, false)).toEqual({
        disabledReason: menuCommandsCopy.openOrCreateDocument,
        enabled: false,
      });
    }
  });

  it('keeps intrinsic unavailable reasons while the Hub is open', () => {
    const unavailable = {
      disabledReason: 'Select an unlocked raster layer first',
      enabled: false,
      group: 'Layer',
      title: 'Delete Layer',
    };

    expect(hubPaletteCommandAvailability(unavailable, true, true)).toEqual({
      disabledReason: unavailable.disabledReason,
      enabled: false,
    });
    expect(hubPaletteCommandAvailability(unavailable, true, false)).toEqual({
      disabledReason: unavailable.disabledReason,
      enabled: false,
    });
  });

  it('leaves every command unchanged when the editor is visible', () => {
    expect(hubPaletteCommandAvailability({
      disabledReason: 'Select a layer first',
      enabled: false,
      group: 'Layer',
      title: 'Delete Layer',
    }, false)).toEqual({ disabledReason: 'Select a layer first', enabled: false });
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

describe('hubMenuRows', () => {
  const row = (label: string) => ({ label });
  const title = (item: { label: string }) => stripMenuCommandTitle(item.label);
  const rule = row('-');

  it('puts one rule after the hub actions in File and drops the editor rows and their rules', () => {
    const file = ['New Project…', 'Import Folder…', 'New…', '-', 'Close Document', 'Open Folder in Tabs…', '-', 'Prepare Image Sizes…'].map(row);
    expect(hubMenuRows('File', file, title, rule).map(item => item.label))
      .toEqual(['New Project…', 'Import Folder…', '-', 'New…', 'Open Folder in Tabs…', 'Prepare Image Sizes…']);
  });

  it('opens Edit with the project page’s Undo and Redo and one rule, and never lets the document’s Undo through', () => {
    const edit = ['Undo Project Change', 'Redo Project Change', 'Command Palette…', '-', 'Undo', 'Undo Rating', 'Redo', 'Preferences…'].map(row);
    expect(hubMenuRows('Edit', edit, title, rule).map(item => item.label)).toEqual(['Undo Project Change', 'Redo Project Change', '-', 'Preferences…']);
    expect(hubMenuRows('Edit', edit.slice(2), title, rule).map(item => item.label)).toEqual(['Preferences…']);
  });

  it('adds no rule when File has no hub actions, and keeps Help as it was', () => {
    expect(hubMenuRows('File', ['New…', '-', 'Open…'].map(row), title, rule).map(item => item.label)).toEqual(['New…', 'Open…']);
    expect(hubMenuRows('Help', ['Keyboard Shortcuts', '-', 'About'].map(row), title, rule).map(item => item.label)).toEqual(['Keyboard Shortcuts', '-', 'About']);
  });
});
