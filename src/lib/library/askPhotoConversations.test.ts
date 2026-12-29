// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { ASK_PHOTO_CONVERSATIONS_KEY, ASK_PHOTO_MESSAGE_LIMIT, ASK_PHOTO_STORAGE_BYTES,
  askPhotoConversationKey, clearAskPhotoConversation, readAskPhotoConversation, writeAskPhotoConversation } from './askPhotoConversations';

beforeEach(() => { localStorage.clear(); });
const key = (photo: string, project = 'project', createdAt = 1) => askPhotoConversationKey(project, createdAt, photo);
const message = (id: string, text = 'Make it warmer') => ({ id, role: 'user' as const, text });

it('persists only words and restores after a fresh module session, isolated by project incarnation and photo', async () => {
  const words = { ...message('request'), reply: 'Warmed', replyDrafted: true, unkept: true, photoIds: ['other'],
    pixels: [255], providerKey: 'not-transcript-data', token: 'not-transcript-data' };
  expect(writeAskPhotoConversation(key('photo'), [words])).toBe(true);
  vi.resetModules();
  const reloaded = await import('./askPhotoConversations');
  expect(reloaded.readAskPhotoConversation(key('photo'))).toEqual([{ ...message('request'), reply: 'Warmed' }]);
  expect(reloaded.readAskPhotoConversation(key('other'))).toEqual([]);
  expect(reloaded.readAskPhotoConversation(key('photo', 'another-project'))).toEqual([]);
  expect(reloaded.readAskPhotoConversation(key('photo', 'project', 2))).toEqual([]);
  expect(localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY)).not.toMatch(/pixels|providerKey|token|replyDrafted|unkept/);
});

it('keeps at most 200 messages per photo and caps each text field', () => {
  writeAskPhotoConversation(key('photo'), Array.from({ length: 205 }, (_, n) => message(String(n))));
  const saved = readAskPhotoConversation(key('photo'));
  expect(saved).toHaveLength(ASK_PHOTO_MESSAGE_LIMIT);
  expect(saved[0]?.id).toBe('5');
  writeAskPhotoConversation(key('long'), [{ ...message('long', 'x'.repeat(9000)), reply: 'y'.repeat(9000) }]);
  expect(readAskPhotoConversation(key('long'))[0]).toMatchObject({ text: 'x'.repeat(8000), reply: 'y'.repeat(8000) });
});

it('evicts the least recently written photos first within a total UTF-16 size cap, never other stored data', () => {
  localStorage.setItem('gimpshop:ask-project-conversation:v1:project:1', 'project thread');
  localStorage.setItem('unrelated', 'keep me');
  const messages = Array.from({ length: 200 }, (_, n) => message(String(n), 'x'.repeat(1800)));
  writeAskPhotoConversation(key('oldest'), messages);
  writeAskPhotoConversation(key('middle'), messages);
  writeAskPhotoConversation(key('oldest'), messages);
  writeAskPhotoConversation(key('newest'), messages);
  expect(readAskPhotoConversation(key('middle'))).toEqual([]);
  expect(readAskPhotoConversation(key('oldest'))).toHaveLength(200);
  expect(readAskPhotoConversation(key('newest'))).toHaveLength(200);
  expect(localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY)!.length * 2).toBeLessThanOrEqual(ASK_PHOTO_STORAGE_BYTES);
  expect(localStorage.getItem('unrelated')).toBe('keep me');
  expect(localStorage.getItem('gimpshop:ask-project-conversation:v1:project:1')).toBe('project thread');
  writeAskPhotoConversation(key('oversized'), Array.from({ length: 200 }, (_, n) => ({ ...message(String(n), 'x'.repeat(8000)), reply: 'y'.repeat(8000) })));
  expect(readAskPhotoConversation(key('oversized')).at(-1)?.id).toBe('199');
  expect(localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY)!.length * 2).toBeLessThanOrEqual(ASK_PHOTO_STORAGE_BYTES);
});

it('deletes only the selected photo transcript and ignores malformed storage', () => {
  writeAskPhotoConversation(key('a'), [message('a')]);
  writeAskPhotoConversation(key('b'), [message('b')]);
  expect(clearAskPhotoConversation(key('a'))).toBe(true);
  expect(readAskPhotoConversation(key('a'))).toEqual([]);
  expect(readAskPhotoConversation(key('b'))).toEqual([message('b')]);
  localStorage.setItem(ASK_PHOTO_CONVERSATIONS_KEY, '{broken');
  expect(readAskPhotoConversation(key('b'))).toEqual([]);
});

it('reports unavailable storage without removing any other data', () => {
  const set = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('Quota', 'QuotaExceededError'); });
  try { expect(writeAskPhotoConversation(key('photo'), [message('r')])).toBe(false); }
  finally { set.mockRestore(); }
});

it('retains only bounded saved-photo navigation references for set results in a photo thread', () => {
  const savedPhotos = [{ projectId: 'project', photoId: 'photo-1', receipt: 'not authority' }];
  writeAskPhotoConversation(key('photo'), [{ ...message('keep'), savedPhotos }]);
  expect(readAskPhotoConversation(key('photo'))[0]?.savedPhotos).toEqual([{ projectId: 'project', photoId: 'photo-1' }]);
  expect(localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY)).not.toContain('receipt');
});

it('keeps a picked request’s label as a display field, and reads older and typed turns as typed', () => {
  writeAskPhotoConversation(key('photo'), [
    { ...message('typed', 'Replace the background with a beach'), via: 'typed' as const },
    { ...message('picked', 'Make the background white'), via: 'picked' as const, label: 'White Background' },
    message('older'),
  ]);
  expect(readAskPhotoConversation(key('photo'))).toEqual([
    message('typed', 'Replace the background with a beach'),
    { ...message('picked', 'Make the background white'), via: 'picked', label: 'White Background' },
    message('older'),
  ]);
  localStorage.setItem(ASK_PHOTO_CONVERSATIONS_KEY, JSON.stringify([{ key: key('bad'), messages: [{ ...message('x'), via: 'spoken' }] }]));
  expect(readAskPhotoConversation(key('bad'))).toEqual([]);
});

it('keeps conversations only a newer version can read, within the size cap, until their own photo is deleted', () => {
  const newer = { key: key('newer'), messages: [{ id: 'n', role: 'tool', parts: ['x'.repeat(100_000)] }] };
  const known = { key: key('known'), messages: [message('k')], pinned: true };
  localStorage.setItem(ASK_PHOTO_CONVERSATIONS_KEY, JSON.stringify([newer, known]));
  const stored = () => JSON.parse(localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY)!) as unknown[];
  expect(writeAskPhotoConversation(key('photo'), [message('m')])).toBe(true);
  expect(stored()).toEqual([known, { key: key('photo'), messages: [message('m')] }, newer]);
  for (let n = 0; n < 6; n += 1) writeAskPhotoConversation(key(`large-${n}`), Array.from({ length: 25 }, (_, id) => message(String(id), 'x'.repeat(8000))));
  expect(localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY)!.length * 2).toBeLessThanOrEqual(ASK_PHOTO_STORAGE_BYTES);
  expect(readAskPhotoConversation(key('known'))).toEqual([]);
  expect(readAskPhotoConversation(key('large-5'))).toHaveLength(25);
  expect(stored()).toContainEqual(newer);
  expect(clearAskPhotoConversation(key('newer'))).toBe(true);
  expect(stored()).not.toContainEqual(newer);

  const envelope = JSON.stringify({ version: 2, conversations: [newer] });
  localStorage.setItem(ASK_PHOTO_CONVERSATIONS_KEY, envelope);
  expect(writeAskPhotoConversation(key('photo'), [message('m')])).toBe(false);
  expect(localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY)).toBe(envelope);
});
