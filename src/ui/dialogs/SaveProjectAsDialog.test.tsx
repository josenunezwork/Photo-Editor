// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { installPlatformHost, webPlatformHost } from '@/lib/platform/host/platformHost';
import type { ProjectSaveOutcome, ProjectSaveOutcomeObserver } from '@/lib/project/projectSaveOutcome';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { SaveProjectAsDialog } from './SaveProjectAsDialog';
import { SAVE_PROJECT_AS_DIALOG_COPY } from './SaveProjectAsDialog.copy';

afterEach(() => {
  cleanup();
  installPlatformHost(webPlatformHost);
});

describe('SaveProjectAsDialog button words', () => {
  it('uses the title verb: Save Copy on desktop, Save Copy as Download on the web', () => {
    expect(SAVE_PROJECT_AS_DIALOG_COPY.title.startsWith('Save ')).toBe(true);
    renderDialog();
    expect(screen.getByRole('button', { name: 'Save Copy as Download' })).toBeTruthy();
    cleanup();

    installPlatformHost({ ...webPlatformHost, files: { reveal: async () => undefined } } as unknown as Parameters<typeof installPlatformHost>[0]);
    renderDialog();
    expect(screen.getByRole('button', { name: 'Save Copy' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Download Copy' })).toBeNull();
  });
});

function renderDialog({
  copyReason,
  fileName = 'Untitled',
  isCurrentVisit = () => true,
  onFileNameChange = vi.fn(),
  onOpenChange = vi.fn(),
  onSubmit = vi.fn(async () => true),
  projectCopy,
  replacesOpenedFile,
}: Partial<Parameters<typeof SaveProjectAsDialog>[0]> = {}) {
  render(
    <TooltipProvider>
      <SaveProjectAsDialog
        copyReason={copyReason}
        fileName={fileName}
        isCurrentVisit={isCurrentVisit}
        onFileNameChange={onFileNameChange}
        onOpenChange={onOpenChange}
        onSubmit={onSubmit}
        open
        projectCopy={projectCopy}
        replacesOpenedFile={replacesOpenedFile}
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

  it('says the person chooses the file, and shows no error when they cancel that', async () => {
    Object.assign(window, { showSaveFilePicker: vi.fn() });
    try {
      const user = userEvent.setup();
      const onOpenChange = vi.fn();
      renderDialog({ onOpenChange, onSubmit: vi.fn(async () => false), replacesOpenedFile: true });
      expect(screen.getByText(SAVE_PROJECT_AS_DIALOG_COPY.copyNote).textContent).toContain('You choose where to keep the file.');

      await user.click(screen.getByRole('button', { name: 'Save Copy' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Save Copy' }).getAttribute('aria-disabled')).toBe('false'));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(onOpenChange).not.toHaveBeenCalled();
    } finally {
      delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    }
  });

  it('keeps the dialog open and reports a rejected save', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderDialog({ onOpenChange, onSubmit: vi.fn(async () => { throw new Error('Storage quota exceeded.'); }) });

    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));

    expect((await screen.findByRole('alert')).textContent).toBe(SAVE_PROJECT_AS_DIALOG_COPY.unsuccessfulSave);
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
    await screen.findByRole('status');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.savingAction }));
    const saving = await screen.findByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.savingAction }) as HTMLButtonElement;
    expect(saving.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.cancelAction }).getAttribute('aria-disabled')).toBe('true');
    expect((screen.getByRole('textbox', { name: 'File name' }) as HTMLInputElement).readOnly).toBe(true);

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
    await screen.findByRole('status');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.savingAction }));
    screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.savingAction }).blur();
    expect(document.activeElement).toBe(document.body);
    const overlay = screen.getByRole('dialog').previousElementSibling as HTMLElement;
    fireEvent.pointerDown(overlay);
    fireEvent.click(overlay);

    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.savingAction })));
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

    // The save toast is z-notice and this dialog's overlay is z-dialog, so this alert is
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
    const first = 'Wait for the current document action to finish before saving.';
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

    // One sentence, both consequences.
    const copyNote = screen.getByText(SAVE_PROJECT_AS_DIALOG_COPY.copyNote);
    expect(copyNote.textContent).toContain('downloads a copy');
    expect(copyNote.textContent).toContain('Save stops updating');
  });

  it('shows the download name only when it differs from the typed name', () => {
    renderDialog({ fileName: 'Retouch.gimpshop' });
    const field = screen.getByRole('textbox', { name: SAVE_PROJECT_AS_DIALOG_COPY.fileName });
    expect(screen.queryByText('Downloads as Retouch.gimpshop')).toBeNull();
    expect(field.getAttribute('aria-describedby')).toBeNull();
    cleanup();

    renderDialog({ fileName: 'Hero: edit?' });
    expect(screen.getByText('Downloads as Hero_ edit_.gimpshop')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: SAVE_PROJECT_AS_DIALOG_COPY.fileName }).getAttribute('aria-describedby'))
      .toBe('save-project-file-name-preview');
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


describe('Save Project As receipt ownership', () => {
  it('keeps the first delivery receipt terminal and requires a new visit for another copy', async () => {
    const user = userEvent.setup();
    const receipt: ProjectSaveOutcome = {
      fileName: 'reviewed.gimpshop', delivery: 'download-requested', editorCompletion: 'needs-review',
    };
    const onSubmit = vi.fn(async (_onRefusal: (reason: string) => void, onOutcome: ProjectSaveOutcomeObserver) => {
      onOutcome(receipt);
      onOutcome({ ...receipt, fileName: 'unrelated.gimpshop', delivery: 'on-disk' });
      return false;
    });
    const onOpenChange = vi.fn();
    renderDialog({ onSubmit, onOpenChange });
    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));
    expect(await screen.findByText(SAVE_PROJECT_AS_DIALOG_COPY.delivery(receipt))).toBeTruthy();
    expect(screen.getByText(SAVE_PROJECT_AS_DIALOG_COPY.browserCaveat)).toBeTruthy();
    expect(screen.getByText(SAVE_PROJECT_AS_DIALOG_COPY.needsReview)).toBeTruthy();
    expect(screen.queryByText(/unrelated.gimpshop/u)).toBeNull();
    expect((screen.getByRole('textbox', { name: SAVE_PROJECT_AS_DIALOG_COPY.fileName }) as HTMLInputElement).readOnly).toBe(true);
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.doneAction }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('ignores held delivery and completion after its visit departs', async () => {
    const user = userEvent.setup();
    let current = true;
    let settle!: (complete: boolean) => void;
    let report!: ProjectSaveOutcomeObserver;
    const held = new Promise<boolean>((resolve) => { settle = resolve; });
    const onSubmit = vi.fn((_onRefusal: (reason: string) => void, onOutcome: ProjectSaveOutcomeObserver) => {
      report = onOutcome;
      return held;
    });
    const onOpenChange = vi.fn();
    renderDialog({ isCurrentVisit: () => current, onSubmit, onOpenChange });
    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));
    current = false;
    const receipt: ProjectSaveOutcome = { fileName: 'old.gimpshop', delivery: 'download-requested', editorCompletion: 'complete' };
    await act(async () => { report(receipt); settle(true); await held; });
    expect(screen.queryByText(SAVE_PROJECT_AS_DIALOG_COPY.delivery(receipt))).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.submit(screen.getByRole('textbox', { name: SAVE_PROJECT_AS_DIALOG_COPY.fileName }).closest('form')!);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe('SaveProjectAsDialog platform words', () => {
  const desktopHost = {
    ...webPlatformHost,
    files: { reveal: async () => undefined },
  } as unknown as Parameters<typeof installPlatformHost>[0];

  it('keeps browser download wording on the web', async () => {
    const user = userEvent.setup();
    installPlatformHost(webPlatformHost);
    expect(SAVE_PROJECT_AS_DIALOG_COPY.projectCopyNote).toBe(
      'Download an editable .gimpshop file. The photo in your project keeps its current version.',
    );
    expect(SAVE_PROJECT_AS_DIALOG_COPY.detachedCopyNote).toBe(
      'Download the open photo as an editable .gimpshop file.',
    );
    expect(SAVE_PROJECT_AS_DIALOG_COPY.newProjectCopyVisit).toBe(
      'Choose Save a Copy as File again to request another download.',
    );
    expect(SAVE_PROJECT_AS_DIALOG_COPY.browserCaveat).toBe(
      'Check that the file arrived in your browser downloads. The browser owns the copy, and the editor cannot confirm its arrival.',
    );
    expect(SAVE_PROJECT_AS_DIALOG_COPY.newVisit).toBe(
      'To request another copy, open Save Project As again.',
    );
    expect(SAVE_PROJECT_AS_DIALOG_COPY.copyNote).toBe(
      'This downloads a copy, and Save stops updating any file on this device that this document was opened from.',
    );
    expect(SAVE_PROJECT_AS_DIALOG_COPY.savingStatus).toBe(
      'Preparing project copy for download…',
    );

    const receipt: ProjectSaveOutcome = {
      fileName: 'hero.gimpshop',
      delivery: 'download-requested',
      editorCompletion: 'needs-review',
    };
    const onSubmit = vi.fn(async (_onRefusal: (reason: string) => void, onOutcome: ProjectSaveOutcomeObserver) => {
      onOutcome(receipt);
      return true;
    });
    renderDialog({ fileName: 'hero.gimpshop', onSubmit, projectCopy: true });
    expect(screen.getByText(SAVE_PROJECT_AS_DIALOG_COPY.projectCopyNote)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Save Copy as Download' }));
    expect(await screen.findByText(SAVE_PROJECT_AS_DIALOG_COPY.browserCaveat)).toBeTruthy();
    expect(screen.getByText(SAVE_PROJECT_AS_DIALOG_COPY.newProjectCopyVisit)).toBeTruthy();
  });

  it('uses desktop save wording with no arrival-confirmation or download-request prose', async () => {
    const user = userEvent.setup();
    installPlatformHost(desktopHost);
    expect(SAVE_PROJECT_AS_DIALOG_COPY.projectCopyNote).toBe(
      'Save an editable copy as a .gimpshop file. The photo in your project keeps its current version.',
    );
    expect(SAVE_PROJECT_AS_DIALOG_COPY.detachedCopyNote).toBe(
      'Save the open photo as an editable .gimpshop file.',
    );
    expect(SAVE_PROJECT_AS_DIALOG_COPY.newProjectCopyVisit).toBe(
      'Choose Save a Copy as File again to save another copy.',
    );
    expect(SAVE_PROJECT_AS_DIALOG_COPY.browserCaveat).toBe('Saved to Downloads.');
    expect(SAVE_PROJECT_AS_DIALOG_COPY.newVisit).toBe(
      'To save another copy, open Save Project As again.',
    );
    expect(SAVE_PROJECT_AS_DIALOG_COPY.copyNote).toBe(
      'This saves a copy to Downloads, and Save stops updating any file on this device that this document was opened from.',
    );
    expect(SAVE_PROJECT_AS_DIALOG_COPY.savingStatus).toBe('Preparing project copy…');

    const desktopStrings = [
      SAVE_PROJECT_AS_DIALOG_COPY.projectCopyNote,
      SAVE_PROJECT_AS_DIALOG_COPY.detachedCopyNote,
      SAVE_PROJECT_AS_DIALOG_COPY.newProjectCopyVisit,
      SAVE_PROJECT_AS_DIALOG_COPY.browserCaveat,
      SAVE_PROJECT_AS_DIALOG_COPY.newVisit,
      SAVE_PROJECT_AS_DIALOG_COPY.copyNote,
      SAVE_PROJECT_AS_DIALOG_COPY.savingStatus,
    ];
    for (const line of desktopStrings) {
      expect(line, line).not.toMatch(/browser|confirm its arrival|request another download/iu);
    }

    const receipt: ProjectSaveOutcome = {
      fileName: 'hero.gimpshop',
      delivery: 'download-requested',
      editorCompletion: 'needs-review',
    };
    const onSubmit = vi.fn(async (_onRefusal: (reason: string) => void, onOutcome: ProjectSaveOutcomeObserver) => {
      onOutcome(receipt);
      return true;
    });
    renderDialog({ fileName: 'hero.gimpshop', onSubmit, projectCopy: true });
    expect(
      screen.getByText('Save an editable copy as a .gimpshop file. The photo in your project keeps its current version.'),
    ).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Save Copy' }));
    expect(await screen.findByText('Saved to Downloads.')).toBeTruthy();
    expect(screen.getByText('Choose Save a Copy as File again to save another copy.')).toBeTruthy();
    expect(screen.queryByText(/cannot confirm its arrival/iu)).toBeNull();
    expect(screen.queryByText(/request another download/iu)).toBeNull();
  });

  it('does not claim Saved to Downloads on desktop when delivery is unconfirmed', async () => {
    const user = userEvent.setup();
    installPlatformHost(desktopHost);
    const receipt: ProjectSaveOutcome = {
      fileName: 'hero.gimpshop',
      delivery: 'download-unconfirmed',
      editorCompletion: 'needs-review',
    };
    const onSubmit = vi.fn(async (_onRefusal: (reason: string) => void, onOutcome: ProjectSaveOutcomeObserver) => {
      onOutcome(receipt);
      return true;
    });
    renderDialog({ fileName: 'hero.gimpshop', onSubmit, projectCopy: true });
    await user.click(screen.getByRole('button', { name: 'Save Copy' }));
    expect(await screen.findByText(/could not be confirmed/u)).toBeTruthy();
    expect(screen.queryByText('Saved to Downloads.')).toBeNull();
  });
});

describe('SaveProjectAsDialog dialogParts visual language', () => {
  it('renders a DialogIconTile header, document subtitle, borderless field, one plain note, and quiet/filled footer buttons', () => {
    const previousDocument = useEditorStore.getState().document;
    useEditorStore.setState({ document: createBlankDocument(960, 720, 'studio-ceramic') });
    try {
      renderDialog({ fileName: 'studio-ceramic.gimpshop' });
      const dialog = screen.getByRole('dialog', { name: SAVE_PROJECT_AS_DIALOG_COPY.title });
      expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
      expect(screen.getByText('studio-ceramic · 960 × 720 · .gimpshop')).toBeTruthy();

      const field = screen.getByRole('textbox', { name: SAVE_PROJECT_AS_DIALOG_COPY.fileName });
      expect(field.className).toContain('bg-control-fill');
      expect(field.className).not.toContain('bg-input');
      expect(field.className).not.toContain('border-border');

      const cancelButton = screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.cancelAction });
      expect(cancelButton.className).not.toContain('border-border');
      expect(cancelButton.className).not.toContain('bg-input');

      const primaryButton = screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction });
      expect(primaryButton.className).toContain('bg-action');
      expect(primaryButton.className).toContain('text-on-action');
      expect(primaryButton.className).not.toContain('bg-accent-muted');

      // The consequence is one sentence in plain view, not folded behind a disclosure.
      expect(screen.getByText(SAVE_PROJECT_AS_DIALOG_COPY.copyNote).closest('details')).toBeNull();
      expect(screen.queryByText('Details')).toBeNull();
    } finally {
      useEditorStore.setState({ document: previousDocument });
    }
  });

  it('warns about the opened file only when there is one, and closes itself after a settled save', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const onSubmit = vi.fn(async (_onRefusal: (reason: string) => void, onOutcome: ProjectSaveOutcomeObserver) => {
      onOutcome({ fileName: 'new.gimpshop', delivery: 'download-requested', editorCompletion: 'complete' });
      return true;
    });
    renderDialog({ fileName: 'new.gimpshop', onOpenChange, onSubmit, replacesOpenedFile: false });
    expect(screen.getByText(SAVE_PROJECT_AS_DIALOG_COPY.detachedCopyNote)).toBeTruthy();
    expect(screen.queryByText(/Save stops updating/u)).toBeNull();

    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));
    // The save's notice says where the file went, so there is no second screen to dismiss.
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false));
    expect(screen.queryByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.doneAction })).toBeNull();
  });

  it.each([
    ['an unconfirmed delivery', { delivery: 'download-unconfirmed', editorCompletion: 'complete' }, true],
    ['unfinished editor steps', { delivery: 'on-disk', editorCompletion: 'needs-review' }, true],
    ['a save that reported failure', { delivery: 'on-disk', editorCompletion: 'complete' }, false],
    ['a stated reason', { delivery: 'on-disk', editorCompletion: 'complete', reason: 'The tab changed.' }, true],
  ] as const)('stays open with one button after %s', async (_label, result, complete) => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const onSubmit = vi.fn(async (_onRefusal: (reason: string) => void, onOutcome: ProjectSaveOutcomeObserver) => {
      onOutcome({ fileName: 'new.gimpshop', ...result });
      return complete;
    });
    renderDialog({ fileName: 'new.gimpshop', onOpenChange, onSubmit });
    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));
    const done = await screen.findByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.doneAction });
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.cancelAction })).toBeNull();
    await user.click(done);
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('submits the form via Enter in the filename input when the submit button is in the pinned footer', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => true);
    const onOpenChange = vi.fn();
    renderDialog({ fileName: 'studio-ceramic.gimpshop', onOpenChange, onSubmit });

    await user.keyboard('{Enter}');

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('renders post-save receipts as a DialogChecklist and updates the header tile tone', async () => {
    const user = userEvent.setup();
    const receipt: ProjectSaveOutcome = {
      fileName: 'studio-ceramic.gimpshop',
      delivery: 'download-requested',
      editorCompletion: 'needs-review',
    };
    const onSubmit = vi.fn(async (_onRefusal: (reason: string) => void, onOutcome: ProjectSaveOutcomeObserver) => {
      onOutcome(receipt);
      return true;
    });
    renderDialog({ fileName: 'studio-ceramic.gimpshop', onSubmit });
    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));

    const resultList = await screen.findByRole('list', { name: 'Save result' });
    expect(within(resultList).getByText(SAVE_PROJECT_AS_DIALOG_COPY.delivery(receipt))).toBeTruthy();
    expect(screen.getByRole('dialog').querySelector('[data-dialog-icon-tile="warn"]')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'What happens' })).toBeNull();
  });

  it('uses warn tone when opened for a detached photo copy', () => {
    renderDialog({ copyReason: 'Removed from Catalogue.', projectCopy: true });
    expect(screen.getByRole('dialog').querySelector('[data-dialog-icon-tile="warn"]')).toBeTruthy();
    expect(screen.getByText('Removed from Catalogue.')).toBeTruthy();
  });
});
