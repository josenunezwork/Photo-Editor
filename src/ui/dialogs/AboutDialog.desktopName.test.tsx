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

describe('About dialog name', () => {
  it('is named after the menu item on desktop without duplicating the title', () => {
    host.value = { keys: {}, accounts: null };
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'About GIMPshop' });
    expect(dialog).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'About GIMPshop' })).toBeTruthy();
    expect(screen.getByText('A photo editor')).toBeTruthy();
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
    expect(screen.queryByText('GIMPshop')).toBeNull();
    expect(screen.queryByText(/GIMPshop Web/)).toBeNull();
  });
  it('keeps About GIMPshop Web on the web without duplicating the title', () => {
    host.value = { keys: null, accounts: null };
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'About GIMPshop Web' });
    expect(dialog).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'About GIMPshop Web' })).toBeTruthy();
    expect(screen.getByText('A photo editor that runs in your browser')).toBeTruthy();
    expect(screen.getByText('Open source under the MIT License.')).toBeTruthy();
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
    expect(screen.queryByText('GIMPshop Web')).toBeNull();
  });
  it('has no engine jargon', () => {
    host.value = { keys: {}, accounts: null };
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    const text = screen.getByRole('dialog').textContent ?? '';
    expect(text).not.toContain('GEGL');
    expect(text).toContain("Blend modes, color tools, filters and selections follow GIMP's behavior, and adjustments stay editable.");
  });
  it('names the camera RAW library with its source and licence', () => {
    host.value = { keys: null, accounts: null };
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'rawloader' }).getAttribute('href')).toBe('https://github.com/pedrocr/rawloader');
    expect(screen.getByRole('link', { name: 'GNU LGPL 2.1' }).getAttribute('href')).toContain('gnu.org/licenses');
  });
  it('closes when Close is clicked in the footer', () => {
    host.value = { keys: null, accounts: null };
    const onOpenChange = vi.fn();
    render(<AboutDialog open onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('About dialog version copy', () => {
  it('focuses the dialog body on open without opening a tooltip, and copies the version line', async () => {
    host.value = { keys: {}, accounts: null };
    const writeText = vi.fn(() => Promise.resolve());
    stubClipboard(writeText);
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    const dialog = screen.getByRole('dialog');
    const body = dialog.querySelector('[data-about-body="true"]');
    const copy = screen.getByRole('button', { name: 'Copy version' });
    expect(body).toBeTruthy();
    expect(document.activeElement).toBe(body);
    expect(document.activeElement).not.toBe(copy);
    expect(screen.queryByRole('tooltip')).toBeNull();
    await act(async () => { fireEvent.click(copy); });
    expect(writeText).toHaveBeenCalledWith('v0 · build 0');
    expect(screen.getByRole('button', { name: 'Version copied' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Version copied');
  });
  it("says Couldn't copy when the clipboard refuses", async () => {
    host.value = { keys: {}, accounts: null };
    stubClipboard(() => Promise.reject(new Error('denied')));
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy version' })); });
    expect(screen.getByRole('button', { name: "Couldn't copy" })).toBeTruthy();
  });
});

describe('About dialog version display', () => {
  it('shows and copies Development build when __APP_VERSION__ is 0.0.0', async () => {
    host.value = { keys: {}, accounts: null };
    vi.stubGlobal('__APP_VERSION__', '0.0.0');
    vi.stubGlobal('__BUILD_SHA__', '216237da8');
    const writeText = vi.fn(() => Promise.resolve());
    stubClipboard(writeText);
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByText('Development build · 216237da8')).toBeTruthy();
    expect(screen.queryByText(/v0\.0\.0/)).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy version' })); });
    expect(writeText).toHaveBeenCalledWith('Development build · 216237da8');
  });

  it.each(['', '   '])('shows and copies Development build when __APP_VERSION__ is %j', async (emptyVersion) => {
    host.value = { keys: {}, accounts: null };
    vi.stubGlobal('__APP_VERSION__', emptyVersion);
    vi.stubGlobal('__BUILD_SHA__', '216237da8');
    const writeText = vi.fn(() => Promise.resolve());
    stubClipboard(writeText);
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByText('Development build · 216237da8')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy version' })); });
    expect(writeText).toHaveBeenCalledWith('Development build · 216237da8');
  });

  it('omits the separator on a development build with an empty build sha', async () => {
    host.value = { keys: {}, accounts: null };
    vi.stubGlobal('__APP_VERSION__', '0.0.0');
    vi.stubGlobal('__BUILD_SHA__', '');
    const writeText = vi.fn(() => Promise.resolve());
    stubClipboard(writeText);
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByText('Development build')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy version' })); });
    expect(writeText).toHaveBeenCalledWith('Development build');
  });

  it('keeps the v<version> · build <sha> line unchanged for a real version', async () => {
    host.value = { keys: {}, accounts: null };
    vi.stubGlobal('__APP_VERSION__', '1.4.2');
    vi.stubGlobal('__BUILD_SHA__', '216237da8');
    const writeText = vi.fn(() => Promise.resolve());
    stubClipboard(writeText);
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByText('v1.4.2 · build 216237da8')).toBeTruthy();
    expect(screen.queryByText(/Development build/)).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy version' })); });
    expect(writeText).toHaveBeenCalledWith('v1.4.2 · build 216237da8');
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
