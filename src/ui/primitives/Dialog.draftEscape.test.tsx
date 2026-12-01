// @vitest-environment jsdom
//
// Who owns Escape inside a dialog.
//
// `DraftNumberInput` documents "Escape reverts to the committed value" and the
// release notes ship that promise, but Radix registers its own Escape handler on
// the owner document with `{ capture: true }`: the dismissable layer decided to
// close before the field's bubble-phase handler ever ran, so pressing Escape
// after mistyping an export width closed the whole dialog and discarded every
// other field that had been configured.
//
// The layer skips its dismiss when `onEscapeKeyDown` prevents default, so the
// dialog asks whether the key landed on a field that is holding a draft. Both
// halves are pinned here: the draft gets the first Escape, and the dialog gets
// the second.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Dialog } from './Dialog';
import { DraftNumberInput } from './DraftNumberInput';
import { TooltipProvider } from './Tooltip';

// Radix's focus scope measures its surface; jsdom ships no ResizeObserver.

afterEach(cleanup);

function DraftDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const [open, setOpen] = useState(true);
  const [width, setWidth] = useState(1024);

  return (
    <TooltipProvider>
      <Dialog
        onOpenChange={(next) => {
          onOpenChange(next);
          setOpen(next);
        }}
        open={open}
        title="Canvas Size"
      >
        <DraftNumberInput label="W" max={16_384} min={1} onCommit={setWidth} value={width} />
      </Dialog>
    </TooltipProvider>
  );
}

describe('Dialog escape and an active numeric draft', () => {
  it('reverts the draft on the first Escape and closes on the second', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<DraftDialog onOpenChange={onOpenChange} />);

    const input = screen.getByRole('spinbutton', { name: 'W' }) as HTMLInputElement;
    await user.click(input);
    fireEvent.change(input, { target: { value: '77' } });
    expect(input.value).toBe('77');

    const outsideKeyDown = vi.fn();
    window.addEventListener('keydown', outsideKeyDown);
    try {
      await user.keyboard('{Escape}');
    } finally {
      window.removeEventListener('keydown', outsideKeyDown);
    }

    expect(outsideKeyDown).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Canvas Size' })).toBeTruthy();
    expect(input.value).toBe('1024');
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('data-draft-active')).toBeNull();

    await user.keyboard('{Escape}');

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('closes on the first Escape when no draft is held', async () => {
    // The guard is scoped to an uncommitted edit, so ordinary Escape is intact.
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<DraftDialog onOpenChange={onOpenChange} />);

    await user.click(screen.getByRole('spinbutton', { name: 'W' }));
    await user.keyboard('{Escape}');

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
