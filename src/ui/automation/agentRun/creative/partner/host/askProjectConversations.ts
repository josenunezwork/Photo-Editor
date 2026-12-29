import { isStoredAskSavedPhotos, storedAskSavedPhotos } from '@/lib/library/askPhotoConversations';
import { ASK_SET_REVIEW_THREAD_COPY as ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';
import { useCallback, useSyncExternalStore } from 'react';
import type { AskMessage } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { ASK_WORK_UNDO_UNFINISHED, ASK_WORK_UNDOING } from '@/ui/automation/agentRun/creative/partner/askSetReplies';
import { isRecord } from '@/lib/guards';
import { listJsonKeepingUnreadable, storedText, storeText, withRowsOfOtherWindows } from '@/lib/platform/storedList';
import { ASK_PROJECT_COPY } from './askProjectCopy';

const PREFIX = 'gimpshop:ask-project-conversation:v1:';
const LIMIT = 100;
const EMPTY: readonly AskMessage[] = [];
const cache = new Map<string, readonly AskProjectThreadLine[]>();
/** Per thread, the lines this window last read or handed in: they tell its own removals from another window's new lines. */
const seenIds = new Map<string, readonly string[]>();
/** Per thread, every line that was stored when this window last looked: one of them that is gone was removed elsewhere. */
const storedIds = new Map<string, readonly string[]>();
const listeners = new Set<() => void>();
export const askProjectConversationKey = (id: string, createdAt: number) => `${PREFIX}${encodeURIComponent(id)}:${createdAt}`;

/**
 * A project thread line. The one kind beyond a plain Ask message is a kept photo fix: an assistant line whose `text` is
 * the person's request and whose `keptPhotoId` names the project photo it was kept on. It is an assistant line so it
 * never counts as a request (request numbering, history and "has requests" read user lines only). The photo's name and
 * thumbnail are looked up when the line is drawn, so a rename shows and no pixels are stored.
 */
export type AskProjectThreadLine = AskMessage & { readonly keptPhotoId?: string };
export type AskProjectKeptFixLine = AskProjectThreadLine & { readonly role: 'assistant'; readonly keptPhotoId: string };

export const isAskProjectKeptFix = (line: AskProjectThreadLine): line is AskProjectKeptFixLine =>
  line.role === 'assistant' && typeof line.keptPhotoId === 'string' && line.keptPhotoId !== '';

/**
 * Appends one kept-fix line for one Keep. `id` must be the Keep's own id: a second call with it (a re-render, a
 * repeated effect) returns `lines` unchanged, so one Keep never writes two lines. Blank words or photo record nothing.
 */
export function withAskProjectKeptFix(lines: readonly AskProjectThreadLine[], fix: Readonly<{ id: string; photoId: string; request: string }>): readonly AskProjectThreadLine[] {
  const request = fix.request.trim();
  if (!request || !fix.photoId || lines.some(line => line.id === fix.id)) return lines;
  const line: AskProjectKeptFixLine = { id: fix.id, role: 'assistant', text: request, keptPhotoId: fix.photoId };
  return [...lines, line];
}

/**
 * The project thread as drawn: a kept-fix line reads as the photo's current name, the change and "Kept", never as the
 * stored words alone under Ask's name. Display only: writes go through the stored lines, so nothing here is saved.
 */
export function askProjectThreadForDisplay(lines: readonly AskProjectThreadLine[], photoName: (photoId: string) => string | null): readonly AskProjectThreadLine[] {
  if (!lines.some(isAskProjectKeptFix)) return lines;
  return lines.map(line => isAskProjectKeptFix(line)
    ? { ...line, text: ASK_PROJECT_COPY.keptFixLine(photoName(line.keptPhotoId) ?? ASK_PROJECT_COPY.photoUnavailable, line.text) }
    : line);
}

/** Persist only a bounded transcript of words and saved-photo navigation references, never a draft, source, review, grant, or native frame. */
export function projectConversationWords(messages: readonly AskProjectThreadLine[]): readonly AskProjectThreadLine[] {
  return messages.slice(-LIMIT).map(message => ({ id: message.id.slice(0, 160), role: message.role, text: (message.role === 'assistant' ? message.text.replace(ASK_SET_REVIEW_COPY.legacyUndoHint, '') : message.text).slice(0, 8000),
    ...(message.reply === undefined ? {} : { reply: (message.reply === ASK_WORK_UNDOING ? ASK_WORK_UNDO_UNFINISHED : message.reply).replace(ASK_SET_REVIEW_COPY.legacyUndoHint, '').slice(0, 8000) }),
    ...(message.requestOrdinal === undefined ? {} : { requestOrdinal: message.requestOrdinal }),
    ...(message.savedPhotos ? { savedPhotos: storedAskSavedPhotos(message.savedPhotos) } : {}),
    ...(message.photoIds ? { photoIds: message.photoIds.slice(0, 1000).map(id => id.slice(0, 160)) } : {}),
    ...(isAskProjectKeptFix(message) ? { keptPhotoId: message.keptPhotoId.slice(0, 160) } : {}),
  }));
}
/** Null for a stored line this version cannot read. */
function parseLine(entry: unknown): AskProjectThreadLine | null {
  return isRecord(entry)
    && typeof entry.id === 'string' && (entry.role === 'user' || entry.role === 'assistant') && typeof entry.text === 'string'
    && (entry.savedPhotos === undefined || isStoredAskSavedPhotos(entry.savedPhotos))
    && (entry.reply === undefined || typeof entry.reply === 'string')
    && (entry.requestOrdinal === undefined || Number.isSafeInteger(entry.requestOrdinal))
    && (entry.photoIds === undefined || Array.isArray(entry.photoIds) && entry.photoIds.every(id => typeof id === 'string'))
    && (entry.keptPhotoId === undefined || typeof entry.keptPhotoId === 'string')
    ? projectConversationWords([entry as unknown as AskProjectThreadLine])[0]! : null;
}
function storedLines(encoded: string | null): readonly AskProjectThreadLine[] {
  const raw: unknown = encoded ? JSON.parse(encoded) : [];
  return Array.isArray(raw) ? raw.map(parseLine).filter(line => line !== null) : EMPTY;
}
export function readAskProjectConversation(key: string): readonly AskProjectThreadLine[] {
  const current = cache.get(key);
  if (current) return current;
  let messages: readonly AskProjectThreadLine[] = EMPTY;
  try { messages = storedLines(storedText(key)).slice(-LIMIT); } catch { /* Unavailable storage leaves the current conversation usable. */ }
  cache.set(key, messages);
  seenIds.set(key, messages.map(line => line.id));
  storedIds.set(key, seenIds.get(key)!);
  return messages;
}
/**
 * Stores this window's thread. Lines another window stored since this one last read or wrote the thread stay, and so
 * do lines this version cannot read. False when storage holds something other than a list.
 */
export function writeAskProjectConversation(key: string, messages: readonly AskProjectThreadLine[]): boolean {
  cache.set(key, messages);
  let saved = false;
  try {
    const encoded = storedText(key);
    // A thread that is gone as a whole was cleared with site data or elsewhere, which `heard` tells; what is on the screen is written again.
    const lines = encoded === null ? messages : withRowsOfOtherWindows(messages, storedLines(encoded), seenIds.get(key) ?? [], line => line.id);
    saved = storeText(key, listJsonKeepingUnreadable(projectConversationWords(lines), encoded, parseLine));
    if (saved) {
      cache.set(key, lines);
      seenIds.set(key, messages.map(line => line.id));
      storedIds.set(key, lines.slice(-LIMIT).map(line => line.id));
    }
  } catch { /* Not a list: a newer version's, which stays. */ }
  for (const listener of listeners) listener();
  return saved;
}
export function clearAskProjectConversation(key: string): boolean {
  cache.set(key, EMPTY);
  seenIds.delete(key);
  const cleared = storeText(key, null);
  for (const listener of listeners) listener();
  return cleared;
}
/** Another window's lines join the open thread, whose own lines keep what is never stored, such as a draft's state. */
function heard({ key }: StorageEvent): void {
  for (const [thread, lines] of cache) {
    if (key !== null && key !== thread) continue;
    try {
      const stored = storedLines(storedText(thread));
      cache.set(thread, withRowsOfOtherWindows(lines, stored, storedIds.get(thread) ?? [], line => line.id));
      storedIds.set(thread, stored.map(line => line.id));
    } catch { /* A newer version's: this window keeps what it shows. */ }
  }
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  if (!listeners.size) window.addEventListener('storage', heard);
  listeners.add(listener);
  return () => { listeners.delete(listener); if (!listeners.size) window.removeEventListener('storage', heard); };
};
export function useAskProjectConversation(key: string | null) {
  const messages = useSyncExternalStore(subscribe, () => key ? readAskProjectConversation(key) : EMPTY);
  // Typed as plain messages so the host can swap this setter with a photo thread's; kept-fix lines ride along unchanged.
  const update = useCallback((next: readonly AskMessage[] | ((current: readonly AskMessage[]) => readonly AskMessage[])) => key
    ? writeAskProjectConversation(key, typeof next === 'function' ? next(readAskProjectConversation(key)) : next) : false, [key]);
  return { messages, update, clear: () => key ? clearAskProjectConversation(key) : false };
}
