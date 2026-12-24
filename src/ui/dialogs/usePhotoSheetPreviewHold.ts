import { useEffect } from 'react';

import { holdPassingPreview, releasePassingPreviewWhenCleared } from '@/lib/shell/canvasDraftPresence';

/** While a dialog previews its own change on the photo, that preview is not a draft waiting behind the Ask button. */
export function usePhotoSheetPreviewHold(): void {
  useEffect(() => {
    holdPassingPreview(true);
    return releasePassingPreviewWhenCleared;
  }, []);
}
