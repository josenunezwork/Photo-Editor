import { isRecord } from '@/lib/guards';
import { createIndexedDbEnvelope, idbRequestResult } from '@/lib/platform/indexedDb';
import { listJsonKeepingUnreadable, storeText } from '@/lib/platform/storedList';

export interface StoredAskSavedPhoto { readonly projectId: string; readonly photoId: string }
export function isStoredAskSavedPhotos(value: unknown): value is readonly StoredAskSavedPhoto[] {
  return Array.isArray(value) && value.length <= 1000 && value.every(entry => isRecord(entry)
    && typeof entry.projectId === 'string' && typeof entry.photoId === 'string');
}
export function storedAskSavedPhotos(photos: readonly StoredAskSavedPhoto[]): readonly StoredAskSavedPhoto[] {
  return photos.slice(0, 1000).map(({ projectId, photoId }) => ({ projectId: projectId.slice(0, 160), photoId: photoId.slice(0, 160) }));
}

/** Only words and saved-photo navigation references are stored: the fields below are everything a saved photo conversation keeps. */
export interface StoredAskPhotoMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly reply?: string;
  readonly savedPhotos?: readonly StoredAskSavedPhoto[];
  /** Display only: a request the person picked from a chip rather than typed. Absent (every older thread) reads as typed. */
  readonly via?: 'typed' | 'picked';
  /** Display only: the picked chip's label. */
  readonly label?: string;
}

/**
 * What was said to Ask about each saved photo: one row per photo, on this device only, deleted with the photo or its
 * project. There is no limit on photos or lines; a row that finds no room is refused, and Ask says so.
 */
const FAILED = 'The conversations about photos are unavailable.';
const STORE = 'conversations';
/** Until 29 December 2026 every photo shared this one localStorage list, which dropped its oldest photos past 2 MB. */
export const ASK_PHOTO_CONVERSATIONS_KEY = 'gimpshop:ask-photo-conversations:v1';
export const askPhotoConversationKey = (projectId: string, createdAt: number, photoId: string) => JSON.stringify([projectId, createdAt, photoId]);

interface ConversationRow { readonly v: 1; readonly projectId: string; readonly projectCreatedAt: number; readonly photoId: string; readonly messages: readonly StoredAskPhotoMessage[] }

const database = createIndexedDbEnvelope({
  databaseName: 'gimpshop-ask-photo-conversations',
  version: 1,
  messages: { unavailable: FAILED, openFailed: FAILED, blocked: FAILED, timeout: FAILED, transactionAborted: FAILED, transactionFailed: FAILED },
  upgrade(db) { db.createObjectStore(STORE, { keyPath: ['projectId', 'projectCreatedAt', 'photoId'] }); },
});
const ask = <T>(request: IDBRequest<T>) => idbRequestResult(request, FAILED);

/** The conversations opened or written in this window. Reading is synchronous once `loadAskPhotoConversation` has run. */
const loaded = new Map<string, readonly StoredAskPhotoMessage[]>();
/** What this window knows to be in the row, and the lines in it that another window said: those are kept in front of its own. */
const inRow = new Map<string, readonly StoredAskPhotoMessage[]>();
const saidElsewhere = new Map<string, readonly StoredAskPhotoMessage[]>();
const failed = new Set<string>();
const NOTHING_SAID: readonly StoredAskPhotoMessage[] = Object.freeze([]);

function rowKey(key: string): [string, number, string] | null {
  try {
    const parts: unknown = JSON.parse(key);
    return Array.isArray(parts) && parts.length === 3 && typeof parts[0] === 'string' && typeof parts[1] === 'number' && typeof parts[2] === 'string'
      ? [parts[0], parts[1], parts[2]] : null;
  } catch { return null; }
}

function words(messages: readonly StoredAskPhotoMessage[]): readonly StoredAskPhotoMessage[] {
  return messages.map(message => ({
    id: message.id.slice(0, 160), role: message.role, text: message.text.slice(0, 8000),
    ...(message.savedPhotos ? { savedPhotos: storedAskSavedPhotos(message.savedPhotos) } : {}),
    ...(message.reply === undefined ? {} : { reply: message.reply.slice(0, 8000) }),
    ...(message.via === 'picked' ? { via: 'picked' as const, ...(typeof message.label === 'string' ? { label: message.label.slice(0, 160) } : {}) } : {}),
  }));
}

const areMessages = (value: unknown): value is readonly StoredAskPhotoMessage[] => Array.isArray(value) && value.every(message => isRecord(message)
  && typeof message.id === 'string' && (message.role === 'user' || message.role === 'assistant')
  && typeof message.text === 'string' && (message.savedPhotos === undefined || isStoredAskSavedPhotos(message.savedPhotos))
  && (message.reply === undefined || typeof message.reply === 'string')
  && (message.via === undefined || message.via === 'typed' || message.via === 'picked')
  && (message.label === undefined || typeof message.label === 'string'));
/** Null for a row a newer build wrote: it is neither shown nor written over. */
const readable = (row: unknown): readonly StoredAskPhotoMessage[] | null => row === undefined ? NOTHING_SAID
  : isRecord(row) && areMessages(row.messages) ? words(row.messages) : null;
function messagesOf(row: unknown): readonly StoredAskPhotoMessage[] {
  const messages = readable(row);
  if (!messages) throw new Error(FAILED);
  return messages;
}

const line = ({ id, role, text }: StoredAskPhotoMessage) => JSON.stringify([id, role, text]);
/** The lines of `lines` that none of `lists` has. */
function linesBeyond(lines: readonly StoredAskPhotoMessage[], ...lists: readonly (readonly StoredAskPhotoMessage[])[]): readonly StoredAskPhotoMessage[] {
  const known = new Set(lists.flatMap(list => list.map(line)));
  return lines.filter(message => !known.has(line(message)));
}
/** Both tellings of one conversation: an older window may have gone on with it after it moved here. */
function joined(stored: readonly StoredAskPhotoMessage[], older: readonly StoredAskPhotoMessage[]): readonly StoredAskPhotoMessage[] {
  if (older.length >= stored.length && stored.every((message, index) => line(message) === line(older[index]!))) return older;
  return [...stored, ...linesBeyond(older, stored)];
}

/** A conversation of the old list; null for one this build cannot read. */
function oldConversation(entry: unknown): { readonly key: [string, number, string]; readonly messages: readonly StoredAskPhotoMessage[] } | null {
  const key = isRecord(entry) && typeof entry.key === 'string' ? rowKey(entry.key) : null;
  return key && isRecord(entry) && areMessages(entry.messages) ? { key, messages: words(entry.messages) } : null;
}
function stillInOldList(key: string): readonly StoredAskPhotoMessage[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY) ?? '[]');
    const entry = Array.isArray(list) ? list.map(oldConversation).find(old => old && JSON.stringify(old.key) === key) : undefined;
    return entry?.messages ?? NOTHING_SAID;
  } catch { return NOTHING_SAID; }
}
/** Takes the entries `gone` names out of the old list and leaves the others exactly as they were stored. */
function keepInOldList(encoded: string, gone: (entry: unknown) => boolean): void {
  const left = listJsonKeepingUnreadable([], encoded, entry => gone(entry) ? true : null);
  if (left !== encoded) storeText(ASK_PHOTO_CONVERSATIONS_KEY, left === '[]' ? null : left, true);
}

/**
 * Moves the old shared list into rows. The list goes only after the rows are committed and only if nothing wrote to it
 * since, so a kill in between repeats the move and an older window beside this one loses nothing.
 */
async function moveOldList(): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const encoded = localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY);
    if (encoded === null) return;
    let list: unknown;
    try { list = JSON.parse(encoded); } catch { return; }
    if (!Array.isArray(list)) return;
    const old = list.map(oldConversation).filter(entry => entry !== null);
    const held = new Set<string>();
    if (old.length) await database.transact(STORE, 'readwrite', async tx => {
      const store = tx.objectStore(STORE);
      await Promise.all(old.map(async ({ key, messages }) => {
        const [projectId, projectCreatedAt, photoId] = key;
        const stored = readable(await ask<unknown>(store.get(key)));
        if (!stored) held.add(JSON.stringify(key));
        else if (messages.length) await ask(store.put({ v: 1, projectId, projectCreatedAt, photoId, messages: joined(stored, messages) } satisfies ConversationRow));
      }));
    });
    if (localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY) !== encoded) continue;
    keepInOldList(encoded, entry => { const known = oldConversation(entry); return known !== null && !held.has(JSON.stringify(known.key)); });
    return;
  }
}
let moving: Promise<void> | null = null;
/** Before each read or write; without an old list this is one look at localStorage. */
function oldListMoved(): Promise<void> {
  try { if (!moving && localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY) === null) return Promise.resolve(); }
  catch { return Promise.resolve(); }
  moving ??= moveOldList().finally(() => { moving = null; });
  return moving;
}

/** One write after another, so the last words said are the ones that stay. */
let writes: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = writes.then(work);
  writes = next.catch(() => undefined);
  return next;
}

/** Brings one photo's conversation into this window. False when it cannot be read: then nothing may be written over it. */
export async function loadAskPhotoConversation(key: string): Promise<boolean> {
  const row = rowKey(key);
  if (!row) return false;
  if (loaded.has(key)) return true;
  let messages = NOTHING_SAID;
  try {
    await oldListMoved().catch(() => undefined);
    await writes;
    // A move that found no room leaves the words in the old list: they are shown from there.
    messages = joined(messagesOf(await database.transact(STORE, 'readonly', tx => ask<unknown>(tx.objectStore(STORE).get(row)))), stillInOldList(key));
  } catch { return false; }
  if (!loaded.has(key)) { loaded.set(key, messages); inRow.set(key, messages); }
  return true;
}
export const isAskPhotoConversationLoaded = (key: string): boolean => loaded.has(key);

/** What was said, once loaded. */
export function readAskPhotoConversation(key: string): readonly StoredAskPhotoMessage[] {
  return loaded.get(key) ?? NOTHING_SAID;
}

/** Keeps the whole conversation. False when it could not be stored. Callers pass Ask's full messages; `words` keeps only the stored fields. */
export function writeAskPhotoConversation<M extends StoredAskPhotoMessage>(key: string, messages: readonly M[]): Promise<boolean> {
  const row = rowKey(key);
  if (!row) return Promise.resolve(false);
  const kept = words(messages);
  const before = loaded.get(key);
  // Ask hands over the list at every render; nothing new needs no write.
  if (before && JSON.stringify(before) === JSON.stringify(kept)) return writes.then(() => !failed.has(key));
  loaded.set(key, kept);
  const [projectId, projectCreatedAt, photoId] = row;
  return inTurn(async () => {
    await oldListMoved().catch(() => undefined);
    await database.transact(STORE, 'readwrite', async tx => {
      const store = tx.objectStore(STORE);
      const elsewhere = linesBeyond(messagesOf(await ask<unknown>(store.get(row))), inRow.get(key) ?? NOTHING_SAID, kept);
      // Lines this window has not been handed stay, however often it writes. One it says itself is its own from then on.
      const unread = [...linesBeyond(saidElsewhere.get(key) ?? NOTHING_SAID, kept), ...elsewhere];
      const all = [...unread, ...kept];
      if (all.length) await ask(store.put({ v: 1, projectId, projectCreatedAt, photoId, messages: all } satisfies ConversationRow));
      else await ask(store.delete(row));
      return { unread, all };
    }).then(({ unread, all }) => {
      // Said before the row was read here: a screen that opens later is handed the whole conversation.
      if (!inRow.has(key) && loaded.get(key) === kept) loaded.set(key, all);
      saidElsewhere.set(key, unread);
      inRow.set(key, all);
    });
  }).then(() => { failed.delete(key); return true; }, () => { failed.add(key); return false; });
}

/** Deletes the conversations about these photos, or about every photo of the project, also those this build cannot read. */
export async function deleteAskPhotoConversations(project: { readonly projectId: string; readonly projectCreatedAt: number }, photoIds?: readonly string[]): Promise<void> {
  const { projectId, projectCreatedAt } = project;
  const named = (key: string) => {
    const [id, createdAt, photoId] = rowKey(key) ?? [];
    return id === projectId && createdAt === projectCreatedAt && (!photoIds || photoIds.includes(photoId!));
  };
  for (const key of loaded.keys()) {
    if (named(key)) for (const held of [loaded, inRow, saidElsewhere, failed]) held.delete(key);
  }
  await inTurn(async () => {
    await oldListMoved();
    const encoded = localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY);
    if (encoded) try { keepInOldList(encoded, entry => isRecord(entry) && typeof entry.key === 'string' && named(entry.key)); } catch { /* Not a list: nothing in it names a photo. */ }
    await database.transact(STORE, 'readwrite', async tx => {
      const store = tx.objectStore(STORE);
      if (photoIds) for (const id of photoIds) store.delete([projectId, projectCreatedAt, id]);
      else store.delete(IDBKeyRange.bound([projectId, projectCreatedAt], [projectId, projectCreatedAt, []]));
    });
  });
}
