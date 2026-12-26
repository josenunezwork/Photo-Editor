import { create } from 'zustand';

interface CleanPageDialogState {
  readonly asked: boolean;
  readonly open: boolean;
}

/** Whether Image ▸ Repair & Detail ▸ Clean Up a Page… is open. The dialog and worker load on first use. */
export const useCleanPageDialog = create<CleanPageDialogState>(() => ({ asked: false, open: false }));

export const openCleanPage = (): void => {
  useCleanPageDialog.setState({ asked: true, open: true });
};

export const closeCleanPage = (): void => {
  useCleanPageDialog.setState({ open: false });
};
