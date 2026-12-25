import { create } from 'zustand';

interface AnotherSizeDialogState {
  readonly asked: boolean;
  readonly open: boolean;
  /** A size to start with, chosen already and with the whole photo in it: what Canvas Size hands over. */
  readonly fitInto: { readonly width: number; readonly height: number } | null;
}

/** Whether Image ▸ Same in Another Size is open. The dialog and all it works with load on first use. */
export const useAnotherSizeDialog = create<AnotherSizeDialogState>(() => ({ asked: false, open: false, fitInto: null }));

export const openAnotherSize = (): void => { useAnotherSizeDialog.setState({ asked: true, open: true, fitInto: null }); };
export const fitPhotoInto = (fitInto: { readonly width: number; readonly height: number }): void => { useAnotherSizeDialog.setState({ asked: true, open: true, fitInto }); };
export const closeAnotherSize = (): void => { useAnotherSizeDialog.setState({ open: false }); };
