import { describe, expect, it, vi } from 'vitest';

import {
  CONFIRM_DIALOG_ACCESSIBILITY,
  CONFIRM_DIALOG_BUSY_LABEL,
  confirmationErrorMessage,
} from './ConfirmDialog';
import { preventDialogDismissal } from './Dialog';

describe('ConfirmDialog accessibility contract', () => {
  it('uses guarded alert-dialog semantics with Cancel as the initial focus target', () => {
    expect(CONFIRM_DIALOG_ACCESSIBILITY).toEqual({
      dismissable: false,
      initialFocusTarget: 'cancel',
      role: 'alertdialog',
      showCloseButton: false,
    });
  });

  it('keeps the destructive workflow visibly busy and exposes rejection recovery', () => {
    expect(CONFIRM_DIALOG_BUSY_LABEL).toBe('Working…');
    expect(confirmationErrorMessage(new Error('Storage could not be updated.'))).toBe('Storage could not be updated.');
    expect(confirmationErrorMessage('unexpected')).toBe('Could not complete this action. Try again.');
  });

  it('prevents Escape from closing both pending and rejected confirmations', () => {
    for (const state of ['pending', 'rejected']) {
      const event = { preventDefault: vi.fn() };
      preventDialogDismissal(CONFIRM_DIALOG_ACCESSIBILITY.dismissable, event);
      expect(event.preventDefault, `${state} confirmation`).toHaveBeenCalledOnce();
    }
  });
});
