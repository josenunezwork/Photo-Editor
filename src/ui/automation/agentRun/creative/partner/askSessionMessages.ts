import type { AskInputMeta, AskMessage } from './askPresentationTypes';

/** Settlement touches only requests that contributed to the current unkept draft. */
export function settleAskMessages(messages: readonly AskMessage[], outcome: 'keep' | 'discard'): readonly AskMessage[] {
  return messages.map(message => message.unkept
    ? { ...message, unkept: false, ...(outcome === 'discard' ? { discarded: true } : {}) } : message);
}


/** A request keeps its first settled answer; later Strength changes still belong to that draft. */
export function retainAskReply(messages: readonly AskMessage[], reply: string, drafted: boolean): readonly AskMessage[] {
  const latest = messages.map(message => message.role).lastIndexOf('user');
  if (latest < 0 || messages[latest]!.discarded || messages[latest]!.reply !== undefined) return messages;
  return messages.map((message, index) => index === latest ? { ...message, reply, replyDrafted: drafted, unkept: drafted } : message);
}

/** Bounded transcripts can retain ids larger than their message count after reopening. */
export function nextAskMessageId(messages: readonly AskMessage[]): string {
  let ordinal = messages.length + 1;
  const ids = new Set(messages.map(message => message.id));
  while (ids.has(`ask-message-${ordinal}`)) ordinal++;
  return `ask-message-${ordinal}`;
}

/**
 * The display mark the host records on the message it adds for an input Ask sent with `meta` (`onInputMeta`): a pick
 * keeps its label; typed words carry none (and read as typed). Null for a picked offer's `then` step, which adds no row.
 */
export function askMessageMark(meta: AskInputMeta | null): Pick<AskMessage, 'via' | 'label'> | null {
  if (meta?.then) return null;
  return meta ? { via: 'picked', label: meta.label } : {};
}
