import { ASK_SET_REVIEW_COPY as COPY } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';
// @vitest-environment jsdom
import 'fake-indexeddb/auto';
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
it('keeps every line of a long talk: the newest in its own key, the earlier ones in the project notes', async () => {
  const key = askProjectConversationKey('a year', 1);
  const lines = Array.from({ length: 250 }, (_, i) => ({ id: `ask-message-${i + 1}`, role: 'user' as const, text: `Request ${i + 1}` }));
  for (let said = 90; said <= 210; said += 40) writeAskProjectConversation(key, lines.slice(0, said));
  expect(JSON.parse(localStorage.getItem(key)!).length).toBeGreaterThan(100);
  await vi.waitFor(() => expect(JSON.parse(localStorage.getItem(key)!)).toEqual(lines.slice(110, 210)));
  writeAskProjectConversation(key, lines);
  await vi.waitFor(() => expect(JSON.parse(localStorage.getItem(key)!)).toEqual(lines.slice(150)));
  vi.resetModules();
  const reloaded = await import('./askProjectConversations');
  expect(reloaded.readAskProjectConversation(key)).toHaveLength(100);
  await vi.waitFor(() => expect(reloaded.readAskProjectConversation(key)).toEqual(lines));
  expect(reloaded.clearAskProjectConversation(key)).toBe(true);
  vi.resetModules();
  const cleared = await import('./askProjectConversations');
  cleared.readAskProjectConversation(key);
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(cleared.readAskProjectConversation(key)).toEqual([]);
});
it('leaves the earlier lines where they are while their row cannot be stored', async () => {
  const key = askProjectConversationKey('no notes', 1);
  const lines = Array.from({ length: 130 }, (_, i) => ({ id: `ask-message-${i + 1}`, role: 'user' as const, text: `Request ${i + 1}` }));
  vi.stubGlobal('indexedDB', { open: () => { throw new Error('blocked'); } });
  vi.resetModules();
  const blocked = await import('./askProjectConversations');
  expect(blocked.writeAskProjectConversation(key, lines)).toBe(true);
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual(lines);
  vi.unstubAllGlobals();
  vi.resetModules();
});
it('takes a cleared step away among the earlier lines too, puts it back in its place, and shows another window both', async () => {
  const key = askProjectConversationKey('cleared steps', 1);
  const lines = Array.from({ length: 250 }, (_, i) => ({ id: `ask-message-${i + 1}`, role: 'user' as const, text: `Request ${i + 1}` }));
  const stored = () => JSON.parse(localStorage.getItem(key)!) as unknown[];
  writeAskProjectConversation(key, lines);
  await vi.waitFor(() => expect(stored()).toEqual(lines.slice(150)));
  const fresh = async () => { vi.resetModules(); const opened = await import('./askProjectConversations'); opened.readAskProjectConversation(key); return opened; };
  const left = lines.filter((_, i) => i !== 10 && i !== 200);
  const here = await fresh();
  await vi.waitFor(() => expect(here.readAskProjectConversation(key)).toEqual(lines));
  expect(here.writeAskProjectConversation(key, left)).toBe(true);
  expect(here.readAskProjectConversation(key)).toEqual(left);
  await new Promise(resolve => setTimeout(resolve, 50));
  const later = await fresh();
  await vi.waitFor(() => expect(later.readAskProjectConversation(key)).toEqual(left));
  expect(later.writeAskProjectConversation(key, lines)).toBe(true);
  await vi.waitFor(() => expect(stored()).toEqual(lines.slice(150)));
  const last = await fresh();
  await vi.waitFor(() => expect(last.readAskProjectConversation(key)).toEqual(lines));
});
it('says after a reload that an Undo the app was closed under did not finish', async () => {
  const key = askProjectConversationKey('closed-under-undo', 1);
  writeAskProjectConversation(key, [{ id: 'ask-work-1', role: 'user', text: 'undo that', reply: ASK_WORK_UNDOING }]);
  expect(readAskProjectConversation(key)[0]?.reply).toBe(ASK_WORK_UNDOING);
  vi.resetModules();
  const reloaded = await import('./askProjectConversations');
  expect(reloaded.readAskProjectConversation(key)[0]?.reply).toBe(ASK_WORK_UNDO_UNFINISHED);
});
it('bounds each line and ignores corrupt storage', () => {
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
