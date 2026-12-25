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

interface SizeNewsState {
  /** The tabs of the sizes a change has not reached, with their names. */
  readonly behind: ReadonlyMap<string, string>;
  /** The size that has the change: null while there is nothing to bring. */
  readonly from: { readonly tabId: string; readonly title: string } | null;
  readonly updating: boolean;
}

/** What the open sizes of one picture have for each other. What finds it out loads once such a picture is open. */
export const useSizeNews = create<SizeNewsState>(() => ({ behind: new Map(), from: null, updating: false }));

let update: (() => void) | null = null;
export function registerSizeUpdate(run: () => void): () => void {
  update = run;
  return () => { if (update === run) update = null; };
}
/** Brings the change to every other open size, in one press. */
export const updateSizes = (): void => { update?.(); };
