// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { SaveProjectAsDialog } from './SaveProjectAsDialog';
import { SAVE_PROJECT_AS_DIALOG_COPY } from './SaveProjectAsDialog.copy';

afterEach(() => {
  cleanup();
});

function renderDialog({
  fileName = 'Untitled',
  onFileNameChange = vi.fn(),
  onOpenChange = vi.fn(),
  onSubmit = vi.fn(async () => true),
}: Partial<Parameters<typeof SaveProjectAsDialog>[0]> = {}) {
  render(
    <TooltipProvider>
      <SaveProjectAsDialog
        fileName={fileName}
        onFileNameChange={onFileNameChange}
        onOpenChange={onOpenChange}
        onSubmit={onSubmit}
        open
      />
    </TooltipProvider>,
  );

  return { onFileNameChange, onOpenChange, onSubmit };
}

describe('SaveProjectAsDialog', () => {
  it('closes only after a successful save outcome', async () => {
    const user = userEvent.setup();
    let resolveSave: ((value: boolean) => void) | null = null;
    const save = new Promise<boolean>((resolve) => {
      resolveSave = resolve;
    });
    const onSubmit = vi.fn(() => save);
    const onOpenChange = vi.fn();
    renderDialog({ onOpenChange, onSubmit });

    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));
    expect((await screen.findByRole('status')).textContent).toBe(SAVE_PROJECT_AS_DIALOG_COPY.savingStatus);
    expect(onOpenChange).not.toHaveBeenCalled();

    await act(async () => {
      resolveSave?.(true);
      await save;
    });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('keeps the name and dialog open when saving returns false', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderDialog({ fileName: 'Campaign', onOpenChange, onSubmit: vi.fn(async () => false) });

    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));

    expect((await screen.findByRole('alert')).textContent).toBe(SAVE_PROJECT_AS_DIALOG_COPY.unsuccessfulSave);
    expect((screen.getByRole('textbox', { name: 'File name' }) as HTMLInputElement).value).toBe('Campaign');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('keeps the dialog open and reports a rejected save', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderDialog({ onOpenChange, onSubmit: vi.fn(async () => { throw new Error('Storage quota exceeded.'); }) });

    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));

    expect((await screen.findByRole('alert')).textContent).toBe('Storage quota exceeded.');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('prevents duplicate saves and dismissal while saving', async () => {
    const user = userEvent.setup();
    let resolveSave: ((value: boolean) => void) | null = null;
    const save = new Promise<boolean>((resolve) => {
      resolveSave = resolve;
    });
    const onSubmit = vi.fn(() => save);
    const onOpenChange = vi.fn();
    renderDialog({ onOpenChange, onSubmit });

    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));
    const savingStatus = await screen.findByRole('status');
    expect(document.activeElement).toBe(savingStatus);
    const saving = await screen.findByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.savingAction }) as HTMLButtonElement;
    expect(saving.disabled).toBe(true);
    expect((screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.cancelAction }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('textbox', { name: 'File name' }) as HTMLInputElement).disabled).toBe(true);

    await user.click(saving);
    await user.keyboard('{Escape}');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();

    await act(async () => {
      resolveSave?.(false);
      await save;
    });
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('keeps focus in the dialog after an outside click while saving', async () => {
    const user = userEvent.setup();
    const save = new Promise<boolean>(() => {});
    renderDialog({ onSubmit: vi.fn(() => save) });

    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));
    const savingStatus = await screen.findByRole('status');
    expect(document.activeElement).toBe(savingStatus);
    savingStatus.blur();
    expect(document.activeElement).toBe(document.body);
    const overlay = screen.getByRole('dialog').previousElementSibling as HTMLElement;
    fireEvent.pointerDown(overlay);
    fireEvent.click(overlay);

    await waitFor(() => expect(document.activeElement).toBe(savingStatus));
  });

  it('allows ordinary cancellation before submitting', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const onSubmit = vi.fn(async () => true);
    renderDialog({ onOpenChange, onSubmit });

    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.cancelAction }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('shows the reason the save reported instead of the generic sentence', async () => {
    const user = userEvent.setup();
    const downloaded = 'Downloaded campaign.gimpshop, but the tab changed during save and remains unsaved.';
    const onSubmit = vi.fn(async (onRefusal: (reason: string) => void) => {
      onRefusal(downloaded);
      return false;
    });
    renderDialog({ fileName: 'Campaign', onSubmit });

    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));

    // The save toast is z-30 and this dialog's overlay is z-50, so this alert is
    // the only sentence the user can read — and "not saved" was false here: the
    // bytes reached the browser's download.
    expect((await screen.findByRole('alert')).textContent).toBe(downloaded);
    expect((await screen.findByRole('alert')).textContent).not.toBe(SAVE_PROJECT_AS_DIALOG_COPY.unsuccessfulSave);
  });

  it('falls back to the generic sentence only when the save reported no reason', async () => {
    const user = userEvent.setup();
    renderDialog({ onSubmit: vi.fn(async () => false) });

    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));

    expect((await screen.findByRole('alert')).textContent).toBe(SAVE_PROJECT_AS_DIALOG_COPY.unsuccessfulSave);
  });

  it('never carries a previous attempt’s reason into the next one', async () => {
    const user = userEvent.setup();
    const first = 'Wait for the pending document operation before saving.';
    let attempt = 0;
    const onSubmit = vi.fn(async (onRefusal: (reason: string) => void) => {
      attempt += 1;
      if (attempt === 1) onRefusal(first);
      return false;
    });
    renderDialog({ onSubmit });
    const save = screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction });

    await user.click(save);
    expect((await screen.findByRole('alert')).textContent).toBe(first);

    // The second refusal reports nothing, so the generic sentence must return —
    // a stale reason from the first attempt would be a new lie.
    await user.click(save);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(SAVE_PROJECT_AS_DIALOG_COPY.unsuccessfulSave));
  });

  it('warns before the gesture that a copy is a download and ends in-place saving', () => {
    renderDialog();

    const archiveNote = screen.getByText(SAVE_PROJECT_AS_DIALOG_COPY.archiveNote);
    const copyNote = screen.getByText(SAVE_PROJECT_AS_DIALOG_COPY.copyNote);

    // One bordered block, not a second one: the dialog's height barely moves at
    // a phone width, and the two sentences read as one note.
    expect(copyNote.parentElement).toBe(archiveNote.parentElement);
    expect(archiveNote.parentElement?.className).toContain('border-border');
  });

  it('gives its hand-rolled footer the same phone-sized targets as the shared one', () => {
    renderDialog();

    for (const name of [SAVE_PROJECT_AS_DIALOG_COPY.cancelAction, SAVE_PROJECT_AS_DIALOG_COPY.saveAction]) {
      const action = screen.getByRole('button', { name });
      expect(action.className).toContain('min-h-11');
      expect(action.className).toContain('md:min-h-8');
    }
  });
});
