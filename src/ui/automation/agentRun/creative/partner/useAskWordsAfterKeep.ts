import { useEffect, useRef } from 'react';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { ASK_COPY } from './askCopy';
import { handOnPress } from './askPress';
import type { AskKeepControl } from './useAskKeep';

/** How long words sent over an edit may wait for that edit to become the photo. */
const AFTER_KEEP_MS = 30_000;

/**
 * Words sent over an edit that still waits for Keep: they go once the edit is the photo, as any request does. Until then
 * they stay in the box, so a Keep that fails leaves them there. Changed words, or a photo that takes too long to come
 * back, wait for a press of their own.
 */
export function useAskWordsAfterKeep(words: string, ready: boolean, submit: () => void) {
  const waiting = useRef<Readonly<{ words: string; at: number }> | null>(null);
  useEffect(() => {
    const next = waiting.current;
    if (!next) return;
    if (words !== next.words || Date.now() - next.at > AFTER_KEEP_MS) { waiting.current = null; return; }
    if (!ready) return;
    waiting.current = null;
    handOnPress(next.at, submit);
  });
  return {
    waits: (): boolean => waiting.current !== null,
    drop: (): void => { waiting.current = null; },
    /** Lets the words wait for this Keep; false from it means nothing was kept. */
    after: (keep?: Promise<boolean>): void => {
      const mine = { words, at: Date.now() };
      waiting.current = mine;
      void keep?.then(kept => { if (!kept && waiting.current === mine) waiting.current = null; });
    },
  };
}

/** Send over a draft of this device that nobody kept, for words that need a new picture (`keepsDraftFirst`): the draft is kept first. */
export function useAskSendAfterDraft({ words, draftWaits, view, keepControl, canSubmit, contextStands, rebind, dismiss, submit, refuse }: Readonly<{
  words: string;
  draftWaits: boolean;
  view: Pick<CreativeAssignmentViewV1, 'publication' | 'sourceStatus'>;
  keepControl: AskKeepControl;
  canSubmit: boolean;
  /** The words in the box belong to the photo as it is now. */
  contextStands: boolean;
  rebind: () => void;
  dismiss: () => void;
  submit: () => void;
  refuse: (reason: string) => void;
}>): () => void {
  const next = useAskWordsAfterKeep(words, canSubmit && !draftWaits, submit);
  useEffect(() => {
    if (!next.waits()) return;
    if (draftWaits) {
      if (keepControl.failure !== null || !keepControl.pending && view.publication === 'refused') next.drop();
      // The draft's own check was still running at the press.
      else if (keepControl.canKeep) keepControl.keep();
    } else if (view.sourceStatus === 'current' && !contextStands) rebind();
  });
  return () => {
    if (next.waits()) return;
    if (keepControl.canKeep) { next.after(); keepControl.keep(); }
    else if (keepControl.samePhoto) { next.after(); dismiss(); }
    else if (keepControl.checking || keepControl.pending) next.after();
    else refuse(keepControl.reason ?? ASK_COPY.failedAction);
  };
}
