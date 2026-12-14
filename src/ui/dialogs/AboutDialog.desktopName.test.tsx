// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ value: { keys: {} as object | null, accounts: null } }));
vi.mock('@/lib/platform/host/platformHost', () => ({ getPlatformHost: () => host.value }));
vi.stubGlobal('__APP_VERSION__', '0');
vi.stubGlobal('__BUILD_SHA__', '0');
import { AboutDialog } from './AboutDialog';

afterEach(() => {
  cleanup();
  vi.stubGlobal('__APP_VERSION__', '0');
  vi.stubGlobal('__BUILD_SHA__', '0');
});

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
}

describe('About dialog name', () => {
  it('is named after the menu item on desktop and keeps GIMPshop as the heading', () => {
    host.value = { keys: {}, accounts: null };
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'About GIMPshop' })).toBeTruthy();
    expect(screen.getByText('GIMPshop', { selector: 'div' })).toBeTruthy();
    expect(screen.queryByText(/GIMPshop Web/)).toBeNull();
  });
  it('keeps About GIMPshop Web on the web', () => {
    host.value = { keys: null, accounts: null };
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'About GIMPshop Web' })).toBeTruthy();
  });
  it('has no engine jargon', () => {
    host.value = { keys: {}, accounts: null };
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    const text = screen.getByRole('dialog').textContent ?? '';
    expect(text).not.toContain('GEGL');
    expect(text).toContain("Blend modes, colour tools, filters and selections follow GIMP's behaviour, and adjustments stay editable.");
  });
});

describe('About dialog version copy', () => {
  it('focuses Copy version on open and copies the version line', async () => {
    host.value = { keys: {}, accounts: null };
    const writeText = vi.fn(() => Promise.resolve());
    stubClipboard(writeText);
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    const copy = screen.getByRole('button', { name: 'Copy version' });
    expect(document.activeElement).toBe(copy);
    await act(async () => { fireEvent.click(copy); });
    expect(writeText).toHaveBeenCalledWith('v0 · build 0');
    expect(screen.getByRole('button', { name: 'Version copied' })).toBeTruthy();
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
