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
  it('keeps every action available, with the one primary last, when its footer wraps', async () => {
    const user = userEvent.setup();
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: true, resolve, title: 'Untitled' }} />);

    const footer = screen.getByRole('button', { name: 'Cancel' }).parentElement;
    const actions = [...(footer?.querySelectorAll('button') ?? [])];

    expect(footer?.className).toContain('flex-wrap');
    expect(actions.map((action) => action.textContent)).toEqual(['Close Without Saving', 'Cancel', 'Save and Close']);
    // Save is the primary; the destructive close keeps a danger outline, not a fill.
    expect(actions[2].className).toContain('bg-action');
    expect(actions[0].className).toContain('border-danger');
    expect(actions[0].className).not.toContain('bg-danger-action');
    // 44px below `md` and the shipped 32px above it, matching every other dialog
    // footer. Asserted on both halves: 'min-h-8' alone is a substring of
    // 'md:min-h-8', so it would pass whether or not the phone target exists.
    expect(actions.every((action) => action.className.includes('min-h-11'))).toBe(true);
    expect(actions.every((action) => action.className.includes('md:min-h-8'))).toBe(true);
    expect(actions.every((action) => action.className.includes('whitespace-nowrap'))).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Close without saving' }));
    expect(resolve).toHaveBeenCalledWith('discard');
  });

  it('names Save Project As when this document has no file to write back to', () => {
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: false, resolve, title: 'Untitled' }} />);

    const description = screen.getByRole('alertdialog').textContent ?? '';

    // Split into short sentences, with every fact of the old 31-word one kept.
    expect(description).toContain(CLOSE_DOCUMENT_DIALOG_COPY.description('Untitled'));
    expect(screen.getByText(CLOSE_DOCUMENT_DIALOG_COPY.noFile)).toBeTruthy();
    expect(screen.getByText(CLOSE_DOCUMENT_DIALOG_COPY.saveProjectAs)).toBeTruthy();
    expect(description).toContain('no file on this device');
    expect(description).toContain('Cancel and use Save Project As…');
    expect(description).toContain('Save Project As…');
    expect(description).toContain('Save and Close is unavailable');
    // The clause tests/e2e/editor-canary.spec.ts matches on is still present.
    expect(description).toContain('Unsaved changes will be lost');
    expect(screen.queryByRole('button', { name: 'Save and Close' })).toBeNull();
    // With no save route the destructive close is the primary, last, filled.
    const discard = screen.getByRole('button', { name: 'Close without saving' });
    expect(discard.className).toContain('bg-danger-action');
    expect(discard.parentElement?.lastElementChild).toBe(discard);
  });

  it('keeps the short sentence when the document can be saved in place', () => {
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: true, resolve, title: 'Untitled' }} />);

    const description = screen.getByRole('alertdialog').textContent ?? '';

    expect(description).toContain(CLOSE_DOCUMENT_DIALOG_COPY.description('Untitled'));
    expect(description).not.toContain('Save Project As…');
    expect(description).not.toContain(CLOSE_DOCUMENT_DIALOG_COPY.noFile);
    expect(screen.getByRole('button', { name: 'Save and Close' })).toBeTruthy();
  });

  it('routes an inactive tab with its exact file capability back through that tab before saving', async () => {
    const user = userEvent.setup();
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: false, canSwitchToSave: true, resolve, title: 'Inactive' }} />);

    expect(screen.getByRole('alertdialog').textContent).toContain(CLOSE_DOCUMENT_DIALOG_COPY.description('Inactive'));
    expect(screen.getByRole('alertdialog').textContent).toContain(CLOSE_DOCUMENT_DIALOG_COPY.switchToSave);
    expect(screen.queryByRole('button', { name: 'Save and Close' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Switch to Tab to Save' }));
    expect(resolve).toHaveBeenCalledWith('switch-to-save');
  });
});
