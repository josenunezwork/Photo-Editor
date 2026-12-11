import { describe, expect, it, vi } from 'vitest';

import { createSection, type LoginItemApp } from './login';
import type { SectionContext } from '../ipcRouter';

const context = {} as SectionContext;

function setup(initial = false) {
  let openAtLogin = initial;
  const app: LoginItemApp = {
    getLoginItemSettings: vi.fn(() => ({ openAtLogin })),
    setLoginItemSettings: vi.fn((settings) => { openAtLogin = settings.openAtLogin; }),
  };
  const section = createSection(context, app);
  const get = () => (section.handlers['login.get'] as unknown as () => { openAtLogin: boolean })();
  const set = (next: boolean) => (section.handlers['login.set'] as unknown as (r: { openAtLogin: boolean }) => { openAtLogin: boolean })({ openAtLogin: next });
  return { app, section, get, set };
}

describe('login section', () => {
  it('reads the system setting without writing it', () => {
    const { app, get } = setup(true);
    expect(get()).toEqual({ openAtLogin: true });
    expect(app.setLoginItemSettings).not.toHaveBeenCalled();
  });

  it('turns it on opening hidden, and answers the setting the system now holds', () => {
    const { app, set } = setup(false);
    expect(set(true)).toEqual({ openAtLogin: true });
    expect(app.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true, openAsHidden: true });
  });

  it('turns it off and no longer asks for a hidden start', () => {
    const { app, set } = setup(true);
    expect(set(false)).toEqual({ openAtLogin: false });
    expect(app.setLoginItemSettings).toHaveBeenLastCalledWith({ openAtLogin: false, openAsHidden: false });
  });

  it('reports what the system holds, not what was asked, when the system refuses', () => {
    const { app, set } = setup(false);
    vi.mocked(app.setLoginItemSettings).mockImplementation(() => undefined);
    expect(set(true)).toEqual({ openAtLogin: false });
  });

  it('offers only the two login channels and a smoke that never writes', () => {
    const { app, section } = setup();
    expect(Object.keys(section.handlers).sort()).toEqual(['login.get', 'login.set']);
    expect(section.smoke?.()).toEqual({ readsSetting: true });
    expect(app.setLoginItemSettings).not.toHaveBeenCalled();
  });
});
