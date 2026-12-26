import { create } from 'zustand';

import { shopReadyPort } from '@/lib/shell/shopReadyState';

interface ChooseByEyeDialogState {
  readonly asked: boolean;
  readonly open: boolean;
}

const BUSY_MESSAGE = 'Finish the edit in progress first.';

/** Whether Image ▸ Choose by Eye… is open. The dialog and its math load on first use. */
export const useChooseByEyeDialog = create<ChooseByEyeDialogState>(() => ({ asked: false, open: false }));

export const openChooseByEye = (): void => {
  const port = shopReadyPort();
  if (port?.editIsActive()) {
    port.notify(BUSY_MESSAGE, 'refused');
    return;
  }
  useChooseByEyeDialog.setState({ asked: true, open: true });
};

export const closeChooseByEye = (): void => {
  useChooseByEyeDialog.setState({ open: false });
};
