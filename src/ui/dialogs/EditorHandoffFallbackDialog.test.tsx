// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_PINNED_FOOTER_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';

import { EditorHandoffFallbackDialog } from './EditorHandoffFallbackDialog';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderDialog(overrides: Partial<Parameters<typeof EditorHandoffFallbackDialog>[0]> = {}) {
  const onCopyAgain = vi.fn();
  const onDownload = vi.fn();
  const onOpenChange = vi.fn();
  const props = {
    onCopyAgain,
    onDownload,
    onOpenChange,
    open: true,
    text: 'Editor handoff pack\nSections: Workspace, Document status',
    ...overrides,
  };

  render(
    <TooltipProvider>
      <EditorHandoffFallbackDialog {...props} />
    </TooltipProvider>,
  );

  return { onCopyAgain, onDownload, onOpenChange };
}

describe('EditorHandoffFallbackDialog', () => {
  it('renders a warn DialogIconTile header, subtitle stats, and pinned single-row footer', () => {
    renderDialog();

    const dialog = screen.getByRole('dialog', { name: 'Full Editor Report' });
    const scoped = within(dialog);

    const tile = dialog.querySelector('[data-dialog-icon-tile="warn"]');
    expect(tile).not.toBeNull();
    expect(scoped.getByText('Clipboard blocked · 2 lines · 56 characters')).toBeTruthy();

    // Pinned footer sits outside the body and holds one filled primary + two quiet secondaries.
    const primary = scoped.getByRole('button', { name: 'Copy Again' });
    const close = scoped.getByRole('button', { name: 'Close' });
    const saveText = scoped.getByRole('button', { name: 'Save Text' });

    const footer = primary.parentElement;
    expect(footer).not.toBeNull();
    expect(footer?.className).toContain(DIALOG_PINNED_FOOTER_CLASS);
    expect(footer?.className).not.toContain('sticky');

    expect(primary.className).toContain(DIALOG_SUBMIT_BUTTON_CLASS);
    expect(primary.className).not.toContain('bg-accent-muted');
    expect(close.className).toContain(DIALOG_CANCEL_BUTTON_CLASS);
    expect(saveText.className).toContain(DIALOG_ACTION_HEIGHT_CLASS);
    expect(saveText.className).toContain('mr-auto');
    expect(saveText.className).not.toContain('bg-input');
    expect(saveText.className).not.toContain('border-border');
  });

  it('moves initial focus from the header close button to the primary Copy Again action', () => {
    renderDialog();

    const copyAgain = screen.getByRole('button', { name: 'Copy Again' });
    const headerClose = screen.getByRole('button', { name: 'Close Full Editor Report dialog' });

    expect(document.activeElement).toBe(copyAgain);
    expect(document.activeElement).not.toBe(headerClose);
  });

  it('styles the read-only report field as a borderless bg-control-fill surface and selects all on focus', () => {
    renderDialog({ text: 'Line one\nLine two' });

    const textarea = screen.getByRole('textbox', { name: 'Editor handoff pack text' }) as HTMLTextAreaElement;
    expect(textarea.readOnly).toBe(true);
    expect(textarea.value).toBe('Line one\nLine two');
    expect(textarea.className).toContain('bg-control-fill');
    expect(textarea.className).not.toContain('bg-input');
    expect(textarea.className).not.toContain('border-border');

    const describedBy = textarea.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)?.textContent).toContain('select all');

    const selectSpy = vi.spyOn(textarea, 'select');
    fireEvent.focus(textarea);
    expect(selectSpy).toHaveBeenCalledTimes(1);
  });

  it('wires Copy Again, Save Text, Close, and Escape callbacks cleanly', async () => {
    const user = userEvent.setup();
    const { onCopyAgain, onDownload, onOpenChange } = renderDialog();

    await user.click(screen.getByRole('button', { name: 'Copy Again' }));
    expect(onCopyAgain).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Save Text' }));
    expect(onDownload).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);

    onOpenChange.mockClear();
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('keeps all rendered typography at or above 11 px and mounts nothing when closed', () => {
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: 'Full Editor Report' });
    for (const el of Array.from(dialog.querySelectorAll('*'))) {
      const classes = typeof el.className === 'string' ? el.className : '';
      expect(classes).not.toMatch(/text-\[(?:[0-9]|10)px\]/);
    }

    cleanup();
    renderDialog({ open: false });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
