import { useSyncExternalStore } from 'react';

/**
 * What a sent request carried besides its words: the marked area and the added image, for the one line under the
 * request in the thread. Held in memory for this page only and never stored: the record keeps the image's name, never
 * the file. A turn starts out claiming nothing. The area counts once a request really read it. The image counts only once
 * a model receipt lists it: the engine's panel taking it proves nothing, because the Send card can still be cancelled, the
 * image left unticked or only the words sent, and then the line says nothing about it.
 */
export interface AskTurnInputs {
  readonly documentId: string;
  readonly words: string;
  /** A message in the thread owns this record; a second turn with the same words never inherits it. */
  readonly claimed: boolean;
  readonly areaMarked: boolean;
  readonly areaUsed: boolean;
  /** `waiting` while nothing is known. `left`: no run held it. `sent` is final: a later run without it unsends nothing. */
  readonly image: Readonly<{ name: string; state: 'waiting' | 'sent' | 'left' }> | null;
}

export const ASK_TURN_INPUTS_COPY = Object.freeze({
  area: 'This Area',
  image: (name: string) => `Image: ${name}`,
  imageLeft: (name: string) => `Image: ${name} · not sent`,
});

/** As many turns as a stored thread keeps. */
const LIMIT = 200;
const turns = new Map<number, AskTurnInputs>();
const listeners = new Set<() => void>();
let sequence = 0;
/** The latest send's image record until a message claims it; the next send without an image forgets it. */
let unclaimed: number | null = null;

function put(key: number, next: AskTurnInputs): void {
  turns.set(key, Object.freeze(next));
  if (turns.size > LIMIT) turns.delete(turns.keys().next().value!);
  for (const listener of [...listeners]) listener();
}

function newest(matches: (turn: AskTurnInputs) => boolean): readonly [number, AskTurnInputs] | null {
  return [...turns].reverse().find(([, turn]) => matches(turn)) ?? null;
}

const sameRequest = (documentId: string | null, words: string) => (turn: AskTurnInputs) =>
  turn.documentId === documentId && turn.words.trim() === words.trim();

/** The composer sent an added image with these words. Returns the record its later fate is noted on. */
export function openAskTurnImage(documentId: string, words: string, name: string): number {
  const key = ++sequence;
  put(key, { documentId, words, claimed: false, areaMarked: false, areaUsed: false, image: Object.freeze({ name, state: 'waiting' }) });
  unclaimed = key;
  return key;
}

/** The composer sent words with no image: an earlier send nobody recorded must not lend its image to this one. */
export function forgetAskTurnImage(): void { unclaimed = null; }

/** The engine's panel took the image (its fate is open again), or it stayed in the composer. */
export function noteAskTurnImage(key: number, state: 'waiting' | 'left'): void {
  const turn = turns.get(key);
  if (turn?.image && turn.image.state !== 'sent' && turn.image.state !== state) put(key, { ...turn, image: Object.freeze({ ...turn.image, state }) });
}

/** The thread records a request: returns the key its message carries, or undefined when it had only words. */
export function claimAskTurnInputs(documentId: string | null, words: string, areaMarked: boolean): number | undefined {
  if (documentId === null) return undefined;
  const imageKey = unclaimed;
  const sent = imageKey === null ? undefined : turns.get(imageKey);
  if (imageKey !== null && sent && sameRequest(documentId, words)(sent)) {
    unclaimed = null;
    put(imageKey, { ...sent, claimed: true, areaMarked });
    return imageKey;
  }
  // A request with only words is recorded too, so what it does is never written on an older turn with the same words.
  const key = ++sequence;
  put(key, { documentId, words, claimed: true, areaMarked, areaUsed: false, image: null });
  return areaMarked ? key : undefined;
}

/** The person marked the area to answer a request already in the thread: its own record gains the area. */
export function markAskTurnArea(documentId: string, words: string): number | undefined {
  const found = newest(turn => turn.claimed && sameRequest(documentId, words)(turn));
  if (!found) return claimAskTurnInputs(documentId, words, true);
  put(found[0], { ...found[1], areaMarked: true });
  return found[0];
}

/** A request on this device read the marked area. */
export function noteAskTurnAreaRead(): void {
  const last = newest(turn => turn.claimed);
  if (last && last[1].areaMarked && !last[1].areaUsed) put(last[0], { ...last[1], areaUsed: true });
}

/**
 * What an engine run for these words is known to have carried; a field left out is not known. `sent` needs a model
 * receipt that lists the image, `left` a task that does not hold it.
 */
export function noteAskTurnRun(documentId: string | null, words: string, run: Readonly<{ area?: boolean; image?: 'sent' | 'left' }>): void {
  const found = newest(turn => turn.claimed && sameRequest(documentId, words)(turn));
  if (!found) return;
  const [key, turn] = found;
  const areaUsed = run.area ?? turn.areaUsed;
  const image = turn.image && run.image && turn.image.state !== 'sent' && turn.image.state !== run.image
    ? Object.freeze({ ...turn.image, state: run.image }) : turn.image;
  if (areaUsed !== turn.areaUsed || image !== turn.image) put(key, { ...turn, areaUsed, image });
}

/** The line under the request, or null when nothing is known to have gone with it. */
export function askTurnInputsLine(turn: AskTurnInputs | null): string | null {
  if (!turn) return null;
  const image = turn.image === null || turn.image.state === 'waiting' ? null
    : (turn.image.state === 'sent' ? ASK_TURN_INPUTS_COPY.image : ASK_TURN_INPUTS_COPY.imageLeft)(turn.image.name);
  return [turn.areaMarked && turn.areaUsed ? ASK_TURN_INPUTS_COPY.area : null, image].filter(Boolean).join(' · ') || null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useAskTurnInputsLine(key: number | undefined): string | null {
  return askTurnInputsLine(useSyncExternalStore(subscribe, () => key === undefined ? null : turns.get(key) ?? null, () => null));
}

export function resetAskTurnInputsForTests(): void {
  turns.clear();
  unclaimed = null;
  for (const listener of [...listeners]) listener();
}
