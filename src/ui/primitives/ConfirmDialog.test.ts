// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Trash2 } from 'lucide-react';

import {
  CONFIRM_ACTION_BUTTON_CLASS,
  CONFIRM_DANGER_BUTTON_CLASS,
  CONFIRM_DIALOG_ACCESSIBILITY,
  CONFIRM_DIALOG_BUSY_LABEL,
  ConfirmDialog,
} from './ConfirmDialog';
import { CONFIRMATION_FAILED, ConfirmDialogRefusal } from './confirmDialogCopy';
import { preventDialogDismissal } from './Dialog';

afterEach(cleanup);

describe('ConfirmDialog accessibility contract', () => {
  it('opens as an alert dialog with Cancel focused first and no close button', async () => {
    render(createElement(ConfirmDialog, { body: 'Remove the item?', confirmLabel: 'Remove', open: true, title: 'Remove Item', onConfirm: vi.fn(), onOpenChange: vi.fn() }));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' })));
    expect(screen.queryByRole('button', { name: /close/i })).toBeNull();
  });

  it('keeps the destructive dialog open with recovery copy after a rejection', async () => {
    expect(CONFIRM_DIALOG_BUSY_LABEL).toBe('Working…');
    const onOpenChange = vi.fn();
    render(createElement(ConfirmDialog, {
      body: 'Remove the item?', confirmLabel: 'Remove', open: true, title: 'Remove Item',
      onConfirm: vi.fn().mockRejectedValue(new Error('private/path 409')), onOpenChange,
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect((await screen.findByRole('alert')).textContent).toBe(CONFIRMATION_FAILED);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('shows an authored refusal with the recovery action available', async () => {
    const guidance = 'Unlock the target and try again.';
    const onOpenChange = vi.fn();
    render(createElement(ConfirmDialog, {
      body: 'Replace the item?', confirmLabel: 'Replace', open: true, title: 'Replace Item',
      onConfirm: vi.fn().mockRejectedValue(new ConfirmDialogRefusal(guidance)), onOpenChange,
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect((await screen.findByRole('alert')).textContent).toBe(guidance);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledOnce();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('blocks outside clicks on every confirmation; Escape is covered in ConfirmDialog.escape.test.tsx', () => {
    const event = { preventDefault: vi.fn() };
    preventDialogDismissal(CONFIRM_DIALOG_ACCESSIBILITY.dismissable, event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });
});

describe('ConfirmDialog tone, icon and facts', () => {
  const base = { confirmLabel: 'Clear History', onConfirm: vi.fn(), onOpenChange: vi.fn(), open: true, title: 'Clear History' };

  it('keeps the paragraph and the destructive primary by default', () => {
    render(createElement(ConfirmDialog, { ...base, body: 'You will not be able to undo earlier edits.' }));
    const dialog = screen.getByRole('alertdialog');
    const sentence = screen.getByText('You will not be able to undo earlier edits.');
    expect(sentence.className).not.toContain('sr-only');
    expect(dialog.getAttribute('aria-describedby')).toBe(sentence.id);
    expect(screen.getByRole('button', { name: 'Clear History' }).className).toBe(CONFIRM_DANGER_BUTTON_CLASS);
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('shows facts as a checklist while the body stays the accessible description', () => {
    render(createElement(ConfirmDialog, {
      ...base,
      body: 'You will not be able to undo earlier edits in this document.',
      facts: [
        { label: 'Undo steps removed', tone: 'danger', value: '12' },
        { label: 'Your photo stays as it is', tone: 'success', value: 'unchanged' },
      ],
      icon: Trash2,
      subtitle: 'scene',
    }));
    const dialog = screen.getByRole('alertdialog');
    const sentence = screen.getByText('You will not be able to undo earlier edits in this document.');
    expect(sentence.className).toBe('sr-only');
    expect(dialog.getAttribute('aria-describedby')).toBe(sentence.id);
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual(['Undo steps removed12', 'Your photo stays as it isunchanged']);
    expect(document.querySelector('[data-dialog-icon-tile]')?.getAttribute('data-dialog-icon-tile')).toBe('danger');
    expect(screen.getByText('scene').tagName).toBe('P');
  });

  it('uses the action primary for a non-destructive tone', () => {
    render(createElement(ConfirmDialog, { ...base, body: 'Replace the preset?', confirmLabel: 'Replace', tone: 'tool' }));
    expect(screen.getByRole('button', { name: 'Replace' }).className).toBe(CONFIRM_ACTION_BUTTON_CLASS);
  });
});
