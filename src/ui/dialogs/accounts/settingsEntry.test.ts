// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import { OPEN_SETTINGS_EVENT, appHeaderName, setupAccountsHint, useOpenSettingsEvent } from './settingsEntry';

describe('settings entry', () => {
  it('the native Settings… item reaches the page through one window event', () => {
    const onOpen = vi.fn();
    const { unmount } = renderHook(() => useOpenSettingsEvent(onOpen));
    window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT));
    expect(onOpen).toHaveBeenCalledTimes(1);
    unmount();
    window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('Cmd+, opens settings in the page too (desktop only)', () => {
    const onOpen = vi.fn();
    renderHook(() => useOpenSettingsEvent(onOpen));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true }));
    expect(onOpen).toHaveBeenCalledTimes(1);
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
