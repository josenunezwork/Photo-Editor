// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ value: { keys: {} as object | null, accounts: null } }));
vi.mock('@/lib/platform/host/platformHost', () => ({ getPlatformHost: () => host.value }));
vi.stubGlobal('__APP_VERSION__', '0');
vi.stubGlobal('__BUILD_SHA__', '0');
import { AboutDialog } from './AboutDialog';
import {
  markServiceWorkerUpdateReady,
  registerServiceWorkerUpdateReload,
  useServiceWorkerUpdateStore,
} from '@/lib/platform/swUpdate';

afterEach(() => {
  cleanup();
  vi.stubGlobal('__APP_VERSION__', '0');
  vi.stubGlobal('__BUILD_SHA__', '0');
  useServiceWorkerUpdateStore.setState({
    noticeDismissed: false,
    reloading: false,
    reload: () => {},
    updateReady: false,
  });
});

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
}

describe('About dialog version copy', () => {
  it("says Couldn't copy when the clipboard refuses", async () => {
    host.value = { keys: {}, accounts: null };
    stubClipboard(() => Promise.reject(new Error('denied')));
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy version' })); });
    expect(screen.getByRole('button', { name: "Couldn't copy" })).toBeTruthy();
  });
});

describe('About dialog update reload', () => {
  it('shows Update ready with Reload to Update on web builds, closes About, and invokes the guarded reload flow', () => {
    host.value = { keys: null, accounts: null };
    const onOpenChange = vi.fn();
    const guardedReload = vi.fn();
    const unregister = registerServiceWorkerUpdateReload(guardedReload);
    try {
      markServiceWorkerUpdateReady(vi.fn());
      render(<AboutDialog open onOpenChange={onOpenChange} />);

      expect(screen.getByText('Update ready')).toBeTruthy();
      const reloadButton = screen.getByRole('button', { name: 'Reload to Update' });
      fireEvent.click(reloadButton);

      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(guardedReload).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
    }
  });

  it('hides Update ready on desktop builds even when an update is marked ready', () => {
    host.value = { keys: {}, accounts: null };
    markServiceWorkerUpdateReady(vi.fn());
    render(<AboutDialog open onOpenChange={vi.fn()} />);

    expect(screen.queryByText('Update ready')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reload to Update' })).toBeNull();
  });
});
