// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CloseDocumentDialog } from './CloseDocumentDialog';
import { CLOSE_DOCUMENT_DIALOG_COPY } from './CloseDocumentDialog.copy';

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

  it('names Save Project As when this document has no file to write back to', () => {
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: false, resolve, title: 'Untitled' }} />);

    const description = screen.getByRole('alertdialog').textContent ?? '';

    expect(description).toContain(CLOSE_DOCUMENT_DIALOG_COPY.descriptionWithoutSave('Untitled'));
    expect(description).toContain('Save Project As…');
    expect(description).toContain('Save and Close is unavailable');
    // The clause tests/e2e/editor-canary.spec.ts matches on is still present.
    expect(description).toContain('Unsaved changes will be lost');
    expect(screen.queryByRole('button', { name: 'Save and Close' })).toBeNull();
  });

  it('keeps the short sentence when the document can be saved in place', () => {
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: true, resolve, title: 'Untitled' }} />);

    const description = screen.getByRole('alertdialog').textContent ?? '';

    expect(description).toContain(CLOSE_DOCUMENT_DIALOG_COPY.description('Untitled'));
    expect(description).not.toContain('Save Project As…');
    expect(screen.getByRole('button', { name: 'Save and Close' })).toBeTruthy();
  });

  it('routes an inactive tab with its exact file capability back through that tab before saving', async () => {
    const user = userEvent.setup();
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: false, canSwitchToSave: true, resolve, title: 'Inactive' }} />);

    expect(screen.getByRole('alertdialog').textContent).toContain(
      CLOSE_DOCUMENT_DIALOG_COPY.descriptionSwitchToSave('Inactive'),
    );
    expect(screen.queryByRole('button', { name: 'Save and Close' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Switch to Tab to Save' }));
    expect(resolve).toHaveBeenCalledWith('switch-to-save');
  });
});
