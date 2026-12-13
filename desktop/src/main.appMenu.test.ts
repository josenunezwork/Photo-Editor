import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    enableSandbox: vi.fn(), commandLine: { appendSwitch: vi.fn() }, getPath: () => '/tmp/none', setPath: vi.fn(),
    requestSingleInstanceLock: () => false, quit: vi.fn(), on: vi.fn(),
  },
  protocol: { registerSchemesAsPrivileged: vi.fn() },
  BrowserWindow: {}, ipcMain: {}, session: {}, shell: {}, Menu: {},
}));

import { OPEN_SETTINGS_EVENT as PAGE_EVENT } from '../../src/ui/dialogs/accounts/settingsEntry';
import { APP_MENU_NAME, OPEN_SETTINGS_EVENT, appMenuTemplate, openSettingsScript } from './main';

type Item = { label?: string; role?: string; accelerator?: string; click?: () => void; submenu?: Item[] };

describe('macOS app menu', () => {
  it('names the app GIMPshop and has Settings… on Cmd+, that opens Accounts', () => {
    const open = vi.fn();
    const [appMenu, ...rest] = appMenuTemplate(open) as Item[];
    expect(APP_MENU_NAME).toBe('GIMPshop');
    expect(appMenu.label).toBe('GIMPshop');
    const labels = (appMenu.submenu ?? []).map(item => item.label).filter(Boolean);
    expect(labels).toEqual(['About GIMPshop', 'Settings…', 'Hide GIMPshop', 'Quit GIMPshop']);
    const settings = appMenu.submenu?.find(item => item.label === 'Settings…');
    expect(settings?.accelerator).toBe('CmdOrCtrl+,');
    settings?.click?.();
    expect(open).toHaveBeenCalledTimes(1);
    // Copy, paste and undo in text fields stay.
    expect(rest.map(item => item.role)).toEqual(['fileMenu', 'editMenu', 'viewMenu', 'windowMenu']);
  });

  it('the page hears the same event the menu sends', () => {
    expect(OPEN_SETTINGS_EVENT).toBe(PAGE_EVENT);
    expect(openSettingsScript()).toBe(`window.dispatchEvent(new Event('${PAGE_EVENT}')); true`);
  });
});
