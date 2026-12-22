// @vitest-environment jsdom
import { Component, useState, type ReactNode } from 'react';

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LazySurfaceBoundary } from './LazySurfaceBoundary';
import { LAZY_SURFACE_COPY as COPY } from './lazySurfaceCopy';

function RejectedPaletteImport(): never {
  throw new TypeError('Failed to fetch dynamically imported module: /assets/CommandPalette-old.js');
}

function RejectedPaletteHarness({ onReload }: { onReload: () => void }) {
  const [open, setOpen] = useState(true);
  return (
    <main aria-label="Editor remains available">
      <button id="palette-launcher" type="button">Open command palette</button>
      {open ? <LazySurfaceBoundary name="Search Commands" onRetry={() => undefined} reload={onReload} onClose={() => {
        setOpen(false);
        document.getElementById('palette-launcher')?.focus();
      }}><RejectedPaletteImport /></LazySurfaceBoundary> : null}
      <p>Canvas editor stays mounted.</p>
    </main>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('rejected command-palette lazy import', () => {
  it('keeps a visible recovery message, restores launcher focus, and leaves the editor mounted', async () => {
    const onReload = vi.fn();
    // React intentionally reports the rejected lazy child to console before
    // its boundary handles it; that diagnostic is not an editor crash.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const user = userEvent.setup();
    render(<RejectedPaletteHarness onReload={onReload} />);

    const notice = await screen.findByRole('alert');
    expect(notice.textContent).toContain(COPY.message('Search Commands'));
    expect(screen.getByRole('main', { name: 'Editor remains available' }).textContent).toContain('Canvas editor stays mounted.');

    expect(onReload).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: COPY.retry }));
    await user.click(await screen.findByRole('button', { name: COPY.unsafeReload }));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('lets Close dismiss the fallback without reloading and restores the launcher', async () => {
    const onReload = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const user = userEvent.setup();
    render(<RejectedPaletteHarness onReload={onReload} />);

    const notice = await screen.findByRole('alert');
    // The failure cost the palette, not the document, and the sentence says so.
    expect(notice.textContent).toContain(COPY.message('Search Commands'));

    await user.click(screen.getByRole('button', { name: COPY.close }));

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(onReload).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open command palette' }));
    expect(screen.getByRole('main', { name: 'Editor remains available' }).textContent).toContain('Canvas editor stays mounted.');
  });

  it('keeps ordinary palette rendering errors away from the application boundary and fetches nothing again', async () => {
    const onFailure = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    class ApplicationBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
      state: { error: Error | null } = { error: null };
      static getDerivedStateFromError(error: Error): { error: Error } { return { error }; }
      render(): ReactNode {
        return this.state.error ? <p role="alert">Application failure: {this.state.error.message}</p> : this.props.children;
      }
    }
    function OrdinaryPaletteFailure(): never { throw new Error('layer id collision'); }

    render(
      <ApplicationBoundary>
        <LazySurfaceBoundary name="Search Commands" onRetry={onFailure}><OrdinaryPaletteFailure /></LazySurfaceBoundary>
      </ApplicationBoundary>,
    );

    expect((await screen.findByRole('alert')).textContent).toBe(COPY.stopped('Search Commands'));
    expect(screen.queryByText(/Application failure/)).toBeNull();
    expect(onFailure).not.toHaveBeenCalled();
  });
});
