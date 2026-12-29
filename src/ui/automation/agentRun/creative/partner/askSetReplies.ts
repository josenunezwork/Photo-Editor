import type { StoredAskSavedPhoto } from '@/lib/library/askPhotoConversations';
import { ASK_SET_GRID_COPY } from '@/ui/projects/askSetGridCopy';
import type { AskMessage } from './askPresentationTypes';

/** The id a Check Consistency fix's turn starts with; the stored thread keeps ids, so a reload still tells it from typed words. */
export const ASK_FIX_TURN = 'ask-fix';
/** Marks a turn answered from Ask's own work: its stored answer stands, whatever the same words would find now. */
export const ASK_WORK_TURN = 'ask-work';
/** Stands under such a turn while its Undo runs. */
export const ASK_WORK_UNDOING = 'Undoing…';
/** What a stored thread says of an Undo that never ended, because the app was closed under it. */
export const ASK_WORK_UNDO_UNFINISHED = 'Undo did not finish. The project shows what stands now.';

export type AskSetReplyHandler = (reply: string, drafted: boolean, actionId?: string, savedPhotos?: readonly StoredAskSavedPhoto[],
  /** The set closed: what was drafted is kept or gone, so the request holds no open draft. */ closed?: boolean) => void;

/** Preparation and follow-ups keep the request that started them, even after another request arrives. */
export function retainAskSetRequestReply(messages: readonly AskMessage[], requestId: string, reply: string, drafted: boolean, closed = false): readonly AskMessage[] {
  return messages.map(message => message.id === requestId && message.role === 'user' && !message.discarded
    ? { ...message, reply, replyDrafted: drafted, unkept: drafted && !closed } : message);
}

/** Button actions have their own entry; progress replaces only that action's words. */
export function retainAskSetActionReply(messages: readonly AskMessage[], actionId: string, reply: string, savedPhotos?: readonly StoredAskSavedPhoto[]): readonly AskMessage[] {
  const existing = messages.find(message => message.id === actionId && message.role === 'assistant');
  // An Undo said in words is answered in its own turn: the set's line would say it a second time.
  const asked = existing ? undefined : [...messages].reverse().find(message => message.role === 'user');
  if (asked?.id.startsWith(ASK_WORK_TURN) && asked.reply === ASK_WORK_UNDOING) return messages;
  if (!reply && !savedPhotos?.length) return existing ? messages.filter(message => message !== existing) : messages;
  return existing ? messages.map(message => message === existing ? { ...message, text: reply, ...(savedPhotos ? { savedPhotos } : {}) } : message)
    : [...messages, { id: actionId, role: 'assistant', text: reply, ...(savedPhotos ? { savedPhotos } : {}) }];
}

/** The drafts' own line, with the photos that were left out named after it. */
export function withMatchNote(reply: AskSetReplyHandler, note: string): AskSetReplyHandler {
  return note ? (line, drafted, ...rest) => { reply(drafted && !rest[2] && !ASK_SET_GRID_COPY.isPreparingStart(line) ? `${line} ${note}` : line, drafted, ...rest); } : reply;
}

/**
 * The thread as shown while a set's drafts are painted on the project grid: the request still answered with the line
 * its set started with says the live count the grid's bar shows instead. Nothing here is stored.
 */
export function withAskSetGridProgress(messages: readonly AskMessage[], progress: string | null): readonly AskMessage[] {
  if (progress === null) return messages;
  const latest = [...messages].reverse().find(message => message.role === 'user' && message.reply !== undefined && ASK_SET_GRID_COPY.isPreparingStart(message.reply));
  return latest === undefined ? messages : messages.map(message => message === latest ? { ...message, reply: progress } : message);
}
