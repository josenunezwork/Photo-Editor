import { create } from 'zustand';

import { shopReadyPort } from '@/lib/shell/shopReadyState';

interface ColorOldPhotoDialogState {
  readonly asked: boolean;
  readonly open: boolean;
}

/** Whether Image ▸ Repair & Detail ▸ Color an Old Photo… is open. Window and worker load on first use. */
export const useColorOldPhotoDialog = create<ColorOldPhotoDialogState>(() => ({ asked: false, open: false }));

export const openColorOldPhoto = (): void => {
  const port = shopReadyPort();
  if (port?.editIsActive()) port.notify('Finish the current edit first', 'refused');
  else useColorOldPhotoDialog.setState({ asked: true, open: true });
};

export const closeColorOldPhoto = (): void => {
  useColorOldPhotoDialog.setState({ open: false });
};
