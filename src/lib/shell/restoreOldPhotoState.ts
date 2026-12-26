import { create } from 'zustand';

interface RestoreOldPhotoDialogState {
  readonly asked: boolean;
  readonly open: boolean;
}

/** Whether Image ▸ Repair & Detail ▸ Restore Old Photo… is open. Dialog and worker load on first use. */
export const useRestoreOldPhotoDialog = create<RestoreOldPhotoDialogState>(() => ({ asked: false, open: false }));

export const openRestoreOldPhoto = (): void => {
  useRestoreOldPhotoDialog.setState({ asked: true, open: true });
};

export const closeRestoreOldPhoto = (): void => {
  useRestoreOldPhotoDialog.setState({ open: false });
};
