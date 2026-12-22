import { useState } from 'react';
import type { AskMessage } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { clearAskTurns, putBackAskTurns } from '@/ui/automation/agentRun/creative/partner/askSessionMessages';
import { ASK_STEP_COPY } from '@/ui/automation/agentRun/creative/partner/askStepCopy';

interface ClearedThread { readonly key: string; readonly left: ReadonlySet<string>; readonly line: string; readonly undo: () => void }

/**
 * Clear in Ask's thread and its Undo. Clear takes effect at once, in storage too; what was cleared is held here, in
 * memory, until the next request, another thread or Ask closing. It changes the thread only: History, the kept edits
 * and what Ask remembers of them stay as they are.
 */
export function useAskClearedThread({ threadKey, messages, setMessages }: Readonly<{
  threadKey: string;
  messages: readonly AskMessage[];
  setMessages: (update: (current: readonly AskMessage[]) => readonly AskMessage[]) => unknown;
}>) {
  const [held, setHeld] = useState<ClearedThread | null>(null);
  const standing = held !== null && held.key === threadKey && messages.every(message => message.role !== 'user' || held.left.has(message.id));
  return {
    /** Clears these settled turns of a photo's thread. */
    clearEarlier: (ids: readonly string[]) => {
      const before = messages, left = clearAskTurns(before, ids);
      if (left.length === before.length) return;
      setMessages(current => clearAskTurns(current, ids));
      setHeld({ key: threadKey, left: new Set(left.map(message => message.id)), line: ASK_STEP_COPY.cleared,
        undo: () => { setMessages(current => putBackAskTurns(before, current, ids)); } });
    },
    /** Runs a clear of the whole thread; `clear` hands back what undoes it. */
    clearAll: (clear: () => () => void) => {
      setHeld({ key: threadKey, left: new Set(), line: ASK_STEP_COPY.conversationCleared, undo: clear() });
    },
    cleared: standing ? { line: held.line, undo: () => { setHeld(null); held.undo(); } } : null,
  };
}
