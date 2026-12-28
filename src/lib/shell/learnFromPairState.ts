import { create } from 'zustand';

/** Whether Learn From a Pair is open. The window and its worker load on first use. */
export const useLearnFromPairDialog = create<{ readonly asked: boolean; readonly open: boolean }>(() => ({ asked: false, open: false }));

export const openLearnFromPair = (): void => { useLearnFromPairDialog.setState({ asked: true, open: true }); };
export const closeLearnFromPair = (): void => { useLearnFromPairDialog.setState({ open: false }); };
