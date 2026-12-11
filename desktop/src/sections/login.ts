// The `login` section: whether the app opens when the person logs in to the Mac, so a scheduled run can
// start with no one at the keyboard. `login.get` only reads the system setting. `login.set` writes it and
// answers a person's click on the schedule dialog's checkbox only (the renderer's contract; nothing in
// automation, Ask or MCP calls it). The app opens hidden: a login launch never takes over the screen.

import type { DesktopSection, SectionContext } from '../ipcRouter';

export interface LoginItemApp {
  getLoginItemSettings(): { readonly openAtLogin: boolean };
  setLoginItemSettings(settings: { readonly openAtLogin: boolean; readonly openAsHidden: boolean }): void;
}

function electronApp(): LoginItemApp {
  // A runtime require keeps `electron` out of this bundle and out of module load in tests.
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- electron is external to the section bundle.
  return (require('electron') as typeof import('electron')).app;
}

export function createSection(_context: SectionContext, app?: LoginItemApp): DesktopSection {
  const target = app ?? electronApp();
  const read = (): { readonly openAtLogin: boolean } => ({ openAtLogin: target.getLoginItemSettings().openAtLogin === true });
  const write = ({ openAtLogin }: { readonly openAtLogin: boolean }): { readonly openAtLogin: boolean } => {
    target.setLoginItemSettings({ openAtLogin, openAsHidden: openAtLogin });
    return read();
  };
  return {
    handlers: {
      'login.get': read,
      'login.set': write,
    },
    // Reading the setting through the real app answers a boolean; the smoke never writes it.
    smoke: () => ({ readsSetting: typeof read().openAtLogin === 'boolean' }),
  };
}
