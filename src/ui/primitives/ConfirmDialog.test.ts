import { describe, expect, it } from 'vitest';

import { CONFIRM_DIALOG_ACCESSIBILITY } from './ConfirmDialog';

describe('ConfirmDialog accessibility contract', () => {
  it('uses guarded alert-dialog semantics with Cancel as the initial focus target', () => {
    expect(CONFIRM_DIALOG_ACCESSIBILITY).toEqual({
      dismissable: false,
      initialFocusTarget: 'cancel',
      role: 'alertdialog',
      showCloseButton: false,
    });
  });
});
