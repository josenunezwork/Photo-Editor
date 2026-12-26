import { create } from 'zustand';

/** Boot seam between Image ▸ Screenshot…, the offer bar, and the lazy Screenshot dialog. */
export const useScreenshotStudio = create<{ readonly asked: boolean; readonly open: boolean }>(() => ({
  asked: false,
  open: false,
}));

export const openScreenshotStudio = (): void => { useScreenshotStudio.setState({ asked: true, open: true }); };
export const closeScreenshotStudio = (): void => { useScreenshotStudio.setState({ open: false }); };
