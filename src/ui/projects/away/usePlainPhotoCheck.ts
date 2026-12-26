import { useEffect, useState } from 'react';
import type { LibraryProject } from '@/lib/library/types';

/** Every photo has to be read before the question can be left out, so a larger project is asked at once, as before. */
export const PLAIN_CHECK_MAX_PHOTOS = 24;

/** `plain`: the look can run on all of these photos with no model. `needs`: at least one may need it, or nobody can tell. */
export type PlainPhotoVerdict = 'checking' | 'plain' | 'needs';

/**
 * Whether the suggested look's photos all answer without the look model, read on this device while the model is not
 * here. `photosKey` names the photos' stored content: a photo that arrives or changes is a new question.
 */
export function usePlainPhotoCheck(project: LibraryProject, photoIds: readonly string[], photosKey: string, active: boolean): PlainPhotoVerdict {
  const [answer, setAnswer] = useState<{ readonly key: string; readonly plain: boolean } | null>(null);
  const possible = photoIds.length > 0 && project.documents.length <= PLAIN_CHECK_MAX_PHOTOS;
  const known = answer?.key === photosKey;
  useEffect(() => {
    if (!active || !possible || known) return;
    const controller = new AbortController();
    const say = (plain: boolean) => { if (!controller.signal.aborted) setAnswer({ key: photosKey, plain }); };
    void import('./plainPhotoCheck').then(check => check.everyPhotoIsPlain(project, photoIds, check.SUGGESTED_LOOK, controller.signal)).then(say, () => say(false));
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `photosKey` stands for the project and its photos; a rename must not start over.
  }, [active, possible, known, photosKey]);
  if (!possible) return 'needs';
  return known ? (answer.plain ? 'plain' : 'needs') : 'checking';
}
