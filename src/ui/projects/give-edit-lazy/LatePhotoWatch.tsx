import { useEffect, useRef } from 'react';

import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { watchForLatePhotos } from './givenEdits';

/** Offers a project's given edit to photos that join it later, on whatever screen the app is. */
export function LatePhotoWatch() {
  const showToast = useCanvasActions()?.showToast;
  const latest = useRef(showToast);
  useEffect(() => { latest.current = showToast; }, [showToast]);
  useEffect(() => watchForLatePhotos(() => latest.current), []);
  return null;
}
