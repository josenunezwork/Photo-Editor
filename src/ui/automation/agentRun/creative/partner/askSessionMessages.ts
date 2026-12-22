import type { AskMessage } from './askPresentationTypes';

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

/**
 * One past the largest id in the thread, never the count: a transcript cut at its limit, or one whose earlier steps
 * were cleared, holds ids above its length, and a reused id would answer for a cleared turn's Keep.
 */
export function nextAskMessageId(messages: readonly AskMessage[]): string {
  const largest = messages.reduce((most, message) => Math.max(most, Number(/^ask-message-(\d+)$/u.exec(message.id)?.[1] ?? 0)), messages.length);
  return `ask-message-${largest + 1}`;
}

/** The thread without the cleared turns. A turn whose draft is still on the photo stays: Keep and Discard settle it. */
export function clearAskTurns(messages: readonly AskMessage[], ids: readonly string[]): readonly AskMessage[] {
  const cleared = new Set(ids);
  return messages.filter(message => message.unkept || !cleared.has(message.id));
}

/** Undo of `clearAskTurns`: the cleared turns back in their places in `before`, beside whatever the thread holds now. */
export function putBackAskTurns(before: readonly AskMessage[], current: readonly AskMessage[], ids: readonly string[]): readonly AskMessage[] {
  const cleared = new Set(ids), now = new Map(current.map(message => [message.id, message] as const));
  const known = new Set(before.map(message => message.id));
  return [...before.flatMap(message => now.get(message.id) ?? (cleared.has(message.id) ? message : [])), ...current.filter(message => !known.has(message.id))];
}
