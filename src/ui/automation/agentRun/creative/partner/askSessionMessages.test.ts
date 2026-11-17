import { describe, expect, it } from 'vitest';
import type { AskMessage } from './askPresentationTypes';
import { nextAskMessageId, retainAskReply, settleAskMessages } from './askSessionMessages';

const messages: readonly AskMessage[] = [
  { id: 'kept', role: 'user', text: 'Earlier kept request', unkept: false },
  { id: 'first', role: 'user', text: 'Warmer', unkept: true },
  { id: 'second', role: 'user', text: 'More contrast', unkept: true },
  { id: 'hint', role: 'user', text: 'Unserved words' },
];
describe('Ask session settlement', () => {
  it('marks every discarded contribution, preserving kept requests and requests that changed nothing', () => {
    const settled = settleAskMessages(messages, 'discard');
    expect(settled.map(message => message.discarded === true)).toEqual([false, true, true, false]);
    expect(settled.every(message => !message.unkept)).toBe(true);
    expect(settled[0]).toBe(messages[0]);
    expect(settled[3]).toBe(messages[3]);
  });
  it('retains kept contributions when a later draft is discarded', () => {
    const kept = settleAskMessages(messages, 'keep');
    const later = [...kept, { id: 'later', role: 'user' as const, text: 'Brighter', unkept: true }];
    const settled = settleAskMessages(later, 'discard');
    expect(settled.map(message => message.discarded === true)).toEqual([false, false, false, false, true]);
    expect(messages[1]!.unkept).toBe(true);
  });
});

it('does not attribute an older draft’s strength reply to a later unserved request', () => {
  const requests: readonly AskMessage[] = [...messages.slice(0, 2), { id: 'balloon', role: 'user', text: 'Add a balloon' }];
  const answered = retainAskReply(requests, 'Needs the engine', false);
  expect(retainAskReply(answered, 'Warmer, +60 %', true)).toBe(answered);
  expect(answered.at(-1)).toMatchObject({ reply: 'Needs the engine', replyDrafted: false, unkept: false });
  expect(settleAskMessages(answered, 'discard').at(-1)?.discarded).toBeUndefined();
});

it('keeps request ids unique after reopening a truncated transcript', () => {
  const retained = Array.from({ length: 200 }, (_, n) => ({ id: `ask-message-${n + 2}`, role: 'user' as const, text: 'Warmer' }));
  expect(nextAskMessageId(retained)).toBe('ask-message-202');
});
