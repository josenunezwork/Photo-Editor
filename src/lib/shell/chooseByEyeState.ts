import { create } from 'zustand';

import { shopReadyPort } from '@/lib/shell/shopReadyState';

interface ChooseByEyeDialogState {
  readonly asked: boolean;
  readonly open: boolean;
}

/** Whether Image ▸ Choose by Eye… is open. The dialog and its math load on first use. */
export const useChooseByEyeDialog = create<ChooseByEyeDialogState>(() => ({ asked: false, open: false }));

export const openChooseByEye = (): void => {
  const port = shopReadyPort();
  if (port?.editIsActive()) port.notify('Finish the current edit first', 'refused');
  else useChooseByEyeDialog.setState({ asked: true, open: true });
};

export const closeChooseByEye = (): void => {
  useChooseByEyeDialog.setState({ open: false });
};
