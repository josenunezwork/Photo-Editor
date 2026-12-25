import { create } from 'zustand';

/** Whether Image ▸ Same in Another Size is open. The dialog and all it works with load on first use. */
export const useAnotherSizeDialog = create<{ readonly asked: boolean; readonly open: boolean }>(() => ({ asked: false, open: false }));

export const openAnotherSize = (): void => { useAnotherSizeDialog.setState({ asked: true, open: true }); };
export const closeAnotherSize = (): void => { useAnotherSizeDialog.setState({ open: false }); };
