// @vitest-environment jsdom
//
// Optional hooks on the shared Dialog: onPresent, bindContent and restoreFocusToOpener.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Dialog } from './Dialog';
import { TooltipProvider } from './Tooltip';

afterEach(cleanup);

function Host(props: { open: boolean; onPresent?: (s: HTMLDivElement) => void; bindContent?: (s: HTMLDivElement | null) => void; restoreFocusToOpener?: boolean }) {
  return (
    <TooltipProvider>
      <button type="button">Opener</button>
      <Dialog onOpenChange={() => {}} title="Hooks" {...props}>
        <p>Body</p>
      </Dialog>
    </TooltipProvider>
  );
}

describe('Dialog hooks', () => {
  it('calls onPresent once with the dialog surface, and not again on re-render', () => {
    const onPresent = vi.fn();
    const view = render(<Host onPresent={onPresent} open />);
    expect(onPresent).toHaveBeenCalledTimes(1);
    expect(onPresent.mock.calls[0]?.[0]).toBe(screen.getByRole('dialog'));
    view.rerender(<Host onPresent={onPresent} open />);
    expect(onPresent).toHaveBeenCalledTimes(1);
  });

  it('does not call onPresent while closed, then calls it when opened', () => {
    const onPresent = vi.fn();
    const view = render(<Host onPresent={onPresent} open={false} />);
    expect(onPresent).not.toHaveBeenCalled();
    view.rerender(<Host onPresent={onPresent} open />);
    expect(onPresent).toHaveBeenCalledTimes(1);
  });

  it('binds the surface on mount and releases it with null on unmount', () => {
    const bindContent = vi.fn();
    const view = render(<Host bindContent={bindContent} open />);
    expect(bindContent).toHaveBeenCalledWith(screen.getByRole('dialog'));
    view.unmount();
    expect(bindContent).toHaveBeenLastCalledWith(null);
  });

  it('returns focus to the opener by default and not when restoreFocusToOpener is false', async () => {
    vi.useFakeTimers();
    try {
      for (const restore of [true, false]) {
        const view = render(<Host open={false} restoreFocusToOpener={restore} />);
        const opener = screen.getByRole('button', { name: 'Opener' });
        opener.focus();
        view.rerender(<Host open restoreFocusToOpener={restore} />);
        view.rerender(<Host open={false} restoreFocusToOpener={restore} />);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(500);
        });
        if (restore) expect(document.activeElement).toBe(opener);
        else expect(document.activeElement).not.toBe(opener);
        view.unmount();
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
