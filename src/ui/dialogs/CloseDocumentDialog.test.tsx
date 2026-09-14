// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CloseDocumentDialog } from './CloseDocumentDialog';

afterEach(() => {
  cleanup();
});

describe('CloseDocumentDialog', () => {
  it('keeps every action available in source order when its footer wraps', async () => {
    const user = userEvent.setup();
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: true, resolve, title: 'Untitled' }} />);

    const actions = [
      screen.getByRole('button', { name: 'Cancel' }),
      screen.getByRole('button', { name: 'Save and Close' }),
      screen.getByRole('button', { name: 'Close without saving' }),
    ];
    const footer = actions[0].parentElement;

    expect(footer?.className).toContain('flex-wrap');
    expect(actions.map((action) => action.textContent)).toEqual(['Cancel', 'Save and Close', 'Close Without Saving']);
    // 44px below `md` and the shipped 32px above it, matching every other dialog
    // footer. Asserted on both halves: 'min-h-8' alone is a substring of
    // 'md:min-h-8', so it would pass whether or not the phone target exists.
    expect(actions.every((action) => action.className.includes('min-h-11'))).toBe(true);
    expect(actions.every((action) => action.className.includes('md:min-h-8'))).toBe(true);
    expect(actions.every((action) => action.className.includes('whitespace-nowrap'))).toBe(true);

    await user.click(actions[2]);
    expect(resolve).toHaveBeenCalledWith('discard');
  });
});
