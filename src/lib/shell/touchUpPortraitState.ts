import { create } from 'zustand';

import { shopReadyPort } from '@/lib/shell/shopReadyState';

interface TouchUpPortraitDialogState {
  readonly asked: boolean;
  readonly open: boolean;
}

/** Whether Filter ▸ Touch Up Portrait… is open. The dialog and its math load on first use. */
export const useTouchUpPortraitDialog = create<TouchUpPortraitDialogState>(() => ({ asked: false, open: false }));

export const openTouchUpPortrait = (): void => {
  const port = shopReadyPort();
  if (port?.editIsActive()) port.notify('Finish the current edit first', 'refused');
  else useTouchUpPortraitDialog.setState({ asked: true, open: true });
};

export const closeTouchUpPortrait = (): void => {
  useTouchUpPortraitDialog.setState({ open: false });
};
