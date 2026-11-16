import { useEffect, type Dispatch, type SetStateAction } from 'react';

import { retireNotificationLifetime, type EditorNotification } from '@/lib/platform/notifications';

export function useNotificationLifetimes(
  { inlineTextDraft, inlineTextDraftLocked, annotationPlacement, pixelProvenancePlacement }: {
    inlineTextDraft: boolean;
    inlineTextDraftLocked: boolean;
    annotationPlacement: boolean;
    pixelProvenancePlacement: boolean;
  },
  setToasts: Dispatch<SetStateAction<EditorNotification[]>>,
) {
  useEffect(() => {
    setToasts((current) => {
      let next = current;
      if (!inlineTextDraft) next = retireNotificationLifetime(next, 'inline-text-draft');
      if (!inlineTextDraft || !inlineTextDraftLocked) next = retireNotificationLifetime(next, 'inline-text-locked-draft');
      if (!annotationPlacement) next = retireNotificationLifetime(next, 'annotation-placement');
      if (!pixelProvenancePlacement) next = retireNotificationLifetime(next, 'pixel-provenance-placement');
      return next.length === current.length ? current : next;
    });
  }, [inlineTextDraft, inlineTextDraftLocked, annotationPlacement, pixelProvenancePlacement, setToasts]);
}
