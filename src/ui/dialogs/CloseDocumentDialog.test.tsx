// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DOCUMENT_PAGING_COPY } from '@/ui/canvas/hooks/documentPagingCopy';
import { CloseDocumentDialog } from './CloseDocumentDialog';
import { CLOSE_DOCUMENT_DIALOG_COPY } from './CloseDocumentDialog.copy';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';

afterEach(() => {
  cleanup();
});

describe('CloseDocumentDialog', () => {
  it('cancels on Escape and never discards', async () => {
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: true, resolve, title: 'Photo' }} />);
    await userEvent.keyboard('{Escape}');
    expect(resolve).toHaveBeenCalledExactlyOnceWith('cancel');
  });

  it.each([false, true])('gives the detached photo a primary file copy action, storage pressure=%s', storagePressure => {
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: false, canSaveCopy: true, copyRequired: true,
      storagePressure, feedback: PROJECT_LINKED_COPY.photoRemoved('Catalogue'), resolve, title: 'Photo' }} />);
    expect(screen.getByRole('status').textContent).toBe(PROJECT_LINKED_COPY.photoRemoved('Catalogue'));
    expect(screen.queryByRole('button', { name: PROJECT_LINKED_COPY.saveTo('Catalogue') })).toBeNull();
    expect(screen.queryByRole('button', { name: CLOSE_DOCUMENT_DIALOG_COPY.saveAndClose })).toBeNull();
    expect(screen.queryByText('Changes go to Catalogue.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: PROJECT_LINKED_COPY.saveCopy }));
    expect(resolve).toHaveBeenCalledExactlyOnceWith('save-copy');
  });

  it.each([false, true])('uses Save and Close for a linked photo and names the project in the body, canSave=%s', canSave => {
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave, saveToProject: 'Sample products', resolve, title: 'Photo' }} />);
    expect(screen.queryByRole('button', { name: PROJECT_LINKED_COPY.saveTo('Sample products') })).toBeNull();
    expect(screen.getByText('Changes go to Sample products.')).toBeTruthy();
    const dialogText = screen.getByRole('alertdialog').textContent ?? '';
    expect(dialogText).not.toContain(CLOSE_DOCUMENT_DIALOG_COPY.downloadNotice);
    const saveButton = screen.getByRole('button', { name: 'Save and Close' });
    expect(saveButton.className).toContain('bg-action');
    expect(saveButton.parentElement?.lastElementChild).toBe(saveButton);
    fireEvent.click(saveButton);
    expect(resolve).toHaveBeenCalledExactlyOnceWith('save-to-project');
  });
  it('keeps every action available, with the one primary last, when its footer wraps', async () => {
    const user = userEvent.setup();
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: true, resolve, title: 'Untitled' }} />);

    const footer = screen.getByRole('button', { name: 'Cancel' }).parentElement;
    const actions = [...(footer?.querySelectorAll('button') ?? [])];

    expect(footer?.className).toContain('flex-wrap');
    expect(actions.map((action) => action.textContent)).toEqual(['Close Without Saving', 'Cancel', 'Save and Close']);
    // Save is the primary; the destructive close is a quiet danger link on the far left, not a fill.
    expect(actions[2].className).toContain('bg-action');
    expect(actions[0].className).toContain('text-ai-error-raised');
    expect(actions[0].className).toContain('mr-auto');
    expect(actions[0].className).not.toContain('bg-danger-action');
    expect(actions[0].className).not.toContain('border');
    // Cancel stays quiet: no border, no fill at rest.
    expect(actions[1].className).not.toContain('border');
    // 44px below `md` and the shipped 32px above it, matching every other dialog
    // footer. Asserted on both halves: 'min-h-8' alone is a substring of
    // 'md:min-h-8', so it would pass whether or not the phone target exists.
    expect(actions.every((action) => action.className.includes('min-h-11'))).toBe(true);
    expect(actions.every((action) => action.className.includes('md:min-h-8'))).toBe(true);
    expect(actions.every((action) => action.className.includes('whitespace-nowrap'))).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Close Without Saving' }));
    expect(resolve).toHaveBeenCalledWith('discard');
  });

  it('offers a direct copy action without offering Save and Close for an imported image', async () => {
    const user = userEvent.setup();
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: false, resolve, title: 'Untitled' }} />);

    expect(screen.getByText(CLOSE_DOCUMENT_DIALOG_COPY.downloadNotice)).toBeTruthy();
    expect(CLOSE_DOCUMENT_DIALOG_COPY.downloadNotice).toBe(
      'Save a Copy downloads a file. This document stays open until you close it.',
    );
    expect(screen.queryByRole('button', { name: 'Save and Close' })).toBeNull();
    const copy = screen.getByRole('button', { name: CLOSE_DOCUMENT_DIALOG_COPY.saveCopy });
    expect(copy.className).toContain('bg-action');
    expect(copy.parentElement?.lastElementChild).toBe(copy);
    expect(screen.getByRole('button', { name: 'Close Without Saving' }).className).not.toContain('bg-danger-action');
    await user.click(copy);
    expect(resolve).toHaveBeenCalledWith('save-copy');
    expect(resolve).not.toHaveBeenCalledWith('discard');
  });

  it('draws discard as the borderless filled danger primary, last, when nothing can be saved', async () => {
    const user = userEvent.setup();
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: false, canSaveCopy: false, resolve, title: 'Untitled' }} />);
    const discard = screen.getByRole('button', { name: 'Close Without Saving' });
    expect(discard.className).toContain('bg-danger-action');
    expect(discard.className).not.toContain('border');
    expect(discard.className).not.toContain('ring-inset');
    expect(discard.parentElement?.lastElementChild).toBe(discard);
    expect(discard.closest('[role="alertdialog"]')?.querySelector('[data-dialog-icon-tile="danger"]')).not.toBeNull();
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(cancel.className).not.toContain('border');
    await user.click(discard);
    expect(resolve).toHaveBeenCalledWith('discard');
  });

  it('shows the copy outcome and keeps Cancel available for the next close decision', async () => {
    const user = userEvent.setup();
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: false, resolve, title: 'Untitled', feedback: CLOSE_DOCUMENT_DIALOG_COPY.copyRequested }} />);
    expect(screen.getByRole('status').textContent).toBe(CLOSE_DOCUMENT_DIALOG_COPY.copyRequested);
    // The status line replaces the advice it has just answered; the warning stays.
    expect(screen.getByRole('button', { name: 'Save Another Copy' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: CLOSE_DOCUMENT_DIALOG_COPY.saveCopy })).toBeNull();
    expect(screen.queryByText(CLOSE_DOCUMENT_DIALOG_COPY.downloadNotice)).toBeNull();
    expect(screen.getByText('“Untitled” has unsaved changes. They will be lost if you close without saving.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(resolve).toHaveBeenCalledWith('cancel');
    expect(resolve).not.toHaveBeenCalledWith('discard');
  });

  it('shows a danger header naming the document and a header × that cancels, never discards', async () => {
    const user = userEvent.setup();
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: true, resolve, title: 'Beach' }} />);
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.querySelector('[data-dialog-icon-tile="danger"]')).not.toBeNull();
    expect(dialog.querySelector('[data-close-document-thumb]')).not.toBeNull();
    expect(screen.getByText('Beach')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Close Close Document dialog' }));
    expect(resolve).toHaveBeenCalledExactlyOnceWith('cancel');
  });

  it('shows the document thumbnail when the request carries one', () => {
    render(<CloseDocumentDialog request={{ canSave: true, resolve: vi.fn(), thumbnail: 'data:image/png;base64,AA==', title: 'Beach' }} />);
    expect(screen.getByRole('alertdialog').querySelector('[data-close-document-thumb] img')?.getAttribute('src')).toBe('data:image/png;base64,AA==');
  });

  it('does not offer a copy when the request has no matching document', () => {
    render(<CloseDocumentDialog request={{ canSave: false, canSaveCopy: false, resolve: vi.fn(), title: 'Unavailable' }} />);
    expect(screen.queryByRole('button', { name: CLOSE_DOCUMENT_DIALOG_COPY.saveCopy })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });

  it('keeps the short sentence when the document can be saved in place', () => {
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: true, saveFileName: 'beach.gimpshop', resolve, title: 'Untitled' }} />);

    const description = screen.getByRole('alertdialog').textContent ?? '';

    expect(description).toContain(CLOSE_DOCUMENT_DIALOG_COPY.description('Untitled'));
    expect(screen.queryByRole('button', { name: CLOSE_DOCUMENT_DIALOG_COPY.saveCopy })).toBeNull();
    expect(description).not.toContain(CLOSE_DOCUMENT_DIALOG_COPY.downloadNotice);
    // Save and Close writes over a file, so the dialog says which one.
    expect(description).toContain('Changes go to “beach.gimpshop”.');
    expect(screen.getByRole('button', { name: 'Save and Close' })).toBeTruthy();
  });

  it('routes an inactive tab with its exact file capability back through that tab before saving', async () => {
    const user = userEvent.setup();
    const resolve = vi.fn();
    render(<CloseDocumentDialog request={{ canSave: false, canSwitchToSave: true, resolve, title: 'Inactive' }} />);

    expect(screen.getByRole('alertdialog').textContent).toContain(CLOSE_DOCUMENT_DIALOG_COPY.description('Inactive'));
    expect(screen.getByRole('alertdialog').textContent).toContain(CLOSE_DOCUMENT_DIALOG_COPY.switchToSave('Inactive'));
    const text = screen.getByRole('alertdialog').textContent ?? '';
    expect(text).toContain('another tab');
    expect(text).not.toContain('recheck');
    expect(screen.queryByRole('button', { name: 'Switch to Tab to Save' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save and Close' }));
    expect(resolve).toHaveBeenCalledWith('switch-to-save');
  });
});

it('offers keeping work or saving when local storage is full, with no destructive shortcut', async () => {
  const resolve = vi.fn();
  const user = userEvent.setup();
  render(<CloseDocumentDialog request={{ canSave: true, storagePressure: true, resolve, title: 'Photo' }} />);
  expect(screen.getByText(DOCUMENT_PAGING_COPY.unavailable)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Close Without Saving' })).toBeNull();
  expect(screen.getByRole('button', { name: DOCUMENT_PAGING_COPY.saveAndClose })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: DOCUMENT_PAGING_COPY.keepWorking }));
  expect(resolve).toHaveBeenCalledWith('cancel');
});

it('keeps an imported photo open until the person confirms the project download arrived', () => {
  const request = { canSave: false, storagePressure: true, resolve: vi.fn(), title: 'Photo' };
  const { rerender } = render(<CloseDocumentDialog request={request} />);
  expect(screen.queryByRole('button', { name: DOCUMENT_PAGING_COPY.savedClose })).toBeNull();
  expect(screen.getByRole('button', { name: CLOSE_DOCUMENT_DIALOG_COPY.saveCopy })).toBeTruthy();
  rerender(<CloseDocumentDialog request={{ ...request, feedback: CLOSE_DOCUMENT_DIALOG_COPY.copyRequested }} />);
  expect(screen.getByRole('button', { name: DOCUMENT_PAGING_COPY.savedClose })).toBeTruthy();
});
