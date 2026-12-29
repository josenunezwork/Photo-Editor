import { isStoredAskSavedPhotos, storedAskSavedPhotos } from '@/lib/library/askPhotoConversations';
import { createProjectRows, type ProjectRowKey } from '@/lib/library/projectRows';
import { ASK_SET_REVIEW_THREAD_COPY as ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';
import { useCallback, useSyncExternalStore } from 'react';
import type { AskMessage } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { isRecord } from '@/lib/guards';
import { ASK_PROJECT_COPY } from './askProjectCopy';

const PREFIX = 'gimpshop:ask-project-conversation:v1:';
/** The newest lines, read at once from their own localStorage key. The lines before them have a row in the project's notes. */
const NEWEST = 100;
const EMPTY: readonly AskMessage[] = [];
const cache = new Map<string, readonly AskProjectThreadLine[]>();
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

/** Persist only words and saved-photo navigation references, never a draft, source, review, grant, or native frame. */
export function projectConversationWords(messages: readonly AskProjectThreadLine[]): readonly AskProjectThreadLine[] {
  return messages.map(message => ({ id: message.id.slice(0, 160), role: message.role, text: (message.role === 'assistant' ? message.text.replace(ASK_SET_REVIEW_COPY.legacyUndoHint, '') : message.text).slice(0, 8000),
    ...(message.reply === undefined ? {} : { reply: message.reply.replace(ASK_SET_REVIEW_COPY.legacyUndoHint, '').slice(0, 8000) }),
    ...(message.requestOrdinal === undefined ? {} : { requestOrdinal: message.requestOrdinal }),
    ...(message.savedPhotos ? { savedPhotos: storedAskSavedPhotos(message.savedPhotos) } : {}),
    ...(message.photoIds ? { photoIds: message.photoIds.slice(0, 1000).map(id => id.slice(0, 160)) } : {}),
    ...(isAskProjectKeptFix(message) ? { keptPhotoId: message.keptPhotoId.slice(0, 160) } : {}),
  }));
}
function storedLines(raw: unknown): readonly AskProjectThreadLine[] | null {
  return Array.isArray(raw) && raw.every(entry => isRecord(entry)
    && typeof entry.id === 'string' && (entry.role === 'user' || entry.role === 'assistant') && typeof entry.text === 'string'
    && (entry.savedPhotos === undefined || isStoredAskSavedPhotos(entry.savedPhotos))
    && (entry.reply === undefined || typeof entry.reply === 'string')
    && (entry.requestOrdinal === undefined || Number.isSafeInteger(entry.requestOrdinal))
    && (entry.photoIds === undefined || Array.isArray(entry.photoIds) && entry.photoIds.every(id => typeof id === 'string'))
    && (entry.keptPhotoId === undefined || typeof entry.keptPhotoId === 'string'))
    ? projectConversationWords(raw as unknown as readonly AskProjectThreadLine[]) : null;
}

const earlierRows = createProjectRows<readonly AskProjectThreadLine[]>({ kind: 'ask-earlier', parse: storedLines });
const projectOf = (key: string): ProjectRowKey => {
  const end = key.lastIndexOf(':');
  return { projectId: decodeURIComponent(key.slice(PREFIX.length, end)), projectCreatedAt: Number(key.slice(end + 1)) };
};
const sameLine = (a: AskProjectThreadLine) => (b: AskProjectThreadLine) => a.id === b.id && a.role === b.role && a.text === b.text;
/** `earlier`, then every line of `later`; a line in both is said once, as `later` has it. */
const saidOnce = (earlier: readonly AskProjectThreadLine[], later: readonly AskProjectThreadLine[]) => {
  const beyond = earlier.filter(line => !later.some(sameLine(line)));
  return beyond.length ? [...beyond, ...later] : later;
};

export function readAskProjectConversation(key: string): readonly AskProjectThreadLine[] {
  const current = cache.get(key);
  if (current) return current;
  let messages: readonly AskProjectThreadLine[] = EMPTY;
  try { messages = storedLines(JSON.parse(localStorage.getItem(key) ?? 'null')) ?? EMPTY; } catch { /* Unavailable storage leaves the current conversation usable. */ }
  cache.set(key, messages);
  void earlierRows.load(projectOf(key)).then(earlier => {
    const now = cache.get(key) ?? EMPTY;
    const whole = earlier ? saidOnce(earlier, now) : now;
    if (whole === now) return;
    cache.set(key, whole);
    for (const listener of listeners) listener();
  });
  return messages;
}

/** Moves all but the newest lines to their row. They leave localStorage only once that row is stored. */
async function moveEarlier(key: string, words: readonly AskProjectThreadLine[]): Promise<void> {
  const earlier = words.slice(0, -NEWEST);
  if (!await earlierRows.change(projectOf(key), stored => saidOnce(stored ?? EMPTY, earlier))) return;
  try {
    const kept = storedLines(JSON.parse(localStorage.getItem(key) ?? 'null'));
    const left = kept?.filter(line => !earlier.some(sameLine(line)));
    if (kept && left && left.length < kept.length) localStorage.setItem(key, JSON.stringify(left));
  } catch { /* The lines are in both places until the next one is said. */ }
}

export function writeAskProjectConversation(key: string, messages: readonly AskProjectThreadLine[]): boolean {
  cache.set(key, messages);
  let saved = true;
  const words = projectConversationWords(messages);
  const inRow = earlierRows.read(projectOf(key)) ?? EMPTY;
  const unmoved = words.length > NEWEST ? words.filter((line, index) => index >= words.length - NEWEST || !inRow.some(sameLine(line))) : words;
  try { localStorage.setItem(key, JSON.stringify(unmoved)); } catch { saved = false; }
  if (saved && unmoved.length > NEWEST) void moveEarlier(key, words);
  for (const listener of listeners) listener();
  return saved;
}
export function clearAskProjectConversation(key: string): boolean {
  cache.set(key, EMPTY);
  void earlierRows.change(projectOf(key), () => null);
  let cleared = true;
  try { localStorage.removeItem(key); } catch { cleared = false; }
  for (const listener of listeners) listener();
  return cleared;
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function useAskProjectConversation(key: string | null) {
  const messages = useSyncExternalStore(subscribe, () => key ? readAskProjectConversation(key) : EMPTY);
  // Typed as plain messages so the host can swap this setter with a photo thread's; kept-fix lines ride along unchanged.
  const update = useCallback((next: readonly AskMessage[] | ((current: readonly AskMessage[]) => readonly AskMessage[])) => key
    ? writeAskProjectConversation(key, typeof next === 'function' ? next(readAskProjectConversation(key)) : next) : false, [key]);
  return { messages, update, clear: () => key ? clearAskProjectConversation(key) : false };
}
