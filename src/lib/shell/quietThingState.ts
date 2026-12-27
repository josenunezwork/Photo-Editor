import { create } from 'zustand';

interface QuietThingDialogState {
  readonly asked: boolean;
  readonly open: boolean;
}

/** Whether Filter ▸ Color ▸ Quiet a Thing… is open. The dialog and math load on first use. */
export const useQuietThingDialog = create<QuietThingDialogState>(() => ({ asked: false, open: false }));

export const openQuietThing = (): void => {
  useQuietThingDialog.setState({ asked: true, open: true });
};

export const closeQuietThing = (): void => {
  useQuietThingDialog.setState({ open: false });
};
