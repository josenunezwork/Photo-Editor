import { create } from 'zustand';

interface ScreenshotStudioState {
  /** True once the person opened Screenshot… at least once, so the lazy chunk stays ready. */
  readonly asked: boolean;
  readonly open: boolean;
}

/**
 * Tiny startup seam between Image ▸ Screenshot…, the bottom offer line, and the lazy Screenshot studio.
 * The studio, detector, worker, and canvas overlay all load on demand.
 */
export const useScreenshotStudio = create<ScreenshotStudioState>(() => ({
  asked: false,
  open: false,
}));

export function openScreenshotStudio(): void {
  useScreenshotStudio.setState({ asked: true, open: true });
}

export function closeScreenshotStudio(): void {
  useScreenshotStudio.setState({ open: false });
}
