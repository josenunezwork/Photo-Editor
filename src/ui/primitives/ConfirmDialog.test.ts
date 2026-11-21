// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  CONFIRM_DIALOG_ACCESSIBILITY,
  CONFIRM_DIALOG_BUSY_LABEL,
  ConfirmDialog,
} from './ConfirmDialog';
import { CONFIRMATION_FAILED } from './confirmDialogCopy';
import { preventDialogDismissal } from './Dialog';

afterEach(cleanup);

describe('ConfirmDialog accessibility contract', () => {
  it('uses guarded alert-dialog semantics with Cancel as the initial focus target', () => {
    expect(CONFIRM_DIALOG_ACCESSIBILITY).toEqual({
      dismissable: false,
      initialFocusTarget: 'cancel',
      role: 'alertdialog',
      showCloseButton: false,
    });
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

  it('prevents Escape from closing both pending and rejected confirmations', () => {
    for (const state of ['pending', 'rejected']) {
      const event = { preventDefault: vi.fn() };
      preventDialogDismissal(CONFIRM_DIALOG_ACCESSIBILITY.dismissable, event);
      expect(event.preventDefault, `${state} confirmation`).toHaveBeenCalledOnce();
    }
  });
});
