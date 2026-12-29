import { ASK_SET_REVIEW_COPY as COPY } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';
// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { ASK_WORK_UNDO_UNFINISHED, ASK_WORK_UNDOING } from '@/ui/automation/agentRun/creative/partner/askSetReplies';
import { askProjectConversationKey, askProjectThreadForDisplay, clearAskProjectConversation, isAskProjectKeptFix, projectConversationWords, readAskProjectConversation, withAskProjectKeptFix, writeAskProjectConversation } from './askProjectConversations';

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
it('says after a reload that an Undo the app was closed under did not finish', async () => {
  const key = askProjectConversationKey('closed-under-undo', 1);
  writeAskProjectConversation(key, [{ id: 'ask-work-1', role: 'user', text: 'undo that', reply: ASK_WORK_UNDOING }]);
  expect(readAskProjectConversation(key)[0]?.reply).toBe(ASK_WORK_UNDOING);
  vi.resetModules();
  const reloaded = await import('./askProjectConversations');
  expect(reloaded.readAskProjectConversation(key)[0]?.reply).toBe(ASK_WORK_UNDO_UNFINISHED);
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

it('keeps a kept photo fix through storage with its photo id and capped words, and never counts it as a request', async () => {
  const key = askProjectConversationKey('kept-fix', 1);
  const request = { id: 'r', role: 'user' as const, text: 'Make these consistent', reply: 'Done' };
  const lines = withAskProjectKeptFix([request], { id: 'keep-7', photoId: 'p'.repeat(200), request: `  ${'w'.repeat(9000)}  ` });
  expect(lines).toHaveLength(2);
  expect(withAskProjectKeptFix(lines, { id: 'keep-7', photoId: 'other', request: 'again' })).toBe(lines);
  expect(withAskProjectKeptFix(lines, { id: 'keep-8', photoId: 'photo-2', request: '   ' })).toBe(lines);
  const words = projectConversationWords(lines);
  expect(words[1]).toEqual({ id: 'keep-7', role: 'assistant', text: 'w'.repeat(8000), keptPhotoId: 'p'.repeat(160) });
  expect(words.filter(line => line.role === 'user')).toHaveLength(1);
  writeAskProjectConversation(key, withAskProjectKeptFix([request], { id: 'keep-1', photoId: 'photo-1', request: 'cleaned the background edge' }));
  vi.resetModules();
  const reloaded = await import('./askProjectConversations');
  const read = reloaded.readAskProjectConversation(key);
  expect(read).toEqual([request, { id: 'keep-1', role: 'assistant', text: 'cleaned the background edge', keptPhotoId: 'photo-1' }]);
  expect(read.filter(isAskProjectKeptFix).map(line => line.keptPhotoId)).toEqual(['photo-1']);
});

it('reads an older conversation unchanged and drops a photo id that is not on a kept-fix line', () => {
  const old = [{ id: 'a', role: 'user' as const, text: 'Warmer', reply: 'Warmed', photoIds: ['photo-1'] }, { id: 'b', role: 'assistant' as const, text: 'Noted' }];
  const key = askProjectConversationKey('old', 1);
  localStorage.setItem(key, JSON.stringify(old));
  expect(readAskProjectConversation(key)).toEqual(old);
  expect(projectConversationWords([{ id: 'u', role: 'user', text: 'Hi', keptPhotoId: 'photo-1' }])).toEqual([{ id: 'u', role: 'user', text: 'Hi' }]);
  const corrupt = askProjectConversationKey('corrupt-fix', 1);
  localStorage.setItem(corrupt, JSON.stringify([{ id: 'k', role: 'assistant', text: 'x', keptPhotoId: 4 }]));
  expect(readAskProjectConversation(corrupt)).toEqual([]);
});

it('preserves the person’s own words when migrating an old Undo sentence', () => {
  const text = 'Please explain this:' + COPY.legacyUndoHint;
  expect(projectConversationWords([{ id: 'words', role: 'user', text }])[0]?.text).toBe(text);
});

it('draws a kept fix as the photo\'s name, the change and Kept, and leaves the stored words as they were', () => {
  const lines = withAskProjectKeptFix([{ id: 'one', role: 'user', text: 'Warmer' }], { id: 'fix', photoId: 'jar', request: 'make the background pure white' });
  const shown = askProjectThreadForDisplay(lines, id => id === 'jar' ? 'Honey jar' : null);
  expect(shown.map(line => line.text)).toEqual(['Warmer', 'Honey jar: make the background pure white · Kept']);
  expect(lines[1]!.text).toBe('make the background pure white');
  expect(askProjectThreadForDisplay(lines, () => null)[1]!.text).toBe('Photo no longer in this project: make the background pure white · Kept');
});
it('keeps lines only a newer version can read, and lines another window stored meanwhile', async () => {
  const key = askProjectConversationKey('shared', 1);
  const line = (id: string) => ({ id, role: 'user' as const, text: id });
  const newer = { id: 'newer', role: 'tool', parts: ['Kept'] };
  localStorage.setItem(key, JSON.stringify([{ ...line('first'), pinned: true }, newer]));
  expect(readAskProjectConversation(key)).toEqual([line('first')]);
  vi.resetModules();
  const other = await import('./askProjectConversations');
  other.writeAskProjectConversation(key, [...other.readAskProjectConversation(key), line('other window')]);
  expect(writeAskProjectConversation(key, [...readAskProjectConversation(key), line('here')])).toBe(true);
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual([{ ...line('first'), pinned: true }, line('other window'), line('here'), newer]);
  writeAskProjectConversation(key, [line('here')]);
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual([line('other window'), line('here'), newer]);

  const envelope = JSON.stringify({ version: 2, lines: [newer] });
  localStorage.setItem(key, envelope);
  expect(writeAskProjectConversation(key, [line('here')])).toBe(false);
  expect(localStorage.getItem(key)).toBe(envelope);
});
