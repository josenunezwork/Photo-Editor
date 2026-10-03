import { useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import { createPaletteReviewController } from './paletteReviewController';

export function usePaletteReview() {
  const controller = useMemo(createPaletteReviewController, []);
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useLayoutEffect(() => controller.connect(), [controller]);
  return { controller, snapshot };
}
