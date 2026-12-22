// @vitest-environment jsdom
//
// A dialog with nothing else to focus opens with focus on its close button, and
// Radix opens a tooltip on focus, so "Close … (Esc)" covered the dialog's own
// title before the person had done anything — and swallowed their first Escape.
// The primitive keeps that tooltip shut until the person's first key press or
// pointer move inside the dialog; after that, focusing the button again shows it.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { Dialog } from './Dialog';
import { TooltipProvider } from './Tooltip';

afterEach(cleanup);

const TOOLTIP_TEXT = 'Close About (Esc)';

function Host({ withField = false }: { withField?: boolean }) {
  const [open, setOpen] = useState(true);

  return (
    <TooltipProvider>
      <button onClick={() => setOpen(true)} type="button">Open About</button>
      <Dialog onOpenChange={setOpen} open={open} title="About">
        {withField ? <input aria-label="Name" /> : <p>Version text</p>}
      </Dialog>
    </TooltipProvider>
  );
}

const closeButton = () => screen.getByRole('button', { name: /^Close About/ });
const tooltipShown = () => screen.queryAllByText(TOOLTIP_TEXT).length > 0;

async function flush() {
  await act(async () => {});
}

describe('Dialog close tooltip', () => {
  it('does not open the close tooltip for the focus the dialog places on open', async () => {
    render(<Host />);
    await flush();

    expect(document.activeElement).toBe(closeButton());
    expect(tooltipShown()).toBe(false);
  });

  it('shows it once the person focuses the button again by keyboard', async () => {
    render(<Host withField />);
    await flush();

    const field = screen.getByRole('textbox', { name: 'Name' });
    act(() => field.focus());
    fireEvent.keyDown(field, { key: 'Tab', shiftKey: true });
    act(() => closeButton().focus());
    await flush();

    expect(tooltipShown()).toBe(true);
  });

  it('closes with one Escape while its own tooltip, or a control\'s, is showing', async () => {
    render(<Host withField />);
    await flush();
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Name' }), { key: 'Tab', shiftKey: true });
    act(() => closeButton().focus());
    await flush();
    expect(tooltipShown()).toBe(true);

    fireEvent.keyDown(closeButton(), { key: 'Escape' });
    await flush();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(tooltipShown()).toBe(false);
  });

  it('stays quiet on every later open, even after a key woke the last one', async () => {
    render(<Host />);
    await flush();

    // A key press wakes the tooltip for this open (in the browser the closing
    // Escape also reaches the surface after the close commits); then it closes.
    fireEvent.keyDown(closeButton(), { key: 'Tab' });
    fireEvent.keyDown(closeButton(), { key: 'Escape' });
    await flush();
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Open About' }));
    await flush();

    expect(document.activeElement).toBe(closeButton());
    expect(tooltipShown()).toBe(false);
  });
});
