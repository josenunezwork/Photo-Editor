import { useLayoutEffect, useState } from 'react';
import { isCutOut, type SmallPhoto } from '@/lib/automation/generalImage/seeThroughPhoto';
import type { Document } from '@/model/Document';
import { sampleAskPhotoPreviewPixels } from '@/ui/automation/agentRun/creative/partner/askPhotoPreview';

const SMALL_EDGE = 256;

/** A small picture of the open photo if a good part of it is see-through. Null for a solid photo, and while nothing `asks`. */
export function useCutOut(photo: Document | null, asks: boolean): SmallPhoto | null {
  const [read, setRead] = useState<Readonly<{ photo: Document; cutOut: SmallPhoto | null }> | null>(null);
  const known = read !== null && read.photo === photo;
  // Before the card is painted, so that a Send it cannot keep is never seen.
  useLayoutEffect(() => {
    if (!asks || photo === null || known) return;
    const small = sampleAskPhotoPreviewPixels(undefined, SMALL_EDGE);
    setRead({ photo, cutOut: small !== null && isCutOut(small) ? small : null });
  }, [asks, photo, known]);
  return asks && known ? read.cutOut : null;
}
