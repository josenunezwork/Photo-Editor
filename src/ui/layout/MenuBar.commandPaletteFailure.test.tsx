// @vitest-environment jsdom
import { Component, useState, type ReactNode } from 'react';

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { CommandPaletteLoadBoundary, CommandPaletteLoadFailureNotice } from './MenuBar';

function RejectedPaletteImport(): never {
  throw new TypeError('Failed to fetch dynamically imported module: /assets/CommandPalette-old.js');
}

function RejectedPaletteHarness({ onReload }: { onReload: () => void }) {
  const [open, setOpen] = useState(true);
  const [failed, setFailed] = useState(false);

  return (
    <main aria-label="Editor remains available">
      <button id="palette-launcher" type="button">Open command palette</button>
      {open ? (
        <CommandPaletteLoadBoundary onFailure={() => {
          setFailed(true);
          setOpen(false);
          window.setTimeout(() => document.getElementById('palette-launcher')?.focus(), 0);
        }}>
          <RejectedPaletteImport />
        </CommandPaletteLoadBoundary>
      ) : null}
      {failed ? <CommandPaletteLoadFailureNotice onDismiss={() => setFailed(false)} onReload={onReload} /> : null}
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
    expect(notice.textContent).toContain(ASK_ENTRY_COPY.searchLoadFailure);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open command palette' })));
    expect(screen.getByRole('main', { name: 'Editor remains available' }).textContent).toContain('Canvas editor stays mounted.');

    await user.click(screen.getByRole('button', { name: 'Reload App' }));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('lets Later dismiss the strip without reloading, leaving the editor mounted', async () => {
    const onReload = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const user = userEvent.setup();
    render(<RejectedPaletteHarness onReload={onReload} />);

    const notice = await screen.findByRole('alert');
    // The failure cost the palette, not the document, and the sentence says so.
    expect(notice.textContent).toContain(ASK_ENTRY_COPY.searchLoadFailure);

    await user.click(screen.getByRole('button', { name: 'Later' }));

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(onReload).not.toHaveBeenCalled();
    expect(screen.getByRole('main', { name: 'Editor remains available' }).textContent).toContain('Canvas editor stays mounted.');
  });

  it('rethrows ordinary palette rendering errors to the outer application boundary', async () => {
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
        <CommandPaletteLoadBoundary onFailure={onFailure}><OrdinaryPaletteFailure /></CommandPaletteLoadBoundary>
      </ApplicationBoundary>,
    );

    expect((await screen.findByRole('alert')).textContent).toContain('Application failure: layer id collision');
    expect(onFailure).not.toHaveBeenCalled();
  });
});
