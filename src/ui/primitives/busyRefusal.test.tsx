// @vitest-environment jsdom
//
// A busy button refuses its click and keeps keyboard focus.
//
// `disabled={busy}` drops focus to the page the moment the busy flag flips, so
// a keyboard user who pressed Save lands at the top of the document. The
// primitive keeps the button mounted and focusable and refuses the click
// instead; UI-contract rule 18 holds the tree to it.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type MouseEventHandler } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { expectClickRefused, expectFocusSurvives } from '@/test/focusSurvives';

import { BUSY_REFUSED_CLASS, busyRefusal } from './busyRefusal';

afterEach(cleanup);

function SaveButton(props: { busy: boolean; onClick: MouseEventHandler<HTMLButtonElement>; reason?: string }) {
  return (
    <button type="button" className={BUSY_REFUSED_CLASS} {...busyRefusal(props.busy, props.onClick, props.reason)}>
      Save
    </button>
  );
}

describe('busyRefusal', () => {
  it('keeps focus on the button when it turns busy, and refuses the click while busy', () => {
    const spy = vi.fn();
    const { rerender } = render(<SaveButton busy={false} onClick={spy} />);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button.getAttribute('aria-disabled')).toBeNull();

    expectFocusSurvives(button, () => { rerender(<SaveButton busy onClick={spy} />); });
    expectClickRefused(button, spy);
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuses Enter, including the implicit submission of a form', async () => {
    const spy = vi.fn();
    const submit = vi.fn((event: { preventDefault: () => void }) => { event.preventDefault(); });
    render(
      <form onSubmit={submit}>
        <input aria-label="Name" />
        <button type="submit" {...busyRefusal(true, spy)}>Save</button>
      </form>,
    );
    const user = userEvent.setup();
    const button = screen.getByRole('button', { name: 'Save' });
    button.focus();
    await user.keyboard('{Enter}');
    screen.getByRole('textbox', { name: 'Name' }).focus();
    await user.keyboard('{Enter}');
    expect(spy).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Name' }));
  });

  it('calls the handler once the flag clears, and states the reason only when given', async () => {
    function Toggle() {
      const [busy, setBusy] = useState(false);
      return <SaveButton busy={busy} onClick={() => { setBusy(true); }} reason="Saving the project" />;
    }
    render(<Toggle />);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button.getAttribute('title')).toBe('Saving the project');
    await userEvent.setup().click(button);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(document.body.contains(button)).toBe(true);
    expect('title' in busyRefusal(false)).toBe(false);
  });
});
