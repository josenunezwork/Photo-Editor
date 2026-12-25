import { useEffect, useRef } from 'react';
import type { AskExperienceProps } from './AskExperience';

/**
 * Words begun while a request runs follow what it makes: when it settles they move to that view, so an Enter pressed
 * meanwhile sends them. A photo that changed under them still asks for a review (`stale` stays true). Returns the note
 * to take on every change of the box's words.
 */
export function useAskWordsFollowRun({ running, stale, view, draft, onDraftChange }: Readonly<{
  running: boolean;
  stale: boolean;
}> & Pick<AskExperienceProps, 'view' | 'draft' | 'onDraftChange'>): (text: string) => void {
  const follows = useRef(false);
  useEffect(() => {
    if (!follows.current || running || !stale || view.sourceStatus !== 'current') return;
    if (draft.context !== null && draft.context.sourceDigest !== view.inputContext?.sourceDigest) return;
    follows.current = false;
    onDraftChange({ text: draft.text, context: view.inputContext });
  }, [running, stale, view.sourceStatus, view.inputContext, draft, onDraftChange]);
  return text => { if (draft.text.length === 0 || text.length === 0) follows.current = text.length > 0 && running; };
}
