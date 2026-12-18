import { isStoredAskSavedPhotos, storedAskSavedPhotos } from '@/lib/library/askPhotoConversations';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';
import { useCallback, useSyncExternalStore } from 'react';
import type { AskMessage } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { isRecord } from '@/lib/guards';

const PREFIX = 'gimpshop:ask-project-conversation:v1:';
const LIMIT = 100;
const EMPTY: readonly AskMessage[] = [];
const cache = new Map<string, readonly AskMessage[]>();
const listeners = new Set<() => void>();
export const askProjectConversationKey = (id: string, createdAt: number) => `${PREFIX}${encodeURIComponent(id)}:${createdAt}`;

/** Persist only a bounded transcript of words and saved-photo navigation references, never a draft, source, review, grant, or native frame. */
export function projectConversationWords(messages: readonly AskMessage[]): readonly AskMessage[] {
  return messages.slice(-LIMIT).map(message => ({ id: message.id.slice(0, 160), role: message.role, text: (message.role === 'assistant' ? message.text.replace(ASK_SET_REVIEW_COPY.legacyUndoHint, '') : message.text).slice(0, 8000),
    ...(message.reply === undefined ? {} : { reply: message.reply.replace(ASK_SET_REVIEW_COPY.legacyUndoHint, '').slice(0, 8000) }),
    ...(message.requestOrdinal === undefined ? {} : { requestOrdinal: message.requestOrdinal }),
    ...(message.savedPhotos ? { savedPhotos: storedAskSavedPhotos(message.savedPhotos) } : {}),
    ...(message.photoIds ? { photoIds: message.photoIds.slice(0, 1000).map(id => id.slice(0, 160)) } : {}),
  }));
}
export function readAskProjectConversation(key: string): readonly AskMessage[] {
  const current = cache.get(key);
  if (current) return current;
  let messages: readonly AskMessage[] = EMPTY;
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (Array.isArray(raw) && raw.length <= LIMIT && raw.every(entry => isRecord(entry)
      && typeof entry.id === 'string' && (entry.role === 'user' || entry.role === 'assistant') && typeof entry.text === 'string'
      && (entry.savedPhotos === undefined || isStoredAskSavedPhotos(entry.savedPhotos))
      && (entry.reply === undefined || typeof entry.reply === 'string')
      && (entry.requestOrdinal === undefined || Number.isSafeInteger(entry.requestOrdinal))
      && (entry.photoIds === undefined || Array.isArray(entry.photoIds) && entry.photoIds.every(id => typeof id === 'string')))) {
      messages = projectConversationWords(raw as unknown as readonly AskMessage[]);
    }
  } catch { /* Unavailable storage leaves the current conversation usable. */ }
  cache.set(key, messages);
  return messages;
}
export function writeAskProjectConversation(key: string, messages: readonly AskMessage[]): boolean {
  cache.set(key, messages);
  let saved = true;
  try { localStorage.setItem(key, JSON.stringify(projectConversationWords(messages))); } catch { saved = false; }
  for (const listener of listeners) listener();
  return saved;
}
export function clearAskProjectConversation(key: string): boolean {
  cache.set(key, EMPTY);
  let cleared = true;
  try { localStorage.removeItem(key); } catch { cleared = false; }
  for (const listener of listeners) listener();
  return cleared;
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function useAskProjectConversation(key: string | null) {
  const messages = useSyncExternalStore(subscribe, () => key ? readAskProjectConversation(key) : EMPTY);
  const update = useCallback((next: readonly AskMessage[] | ((current: readonly AskMessage[]) => readonly AskMessage[])) => key
    ? writeAskProjectConversation(key, typeof next === 'function' ? next(readAskProjectConversation(key)) : next) : false, [key]);
  return { messages, update, clear: () => key ? clearAskProjectConversation(key) : false };
}
