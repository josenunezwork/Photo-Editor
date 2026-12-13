import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    enableSandbox: vi.fn(), commandLine: { appendSwitch: vi.fn() }, getPath: () => '/tmp/none', setPath: vi.fn(),
    requestSingleInstanceLock: () => false, quit: vi.fn(), on: vi.fn(),
  },
  protocol: { registerSchemesAsPrivileged: vi.fn() },
  BrowserWindow: {}, ipcMain: {}, session: {}, shell: {}, Menu: {},
}));

import { APP_MENU_NAME, OPEN_SETTINGS_EVENT, appMenuTemplate, openSettingsScript } from './main';

// Literal copy of OPEN_SETTINGS_EVENT in src/ui/dialogs/accounts/settingsEntry.ts (desktop/ may not import src/).
const PAGE_EVENT = 'gimpshop-open-settings';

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
    expect(rest.map(item => item.role ?? item.label)).toEqual(['fileMenu', 'editMenu', 'View', 'windowMenu']);
  });

  it('the packaged View menu has only Enter Full Screen: no Reload, no developer tools, no zoom', () => {
    const view = (appMenuTemplate(vi.fn(), true) as Item[]).find(item => item.label === 'View');
    expect(view?.role).toBeUndefined();
    expect((view?.submenu ?? []).map(item => item.role)).toEqual(['togglefullscreen']);
  });

  it('an unpackaged View menu adds Reload and the developer tools, still no zoom roles', () => {
    const view = (appMenuTemplate(vi.fn(), false) as Item[]).find(item => item.label === 'View');
    const roles = (view?.submenu ?? []).map(item => item.role).filter(Boolean);
    expect(roles).toEqual(['reload', 'toggleDevTools', 'togglefullscreen']);
    for (const zoom of ['zoomIn', 'zoomOut', 'resetZoom']) expect(roles).not.toContain(zoom);
  });

  it('the page hears the same event the menu sends', () => {
    expect(OPEN_SETTINGS_EVENT).toBe(PAGE_EVENT);
    expect(openSettingsScript()).toBe(`window.dispatchEvent(new Event('${PAGE_EVENT}')); true`);
  });
});
