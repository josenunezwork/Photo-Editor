import { useLayoutEffect, useRef } from 'react';
import type { AskExperienceProps } from './AskExperience';

/**
 * Words begun while a request runs or while Ask re-reads and restores a changed photo follow what that renewal makes:
 * when it settles they move to that view, so an Enter pressed meanwhile sends them. A photo that changed under words
 * begun on an earlier view still asks for a review (`stale` stays true). Returns the note to take on every change of
 * the box's words.
 */
export function useAskWordsFollowRun({ running, renewing = false, stale, view, draft, onDraftChange }: Readonly<{
  running: boolean;
  renewing?: boolean;
  stale: boolean;
}> & Pick<AskExperienceProps, 'view' | 'draft' | 'onDraftChange'>): (text: string) => void {
  const follows = useRef(false);
  const fromChanged = useRef(false);
  const sessionId = useRef(view.sessionId);
  const photoReloading = renewing || view.sourceStatus === 'changed';
  const reloading = running || photoReloading;
  useLayoutEffect(() => {
    if (sessionId.current !== view.sessionId) {
      sessionId.current = view.sessionId;
      follows.current = false;
      fromChanged.current = false;
      return;
    }
    if (draft.text.length === 0) { follows.current = false; fromChanged.current = false; return; }
    // Words already in the box before the photo changed must never follow the new photo.
    if (view.sourceStatus === 'changed' && !fromChanged.current) { follows.current = false; return; }
    if (!follows.current || reloading || view.sourceStatus !== 'current') return;
    const allowDigestChange = fromChanged.current;
    follows.current = false;
    fromChanged.current = false;
    if (!stale) return;
    if (!allowDigestChange && draft.context !== null && draft.context.sourceDigest !== view.inputContext?.sourceDigest) return;
    onDraftChange({ text: draft.text, context: view.inputContext });
  }, [running, renewing, stale, view.sessionId, view.sourceStatus, view.inputContext, draft, onDraftChange, reloading]);
  return text => {
    if (draft.text.length === 0 || text.length === 0) {
      follows.current = text.length > 0 && reloading;
      fromChanged.current = text.length > 0 && photoReloading;
    }
  };
}
