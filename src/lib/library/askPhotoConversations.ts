import { isRecord } from '@/lib/guards';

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
function readTranscripts(): PhotoTranscript[] {
  const encoded = localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY);
  if (!encoded || encoded.length * 2 > ASK_PHOTO_STORAGE_BYTES) return [];
  const raw: unknown = JSON.parse(encoded);
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry): PhotoTranscript[] => {
    if (!isRecord(entry) || typeof entry.key !== 'string' || !Array.isArray(entry.messages)
      || entry.messages.length > ASK_PHOTO_MESSAGE_LIMIT || !entry.messages.every(message => isRecord(message)
        && typeof message.id === 'string' && (message.role === 'user' || message.role === 'assistant')
        && typeof message.text === 'string' && (message.savedPhotos === undefined || isStoredAskSavedPhotos(message.savedPhotos)) && (message.reply === undefined || typeof message.reply === 'string')
        && (message.via === undefined || message.via === 'typed' || message.via === 'picked')
        && (message.label === undefined || typeof message.label === 'string'))) return [];
    return [{ key: entry.key, messages: words(entry.messages as readonly StoredAskPhotoMessage[]) }];
  });
}
export function readAskPhotoConversation(key: string): readonly StoredAskPhotoMessage[] {
  try { return readTranscripts().find(entry => entry.key === key)?.messages ?? []; }
  catch { return []; }
}
// Callers pass Ask's full messages; `words` keeps only the stored fields.
export function writeAskPhotoConversation<M extends StoredAskPhotoMessage>(key: string, messages: readonly M[]): boolean {
  try {
    const transcripts = readTranscripts().filter(entry => entry.key !== key);
    const current = { key, messages: [...words(messages)] };
    // UTF-16 bytes conservatively bound the entire serialized payload, including ids and JSON escaping.
    while (current.messages.length && JSON.stringify([current]).length * 2 > ASK_PHOTO_STORAGE_BYTES) current.messages.shift();
    if (current.messages.length) transcripts.push(current);
    while (transcripts.length && JSON.stringify(transcripts).length * 2 > ASK_PHOTO_STORAGE_BYTES) transcripts.shift();
    localStorage.setItem(ASK_PHOTO_CONVERSATIONS_KEY, JSON.stringify(transcripts));
    return true;
  } catch { return false; }
}
export function clearAskPhotoConversation(key: string): boolean {
  try {
    const transcripts = readTranscripts().filter(entry => entry.key !== key);
    if (transcripts.length) localStorage.setItem(ASK_PHOTO_CONVERSATIONS_KEY, JSON.stringify(transcripts));
    else localStorage.removeItem(ASK_PHOTO_CONVERSATIONS_KEY);
    return true;
  } catch { return false; }
}
