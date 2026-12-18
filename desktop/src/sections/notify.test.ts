import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const notices = [] as Array<{ options: { title: string; body: string }; handlers: Record<string, () => void>; show: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }>;
  const trays = [] as Array<{ title: string; menu: unknown; destroyed: boolean; setTitle(t: string): void; setToolTip(t: string): void; setContextMenu(m: unknown): void; destroy(): void }>;
  return {
    notices,
    trays,
    quit: { calls: 0 },
    badge: [] as string[],
    supported: { value: true },
  };
});

vi.mock('electron', () => {
  class Notification {
    static isSupported() { return mocks.supported.value; }
    readonly handlers: Record<string, () => void> = {};
    readonly show = vi.fn();
    readonly close = vi.fn();
    constructor(readonly options: { title: string; body: string }) { mocks.notices.push(this); }
    on(event: string, handler: () => void) { this.handlers[event] = handler; return this; }
  }
  class Tray {
    title = '';
    menu: unknown = null;
    destroyed = false;
    constructor() { mocks.trays.push(this); }
    setTitle(title: string) { this.title = title; }
    setToolTip() { /* not pinned */ }
    setContextMenu(menu: unknown) { this.menu = menu; }
    destroy() { this.destroyed = true; }
  }
  return {
    app: { dock: { setBadge: (text: string) => { mocks.badge.push(text); } }, quit: () => { mocks.quit.calls += 1; } },
    Menu: { buildFromTemplate: (template: unknown) => template },
    nativeImage: { createEmpty: () => ({}) },
    Notification,
    Tray,
  };
});

import { badgeText, createSection, progressLabel, trayTitle } from './notify';
import type { SectionContext } from '../ipcRouter';

function setup() {
  const closedHandlers = [] as Array<() => void>;
  const window = {
    isDestroyed: () => false,
    isMinimized: vi.fn(() => true),
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    once: (_event: string, fn: () => void) => { closedHandlers.push(fn); },
  };
  const emit = vi.fn();
  const context = { getWindow: () => window, emit } as unknown as SectionContext;
  const section = createSection(context);
  const show = (r: { title: string; body: string; tag: string }) => (section.handlers['notify.show'] as unknown as (r: unknown) => null)(r);
  const progress = (r: { done: number; total: number; held: number } | null) => (section.handlers['notify.progress'] as unknown as (r: unknown) => null)(r);
  return { section, window, emit, show, progress, closeWindow: () => closedHandlers.forEach((fn) => fn()) };
}

beforeEach(() => {
  mocks.notices.length = 0;
  mocks.trays.length = 0;
  mocks.badge.length = 0;
  mocks.supported.value = true;
});

describe('notify section: notices', () => {
  it('shows an Electron notification, and a click focuses the window and emits the tag', () => {
    const { show, window, emit } = setup();
    show({ title: 'Your run finished', body: '10 ready.', tag: 'gimpshop-run-a' });
    expect(mocks.notices).toHaveLength(1);
    expect(mocks.notices[0]!.options).toEqual({ title: 'Your run finished', body: '10 ready.' });
    expect(mocks.notices[0]!.show).toHaveBeenCalledTimes(1);
    mocks.notices[0]!.handlers.click!();
    expect(window.restore).toHaveBeenCalledTimes(1);
    expect(window.show).toHaveBeenCalledTimes(1);
    expect(window.focus).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith('notify.clicked', { tag: 'gimpshop-run-a' });
  });

  it('replaces a notice with the same tag', () => {
    const { show } = setup();
    show({ title: 'a', body: '', tag: 't1' });
    show({ title: 'b', body: '', tag: 't1' });
    expect(mocks.notices[0]!.close).toHaveBeenCalledTimes(1);
    expect(mocks.notices[1]!.close).not.toHaveBeenCalled();
  });

  it('does nothing where notifications are unsupported', () => {
    mocks.supported.value = false;
    const { show } = setup();
    expect(show({ title: 'a', body: '', tag: 't1' })).toBeNull();
    expect(mocks.notices).toHaveLength(0);
  });
});

describe('notify section: progress', () => {
  it('shows the remaining count, or the held count when any are held', () => {
    expect(badgeText({ done: 12, total: 240, held: 0 })).toBe('228');
    expect(badgeText({ done: 12, total: 240, held: 3 })).toBe('3');
    expect(badgeText({ done: 240, total: 240, held: 0 })).toBe('');
    expect(trayTitle({ done: 12, total: 240, held: 0 })).toBe('12 of 240');
  });

  it('reads "640 of 3,600 · 2 need you", "1 needs you" for one, and never says check', () => {
    expect(progressLabel({ done: 640, total: 3600, held: 2 })).toBe('640 of 3,600 · 2 need you');
    expect(progressLabel({ done: 640, total: 3600, held: 1 })).toBe('640 of 3,600 · 1 needs you');
    expect(progressLabel({ done: 640, total: 3600, held: 0 })).toBe('640 of 3,600');
    const { progress } = setup();
    for (const held of [0, 1, 2]) {
      progress({ done: 640, total: 3600, held });
      const text = JSON.stringify(mocks.trays[0]!.menu) + mocks.trays[0]!.title;
      expect(text).not.toMatch(/check/iu);
    }
  });

  it('the menu has Show Window and Quit GIMPshop, and Quit quits the app', () => {
    const { progress, window } = setup();
    progress({ done: 1, total: 5, held: 0 });
    const menu = mocks.trays[0]!.menu as Array<{ label?: string; click?: () => void }>;
    const showItem = menu.find(item => item.label === 'Show Window');
    const quitItem = menu.find(item => item.label === 'Quit GIMPshop');
    expect(showItem).toBeDefined();
    expect(quitItem).toBeDefined();
    showItem!.click!();
    expect(window.show).toHaveBeenCalledTimes(1);
    const before = mocks.quit.calls;
    quitItem!.click!();
    expect(mocks.quit.calls).toBe(before + 1);
  });

  it('sets the badge and one menu-bar item, updating it in place', () => {
    const { progress } = setup();
    progress({ done: 12, total: 240, held: 0 });
    progress({ done: 13, total: 240, held: 2 });
    expect(mocks.badge).toEqual(['228', '2']);
    expect(mocks.trays).toHaveLength(1);
    expect(mocks.trays[0]!.title).toBe('13 of 240 · 2 need you');
    const labels = (mocks.trays[0]!.menu as Array<{ label?: string }>).map((item) => item.label);
    expect(labels).toEqual(['Show Window', undefined, '13 of 240 · 2 need you', undefined, 'Quit GIMPshop']);
  });

  it('clears the badge and removes the item on null', () => {
    const { progress } = setup();
    progress({ done: 1, total: 5, held: 0 });
    progress(null);
    expect(mocks.badge.at(-1)).toBe('');
    expect(mocks.trays[0]!.destroyed).toBe(true);
    progress({ done: 2, total: 5, held: 0 });
    expect(mocks.trays).toHaveLength(2);
  });

  it('clears when the window closes (crash or close) and when the app quits', () => {
    const a = setup();
    a.progress({ done: 1, total: 5, held: 0 });
    a.closeWindow();
    expect(mocks.badge.at(-1)).toBe('');
    expect(mocks.trays[0]!.destroyed).toBe(true);
    const b = setup();
    b.progress({ done: 1, total: 5, held: 0 });
    void b.section.stop?.();
    expect(mocks.trays[1]!.destroyed).toBe(true);
  });

  it('carries counts only in the item text', () => {
    const { progress } = setup();
    progress({ done: 4, total: 9, held: 1 });
    const text = JSON.stringify(mocks.trays[0]!.menu) + mocks.trays[0]!.title;
    expect(text).not.toMatch(/\.(jpe?g|png|heic)|\/Users\//iu);
  });

  it('passes its smoke check and leaves nothing behind', () => {
    const { section } = setup();
    expect(section.smoke?.()).toEqual({ progressShownAndCleared: true });
    expect(mocks.trays[0]!.destroyed).toBe(true);
  });
});
