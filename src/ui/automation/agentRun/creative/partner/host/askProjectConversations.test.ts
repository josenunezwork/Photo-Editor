import { ASK_SET_REVIEW_COPY as COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';
// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { askProjectConversationKey, clearAskProjectConversation, projectConversationWords, readAskProjectConversation, writeAskProjectConversation } from './askProjectConversations';

it('stores requests, answers and affected ids locally, with no native state or draft authority', () => {
  const key = askProjectConversationKey('project', 1);
  writeAskProjectConversation(key, [{ id: 'request', role: 'user', text: 'Warmer', reply: 'Warmed', photoIds: ['photo-1'], replyDrafted: true, unkept: true }]);
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual([{ id: 'request', role: 'user', text: 'Warmer', reply: 'Warmed', photoIds: ['photo-1'] }]);
  const other = askProjectConversationKey('project', 2);
  expect(readAskProjectConversation(other)).toEqual([]);
  expect(clearAskProjectConversation(key)).toBe(true);
  expect(localStorage.getItem(key)).toBeNull();
  expect(readAskProjectConversation(key)).toEqual([]);
});
it('loads a transcript after a fresh module session and never reconstructs drafts', async () => {
  const key = askProjectConversationKey('reload', 1);
  writeAskProjectConversation(key, [{ id: 'r', role: 'user', text: 'Clean up', reply: 'Done', replyDrafted: true, unkept: true }]);
  vi.resetModules();
  const reloaded = await import('./askProjectConversations');
  expect(reloaded.readAskProjectConversation(key)).toEqual([{ id: 'r', role: 'user', text: 'Clean up', reply: 'Done' }]);
});
it('bounds persisted words and ignores corrupt storage', () => {
  expect(projectConversationWords(Array.from({ length: 150 }, (_, i) => ({ id: String(i), role: 'user' as const, text: 'x'.repeat(9000) })))).toHaveLength(100);
  expect(projectConversationWords([{ id: 'r', role: 'assistant', text: 'x'.repeat(9000) }])[0]?.text).toHaveLength(8000);
  const key = askProjectConversationKey('invalid', 1);
  localStorage.setItem(key, JSON.stringify([{ role: 'user', text: 4 }]));
  expect(readAskProjectConversation(key)).toEqual([]);
});

it('restores saved-photo navigation references and removes the old transient Undo promise', async () => {
  const key = askProjectConversationKey('kept-results', 1);
  const savedPhotos = [{ projectId: 'project', photoId: 'photo-1' }];
  localStorage.setItem(key, JSON.stringify([{ id: 'keep', role: 'assistant',
    text: COPY.replyKeptSet(1, 1) + COPY.legacyUndoHint, savedPhotos,
    undoReceipt: { nativeFrame: 'must not survive' } }]));
  vi.resetModules();
  const reloaded = await import('./askProjectConversations');
  expect(reloaded.readAskProjectConversation(key)).toEqual([{ id: 'keep', role: 'assistant', text: COPY.replyKeptSet(1, 1), savedPhotos }]);
});

it('preserves the person’s own words when migrating an old Undo sentence', () => {
  const text = 'Please explain this:' + COPY.legacyUndoHint;
  expect(projectConversationWords([{ id: 'words', role: 'user', text }])[0]?.text).toBe(text);
});
