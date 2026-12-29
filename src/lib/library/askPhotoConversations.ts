import { isRecord } from '@/lib/guards';
import { listJsonKeepingUnreadable } from '@/lib/platform/storedList';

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

// The project thread also uses localStorage. This separate key bounds photo words without evicting any other data.
export const ASK_PHOTO_CONVERSATIONS_KEY = 'gimpshop:ask-photo-conversations:v1';
export const ASK_PHOTO_MESSAGE_LIMIT = 200;
export const ASK_PHOTO_STORAGE_BYTES = 2 * 1024 * 1024;
interface PhotoTranscript { key: string; messages: readonly StoredAskPhotoMessage[] }
export const askPhotoConversationKey = (projectId: string, createdAt: number, photoId: string) => JSON.stringify([projectId, createdAt, photoId]);

function words(messages: readonly StoredAskPhotoMessage[]): readonly StoredAskPhotoMessage[] {
  return messages.slice(-ASK_PHOTO_MESSAGE_LIMIT).map(message => ({
    id: message.id.slice(0, 160), role: message.role, text: message.text.slice(0, 8000),
    ...(message.savedPhotos ? { savedPhotos: storedAskSavedPhotos(message.savedPhotos) } : {}),
    ...(message.reply === undefined ? {} : { reply: message.reply.slice(0, 8000) }),
    ...(message.via === 'picked' ? { via: 'picked' as const, ...(typeof message.label === 'string' ? { label: message.label.slice(0, 160) } : {}) } : {}),
  }));
}
/** Null for a stored conversation this version cannot read. */
function parseTranscript(entry: unknown): PhotoTranscript | null {
  if (!isRecord(entry) || typeof entry.key !== 'string' || !Array.isArray(entry.messages)
    || entry.messages.length > ASK_PHOTO_MESSAGE_LIMIT || !entry.messages.every(message => isRecord(message)
      && typeof message.id === 'string' && (message.role === 'user' || message.role === 'assistant')
      && typeof message.text === 'string' && (message.savedPhotos === undefined || isStoredAskSavedPhotos(message.savedPhotos)) && (message.reply === undefined || typeof message.reply === 'string')
      && (message.via === undefined || message.via === 'typed' || message.via === 'picked')
      && (message.label === undefined || typeof message.label === 'string'))) return null;
  return { key: entry.key, messages: words(entry.messages as readonly StoredAskPhotoMessage[]) };
}
function readTranscripts(encoded: string | null): PhotoTranscript[] {
  const raw: unknown = encoded ? JSON.parse(encoded) : [];
  return Array.isArray(raw) ? raw.map(parseTranscript).filter(entry => entry !== null) : [];
}
export function readAskPhotoConversation(key: string): readonly StoredAskPhotoMessage[] {
  try { return readTranscripts(localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY)).find(entry => entry.key === key)?.messages ?? []; }
  catch { return []; }
}
/**
 * Callers pass Ask's full messages; `words` keeps only the stored fields. Conversations this version cannot read stay
 * stored and count towards the limit; the oldest readable ones make room. False, with storage untouched, when these
 * words do not fit beside the unreadable ones.
 */
export function writeAskPhotoConversation<M extends StoredAskPhotoMessage>(key: string, messages: readonly M[]): boolean {
  try {
    const stored = localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY);
    const json = (rows: readonly PhotoTranscript[]) => listJsonKeepingUnreadable(rows, stored, parseTranscript);
    const transcripts = readTranscripts(stored).filter(entry => entry.key !== key);
    const current = { key, messages: [...words(messages)] };
    // UTF-16 bytes conservatively bound the entire serialized payload, including ids and JSON escaping.
    const room = ASK_PHOTO_STORAGE_BYTES - json([]).length * 2;
    while (current.messages.length && JSON.stringify([current]).length * 2 > room) current.messages.shift();
    if (messages.length && !current.messages.length) return false;
    if (current.messages.length) transcripts.push(current);
    let next = json(transcripts);
    while (transcripts.length > 1 && next.length * 2 > ASK_PHOTO_STORAGE_BYTES) { transcripts.shift(); next = json(transcripts); }
    localStorage.setItem(ASK_PHOTO_CONVERSATIONS_KEY, next);
    return true;
  } catch { return false; }
}
/** The photo's words are deleted in every form, also a conversation of it that this version cannot read. */
export function clearAskPhotoConversation(key: string): boolean {
  try {
    const stored = localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY);
    const next = listJsonKeepingUnreadable(readTranscripts(stored).filter(entry => entry.key !== key), stored,
      entry => isRecord(entry) && entry.key === key ? entry : parseTranscript(entry));
    if (next !== '[]') localStorage.setItem(ASK_PHOTO_CONVERSATIONS_KEY, next);
    else localStorage.removeItem(ASK_PHOTO_CONVERSATIONS_KEY);
    return true;
  } catch { return false; }
}
