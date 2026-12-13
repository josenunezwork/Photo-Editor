// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import { OPEN_SETTINGS_EVENT, appHeaderName, setupAccountsHint, useOpenSettingsEvent } from './settingsEntry';

describe('settings entry', () => {
  it('the native Settings… item reaches the page through one window event', () => {
    const onOpen = vi.fn();
    const { unmount } = renderHook(() => useOpenSettingsEvent(onOpen, true));
    window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT));
    expect(onOpen).toHaveBeenCalledTimes(1);
    unmount();
    window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('Cmd+, opens settings in the page too (desktop only)', () => {
    const onOpen = vi.fn();
    const { unmount } = renderHook(() => useOpenSettingsEvent(onOpen, true));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('on the web Ctrl+, stays the browser\'s: no new shortcut', () => {
    const onOpen = vi.fn();
    const { unmount } = renderHook(() => useOpenSettingsEvent(onOpen, false));
    const event = new KeyboardEvent('keydown', { key: ',', ctrlKey: true, cancelable: true });
    window.dispatchEvent(event);
    expect(onOpen).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    unmount();
  });

  it('the header says GIMPshop on desktop and keeps GIMPshop Web on the web', () => {
    expect(appHeaderName({ keys: {}, accounts: null } as unknown as PlatformHost)).toBe('GIMPshop');
    expect(appHeaderName({ keys: null, accounts: null } as unknown as PlatformHost)).toBe('GIMPshop Web');
  });

  it('the first-run hint is one plain line', () => {
    expect(setupAccountsHint.text).toBe('Ask and Automate use an AI account.');
    expect(setupAccountsHint.action).toBe('Set up…');
  });
});

describe('About on desktop', () => {
  it('shows "About GIMPshop" in the Help menu on desktop only, keeping the pinned label underneath', async () => {
    const { displayMenuItems } = await import('./settingsEntry');
    const items = [{ label: 'About GIMPshop Web', commandId: 'x' }, { label: 'Keyboard Shortcuts' }];
    expect(displayMenuItems(items, true).map(item => item.label)).toEqual(['About GIMPshop', 'Keyboard Shortcuts']);
    expect(displayMenuItems(items, true)[0].commandId).toBe('x');
    expect(displayMenuItems(items, false)).toBe(items);
    expect(items[0].label).toBe('About GIMPshop Web');
  });
});
