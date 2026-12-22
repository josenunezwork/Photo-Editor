import { describe, expect, it } from 'vitest';
import type { AskMessage } from './askPresentationTypes';
import { ASK_SET_GRID_COPY } from '@/ui/projects/askSetGridCopy';
import { retainAskSetActionReply, retainAskSetRequestReply, withAskSetGridProgress } from './askSetReplies';
import { projectConversationWords } from './host/askProjectConversations';

describe('set conversation reply ownership', () => {
  it('settles an earlier preparation beside its own request after a later follow-up', () => {
    const messages: readonly AskMessage[] = [
      { id: 'draft', role: 'user', text: 'Make these consistent', reply: 'Preparing' },
      { id: 'skip', role: 'user', text: 'Skip #9', reply: 'Skipped #9' },
    ];
    const settled = retainAskSetRequestReply(messages, 'draft', 'Drafts ready', true);
    expect(settled[0]?.reply).toBe('Drafts ready');
    expect(settled[1]).toBe(messages[1]);
  });

  it('records Keep and Undo separately and retains every request reply in the saved transcript', () => {
    const skipped: readonly AskMessage[] = [{ id: 'skip', role: 'user', text: 'Skip #9', reply: 'Skipped #9' }];
    const keeping = retainAskSetActionReply(skipped, 'keep', 'Keeping 0 of 8');
    const savedPhotos = [{ projectId: 'project', photoId: 'photo' }];
    const kept = retainAskSetActionReply(keeping, 'keep', 'Kept 8', savedPhotos);
    const undone = retainAskSetActionReply(kept, 'undo', 'Reverted #1 only');
    expect(projectConversationWords(undone)).toEqual([
      skipped[0], { id: 'keep', role: 'assistant', text: 'Kept 8', savedPhotos },
      { id: 'undo', role: 'assistant', text: 'Reverted #1 only' },
    ]);
    expect(retainAskSetRequestReply(undone, 'missing', 'Late reply', true)).toEqual(undone);
  });

  it('removes a cleared pending action without changing another outcome', () => {
    const kept = { id: 'keep', role: 'assistant', text: 'Kept 2' } as const;
    const messages = retainAskSetActionReply([kept], 'pending', 'Needs the engine');
    expect(retainAskSetActionReply(messages, 'pending', '')).toEqual([kept]);
  });
});

it('answers the set being painted on the grid with the live count, and leaves every other reply and the stored words alone', () => {
  const messages = [
    { id: 'a', role: 'user' as const, text: 'cooler', reply: ASK_SET_GRID_COPY.preparing(0, 6) },
    { id: 'b', role: 'user' as const, text: 'warmer', reply: ASK_SET_GRID_COPY.preparing(0, 6) },
    { id: 'c', role: 'user' as const, text: 'skip 3', reply: 'Skipped #3.' },
  ];
  expect(withAskSetGridProgress(messages, null)).toBe(messages);
  expect(withAskSetGridProgress(messages, 'Making drafts: 1 of 6…').map(message => message.reply))
    .toEqual(['Making drafts: 0 of 6…', 'Making drafts: 1 of 6…', 'Skipped #3.']);
  expect(messages[1]!.reply).toBe('Making drafts: 0 of 6…');
  // Once the drafts landed the request has its own reply, and the count has nothing to stand in for.
  const landed = [{ id: 'b', role: 'user' as const, text: 'warmer', reply: 'Made all 6 warmer. Check them on the grid.' }];
  expect(withAskSetGridProgress(landed, 'Making drafts: 6 of 6…')).toBe(landed);
});
