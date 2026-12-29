import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';

import { noteCanvasDraft, refreshCanvasDraftLabels, registerCanvasDraftUndo, type CanvasDraft } from '@/lib/shell/canvasDraftUndo';
import { useEditorStore } from '@/state/editorStore';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { AskMessage } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import type { AskDiscardedDraft, UseAskDiscardedDraftResult } from '@/ui/automation/agentRun/creative/partner/useAskDiscardedDraft';
import type { AskDocumentConversation, AskRestoredKeepDraftState } from './askDocumentConversations';
import { reattachRestoredKeepDraft } from './askRedoneKeep';

export type AskHeldDraft = Readonly<{ requests: readonly string[]; strength: number | null; turns: readonly string[]; restoredKeepDraft?: AskRestoredKeepDraftState }>;
export type AskDiscardedDeviceDraft = AskDiscardedDraft<null, undefined, undefined, AskHeldDraft>;

const UNDO_OWNER = 'ask-draft';

interface AskDraftUndo {
  /** The open photo Ask works on, or null while Ask shows something else. */
  readonly photo: string | null;
  /** Read at the press, not from the last render: the draft on the photo, by its id. */
  readonly draft: () => string | null;
  /** Ask is at work on a request and has no answer yet. */
  readonly isReading: () => boolean;
  /** The draft of a Keep that was just undone is being made again: nobody asked for it, so it is no step of Undo yet. */
  readonly isKeepReturning: () => boolean;
  readonly stop: () => void;
  /** Discards the draft; false when it could not, after saying so. */
  readonly putAway: () => boolean;
  /** The draft put away last still waits for Bring back. */
  readonly canReturn: () => boolean;
  readonly bringBack: () => boolean;
  /** The draft brought back is being made again. */
  readonly isReturning: () => boolean;
}

/** Ask's draft, and Ask while it reads, as the newest step of Undo: the draft goes, and the edit before it stays. Redo is Bring back. */
export function useAskDraftUndo(input: AskDraftUndo): void {
  const latest = useRef(input);
  latest.current = input;
  const broughtBack = useRef(false);
  const read = useRef((): CanvasDraft | null => {
    const { photo, draft, isReading, isKeepReturning, isReturning } = latest.current;
    if (photo === null) return null;
    const open = draft();
    if (open !== null) broughtBack.current = false;
    if (isReading()) return isKeepReturning() && !broughtBack.current ? null : { kind: UNDO_OWNER, label: 'Ask Request', mark: 'reading' };
    const mark = open ?? (broughtBack.current && isReturning() ? 'returning' : null);
    return mark === null ? null : { kind: UNDO_OWNER, label: 'Ask Draft', mark };
  }).current;
  const { photo } = input, reading = input.isReading(), draft = input.draft(), returns = input.canReturn(), returning = input.isReturning();
  useEffect(() => {
    if (photo === null) return undefined;
    broughtBack.current = false;
    const release = registerCanvasDraftUndo({
      read,
      stepBack: () => {
        if (latest.current.isReading()) { latest.current.stop(); return undefined; }
        if (latest.current.draft() === null || !latest.current.putAway()) return undefined;
        return {
          canRestore: () => (latest.current.photo === photo && latest.current.canReturn() ? true : 'never'),
          restore: () => (broughtBack.current = latest.current.bringBack()),
        };
      },
    }, UNDO_OWNER);
    return () => { release(); noteCanvasDraft(null, UNDO_OWNER); };
  }, [photo, read]);
  useEffect(() => { noteCanvasDraft(read(), UNDO_OWNER); }, [draft, photo, read, reading, returning]);
  // The menu's Redo names the draft until its way back has ended.
  useEffect(() => { refreshCanvasDraftLabels(); }, [returns]);
}

/**
 * Bring back: the draft Discard just took off comes back as an unkept draft, staged on the device from the requests
 * that made it (no History, no engine, nothing spent). Its turns read as a draft again. Returns the draft's id.
 */
export function bringBackAskDraft({ live, slot, conversation, setMessages, restage }: {
  readonly live: CreativePartnerCanvasSessionV1 | null;
  readonly slot: UseAskDiscardedDraftResult<AskDiscardedDeviceDraft>;
  readonly conversation: AskDocumentConversation;
  readonly setMessages: Dispatch<SetStateAction<readonly AskMessage[]>>;
  readonly restage: (live: CreativePartnerCanvasSessionV1, held: AskHeldDraft) => void;
}): string | null {
  const current = live?.client.getView();
  if (!live || !current || current.currentDraft || current.execution !== 'idle') return null;
  const held = slot.bringBack();
  if (!held?.payload) return null;
  reattachRestoredKeepDraft(conversation, held.payload.restoredKeepDraft, useEditorStore.getState().history);
  const restoredTurns = new Set(held.payload.turns);
  setMessages(messages => messages.map(message => restoredTurns.has(message.id) ? { ...message, discarded: undefined, unkept: true } : message));
  restage(live, held.payload);
  return held.draftId;
}
