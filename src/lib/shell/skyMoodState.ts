import { create } from 'zustand';

interface SkyMoodDialogState {
  readonly asked: boolean;
  readonly open: boolean;
}

/** Whether Image ▸ Repair & Detail ▸ Sky… is open. The dialog and sky math load on first use. */
export const useSkyMoodDialog = create<SkyMoodDialogState>(() => ({ asked: false, open: false }));

export const openSkyMood = (): void => {
  useSkyMoodDialog.setState({ asked: true, open: true });
};

export const closeSkyMood = (): void => {
  useSkyMoodDialog.setState({ open: false });
};
