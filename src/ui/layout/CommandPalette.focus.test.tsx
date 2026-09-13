// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { PaletteCommand } from '@/lib/command/commandPalette';
import { TooltipProvider } from '@/ui/primitives';

import { CommandPalette } from './CommandPalette';

const LazyPanelDestination = lazy(async () => ({ default: PanelDestination }));

function PanelDestination() {
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return <h1 ref={headingRef} tabIndex={-1}>Inspector panel focus target</h1>;
}

function DialogDestination() {
  return (
    <DialogPrimitive.Root open>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content aria-label="Inspector dialog focus target">
          <DialogPrimitive.Title>Inspector dialog focus target</DialogPrimitive.Title>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function PaletteFocusHarness({ destination, managesFocusOnClose }: {
  destination: 'dialog' | 'panel';
  managesFocusOnClose: boolean;
}) {
  const [destinationOpen, setDestinationOpen] = useState(false);
  const [open, setOpen] = useState(true);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const commands = useMemo<PaletteCommand[]>(() => [{
    enabled: true,
    group: 'Window',
    id: destination === 'panel' ? 'window.focus-inspector' : 'window.open-inspector-dialog',
    managesFocusOnClose,
    run: () => setDestinationOpen(true),
    title: destination === 'panel' ? 'Focus Inspector Panel' : 'Open Inspector Dialog',
  }], [destination, managesFocusOnClose]);

  return (
    <TooltipProvider>
      <button ref={launcherRef} type="button">Search Commands launcher</button>
      <CommandPalette
        commands={commands}
        contextualSuggestions={[]}
        experienceMode="pro"
        hasDocument
        isFreshBlankCanvas={false}
        onOpenChange={setOpen}
        onReturnFocus={() => launcherRef.current?.focus()}
        open={open}
      />
      {destinationOpen && destination === 'panel' ? <Suspense fallback={null}><LazyPanelDestination /></Suspense> : null}
      {destinationOpen && destination === 'dialog' ? <DialogDestination /> : null}
    </TooltipProvider>
  );
}

beforeEach(() => {
  window.HTMLElement.prototype.scrollIntoView = () => {};
  localStorage.clear();
});

afterEach(cleanup);

function selectCommand(query: string): void {
  const input = screen.getByRole('combobox');
  fireEvent.change(input, { target: { value: query } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

describe('CommandPalette focus ownership', () => {
  it('preserves a panel command’s explicit focus after the Radix palette closes', async () => {
    render(<PaletteFocusHarness destination="panel" managesFocusOnClose />);

    selectCommand('focus inspector');

    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Inspector panel focus target' })));
    expect(screen.queryByRole('dialog', { name: 'Search Commands' })).toBeNull();
  });

  it('returns focus to the launcher without panel focus ownership metadata', async () => {
    render(<PaletteFocusHarness destination="panel" managesFocusOnClose={false} />);

    selectCommand('focus inspector');

    await screen.findByRole('heading', { name: 'Inspector panel focus target' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Search Commands launcher' })));
  });

  it('returns focus to the launcher when Escape closes the palette normally', async () => {
    render(<PaletteFocusHarness destination="panel" managesFocusOnClose />);

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });

    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Search Commands launcher' })));
  });

  it('leaves an unmarked dialog-opening command to its own Radix autofocus', async () => {
    render(<PaletteFocusHarness destination="dialog" managesFocusOnClose={false} />);

    selectCommand('open inspector');

    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Inspector dialog focus target' })));
  });
});
