// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LocalFontDiscoveryResult } from '@/lib/shell/fontCatalog';
import { TooltipProvider } from '@/ui/primitives';

const discoverLocalFonts = vi.fn<() => Promise<LocalFontDiscoveryResult>>();

vi.mock('@/lib/shell/fontCatalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/shell/fontCatalog')>();
  return {
    ...actual,
    discoverLocalFonts: () => discoverLocalFonts(),
    localFontAccessCapability: () => ({ status: 'available', message: 'Installed fonts can be listed with permission.' }),
  };
});

const { resetLocalFontSessionForTests } = await import('@/lib/shell/localFontSession');
const { FontBrowser } = await import('./FontBrowser');

function deferred() {
  let resolve: (result: LocalFontDiscoveryResult) => void = () => undefined;
  const promise = new Promise<LocalFontDiscoveryResult>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function openAndPressLoad() {
  render(<TooltipProvider><FontBrowser onChange={vi.fn()} value="Inter, system-ui, sans-serif" /></TooltipProvider>);
  fireEvent.click(screen.getByRole('button', { name: /Font: Sans \(Inter\)/ }));
  const load = screen.getByRole('button', { name: 'Load Installed Fonts' });
  load.focus();
  fireEvent.click(load);
  return load;
}

beforeEach(() => {
  discoverLocalFonts.mockReset();
  resetLocalFontSessionForTests();
});

afterEach(() => {
  cleanup();
  resetLocalFontSessionForTests();
});

describe('FontBrowser local font loading keeps keyboard focus', () => {
  it('keeps the focused button mounted and aria-disabled while the request is pending', () => {
    const pending = deferred();
    discoverLocalFonts.mockReturnValue(pending.promise);
    const load = openAndPressLoad();

    const loading = screen.getByRole('button', { name: 'Loading installed fonts…' });
    expect(loading).toBe(load);
    expect(loading.isConnected).toBe(true);
    expect(loading.getAttribute('aria-disabled')).toBe('true');
    expect(globalThis.document.activeElement).toBe(loading);

    fireEvent.click(loading);
    expect(discoverLocalFonts).toHaveBeenCalledTimes(1);
  });

  it('shows the neutral work mark and sheen rows while loading, and neither afterwards', async () => {
    const pending = deferred();
    discoverLocalFonts.mockReturnValue(pending.promise);
    openAndPressLoad();

    const doc = globalThis.document;
    expect(doc.querySelector('[data-font-discovery-mark] [data-busy-mark]')).not.toBeNull();
    expect(doc.querySelector('[data-energy-mark]')).toBeNull();
    expect(doc.querySelector('.animate-spin')).toBeNull();
    const rows = doc.querySelectorAll('[data-font-list-skeleton] [data-font-skeleton-row]');
    expect(rows).toHaveLength(3);
    rows.forEach((row) => { expect(row.querySelector('[data-skeleton-sheen]')).not.toBeNull(); });
    expect(doc.querySelector('[data-font-list-skeleton]')?.getAttribute('aria-hidden')).toBe('true');

    await act(async () => {
      pending.resolve({ status: 'denied', faces: [], message: 'Permission was not granted.' });
      await pending.promise;
    });
    expect(doc.querySelector('[data-font-list-skeleton]')).toBeNull();
    expect(doc.querySelector('[data-font-discovery-mark]')).toBeNull();
  });

  it('moves focus to Try Again when permission is denied', async () => {
    const pending = deferred();
    discoverLocalFonts.mockReturnValue(pending.promise);
    openAndPressLoad();

    await act(async () => {
      pending.resolve({ status: 'denied', faces: [], message: 'Permission was not granted.' });
      await pending.promise;
    });

    const retry = screen.getByRole('button', { name: 'Try Again' });
    expect(retry.getAttribute('aria-disabled')).toBeNull();
    expect(globalThis.document.activeElement).toBe(retry);
  });

  it('moves focus to the search input once local fonts are loaded', async () => {
    const pending = deferred();
    discoverLocalFonts.mockReturnValue(pending.promise);
    openAndPressLoad();

    await act(async () => {
      pending.resolve({
        status: 'loaded',
        faces: [
          { family: 'Zeta Local', fullName: 'Zeta Local Regular', postscriptName: 'ZetaLocal-Regular', style: 'Regular' },
          { family: 'Zeta Local', fullName: 'Zeta Local Bold', postscriptName: 'ZetaLocal-Bold', style: 'Bold' },
          { family: 'Omega Local', fullName: 'Omega Local Regular', postscriptName: 'OmegaLocal-Regular', style: 'Regular' },
        ],
        message: 'Loaded.',
      });
      await pending.promise;
    });

    expect(screen.queryByRole('button', { name: /local fonts|Retry/ })).toBeNull();
    expect(globalThis.document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Search font families' }));
    const ready = screen.getByText(/^2 installed font families ready$/);
    expect(ready.getAttribute('aria-live')).toBe('polite');
    // Announced, but no longer a row between the search and the fonts it brought in.
    expect(ready.parentElement?.className).toBe('sr-only');
  });

  it('captions built-in rows plainly and says so when no installed fonts were shared', async () => {
    const pending = deferred();
    discoverLocalFonts.mockReturnValue(pending.promise);
    openAndPressLoad();

    await act(async () => {
      pending.resolve({ status: 'loaded', faces: [], message: 'Loaded 0 installed font families.' });
      await pending.promise;
    });

    expect(screen.getByText('No installed fonts were shared. Built-in fonts are still available.')).toBeTruthy();
    expect(screen.queryByText(/permission stays|CSS fallback/)).toBeNull();
    expect(screen.getAllByText('Built in').length).toBeGreaterThan(0);
  });

  it('does not move focus if the user moved elsewhere before the request settled', async () => {
    const pending = deferred();
    discoverLocalFonts.mockReturnValue(pending.promise);
    openAndPressLoad();
    const option = screen.getByRole('option', { name: /Use Verdana/ });
    option.focus();

    await act(async () => {
      pending.resolve({ status: 'denied', faces: [], message: 'Permission was not granted.' });
      await pending.promise;
    });

    expect(globalThis.document.activeElement).toBe(option);
  });

  it('never queries local fonts on mount or popover open before clicking Load Installed Fonts', () => {
    render(<TooltipProvider><FontBrowser onChange={vi.fn()} value="Inter, system-ui, sans-serif" /></TooltipProvider>);
    expect(discoverLocalFonts).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Font: Sans \(Inter\)/ }));
    expect(screen.getByRole('button', { name: 'Load Installed Fonts' })).toBeTruthy();
    expect(discoverLocalFonts).not.toHaveBeenCalled();
  });

  it('remembers loaded local fonts across unmount/remount and shares them with a second FontBrowser', async () => {
    const pending = deferred();
    discoverLocalFonts.mockReturnValue(pending.promise);
    const first = render(
      <TooltipProvider>
        <FontBrowser onChange={vi.fn()} value="Inter, system-ui, sans-serif" />
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Font: Sans \(Inter\)/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Load Installed Fonts' }));

    await act(async () => {
      pending.resolve({
        status: 'loaded',
        faces: [
          { family: 'Zeta Local', fullName: 'Zeta Local Regular', postscriptName: 'ZetaLocal-Regular', style: 'Regular' },
        ],
        message: 'Loaded 1 installed font family.',
      });
      await pending.promise;
    });

    first.unmount();

    render(
      <TooltipProvider>
        <FontBrowser align="start" onChange={vi.fn()} triggerClassName="w-full" value="Inter, system-ui, sans-serif" />
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Font: Sans \(Inter\)/ }));

    expect(screen.getByRole('option', { name: /Use Zeta Local/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load Installed Fonts' })).toBeNull();
    expect(discoverLocalFonts).toHaveBeenCalledTimes(1);
  });
});

describe('FontBrowser names a missing document font and the fallback in use', () => {
  const missing = '"Missing Display", "Also Gone", "Zeta Local", sans-serif';

  function renderMissing() {
    render(<TooltipProvider><FontBrowser onChange={vi.fn()} value={missing} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Font: Missing Display' }));
  }

  async function loadWith(faces: LocalFontDiscoveryResult['faces']) {
    const pending = deferred();
    discoverLocalFonts.mockReturnValue(pending.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Load Installed Fonts' }));
    await act(async () => {
      pending.resolve({ status: 'loaded', faces, message: 'Loaded.' } as LocalFontDiscoveryResult);
      await pending.promise;
    });
  }

  it('says nothing is missing before installed fonts are shared', () => {
    renderMissing();
    expect(screen.getByRole('option', { name: /Use Missing Display/ }).textContent).toContain('Stored with this document');
    expect(screen.getByRole('button', { name: 'Font: Missing Display' }).getAttribute('title')).toBeNull();
  });

  it('does not call a font missing when the browser shared no installed fonts', async () => {
    renderMissing();
    await loadWith([]);
    expect(screen.getByRole('option', { name: /Use Missing Display/ }).textContent).toContain('Stored with this document');
  });

  it('names the installed fallback the text is drawn with once installed fonts are loaded', async () => {
    renderMissing();
    await loadWith([{ family: 'Zeta Local', fullName: 'Zeta Local Regular', postscriptName: 'ZetaLocal-Regular', style: 'Regular' }]);
    const option = screen.getByRole('option', { name: /Use Missing Display/ });
    expect(option.textContent).toContain('Not installed · using Zeta Local');
    const trigger = screen.getByRole('button', { name: 'Font: Missing Display' });
    expect(trigger.getAttribute('title')).toBe('Missing Display is not installed on this device. The text is using Zeta Local instead.');
    expect(trigger.querySelector('[data-font-missing]')).not.toBeNull();
  });

  it('names a generic fallback plainly when no listed family is installed', async () => {
    render(<TooltipProvider><FontBrowser onChange={vi.fn()} value={'"Missing Display", serif'} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Font: Missing Display' }));
    await loadWith([{ family: 'Zeta Local', fullName: 'Zeta Local Regular', postscriptName: 'ZetaLocal-Regular', style: 'Regular' }]);
    expect(screen.getByRole('option', { name: /Use Missing Display/ }).textContent).toContain('Not installed · using the default serif font');
  });
});
