// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS, DialogButtons } from './dialogLayout';

afterEach(cleanup);

function renderButtons(props: { disabled?: boolean; disabledReason?: string }) {
  const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
  const view = render(
    <form onSubmit={onSubmit}>
      <input aria-label="Amount" defaultValue="1" />
      <DialogButtons actionLabel="Apply" onCancel={() => undefined} {...props} />
    </form>,
  );
  return { onSubmit, view, button: screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement };
}

describe('DialogButtons disabledReason', () => {
  it('keeps the disabled action focusable and explains it by tooltip and description', () => {
    const { button } = renderButtons({ disabled: true, disabledReason: 'Open a photo first' });

    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('title')).toBe('Open a photo first');
    button.focus();
    expect(document.activeElement).toBe(button);

    const describedBy = button.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    const description = document.getElementById(describedBy!);
    expect(description?.textContent).toBe('Open a photo first');
    expect(description?.className).toContain('sr-only');
    // The label stays the action, not the reason; .btn owns the flat disabled state.
    expect(button.textContent).toBe('Apply');
    expect(button.className.split(' ')).toContain('btn');
    expect(button.className).not.toMatch(/cursor-not-allowed|opacity-40|opacity-50/);
  });

  it('does not submit the form when the focusable disabled action is clicked', () => {
    // Implicit submission (Enter in a field) is dispatched as a click on the
    // default button, so refusing the click refuses both.
    const { button, onSubmit } = renderButtons({ disabled: true, disabledReason: 'Open a photo first' });

    fireEvent.click(button);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('drops the reason once the action is enabled', () => {
    const { button, onSubmit } = renderButtons({ disabled: false, disabledReason: 'Open a photo first' });

    expect(button.getAttribute('aria-disabled')).toBeNull();
    expect(button.getAttribute('title')).toBeNull();
    expect(button.getAttribute('aria-describedby')).toBeNull();
    expect(screen.queryByText('Open a photo first')).toBeNull();
    fireEvent.click(button);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('keeps native disabled when no reason is given', () => {
    const { button } = renderButtons({ disabled: true });

    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-disabled')).toBeNull();
    expect(button.getAttribute('aria-describedby')).toBeNull();
  });
});

it('keeps focus on the action when its reason clears', () => {
  const view = render(<DialogButtons actionLabel="Apply" disabled disabledReason="Open a photo first" onCancel={() => undefined} />);
  const button = screen.getByRole('button', { name: 'Apply' });
  button.focus();
  view.rerender(<DialogButtons actionLabel="Apply" disabled={false} disabledReason="Open a photo first" onCancel={() => undefined} />);
  expect(screen.getByRole('button', { name: 'Apply' })).toBe(button);
  expect(document.activeElement).toBe(button);
});

describe('DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS', () => {
  it('relies on .btn for the flat disabled state while keeping hover fill and press suppressed', () => {
    const tokens = DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS.split(' ');
    expect(tokens).toEqual(expect.arrayContaining(['btn', 'btn-ghost', 'aria-disabled:hover:bg-transparent',
      'aria-disabled:active:scale-100']));
    expect(DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS).not.toMatch(/cursor-not-allowed|opacity-40|opacity-50/);
  });
});
