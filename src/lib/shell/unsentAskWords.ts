/** Words for the new Ask that nothing has come of yet, on this device alone: they are there again after the app was killed. */
import { storedText, storeText } from '@/lib/platform/storedList';

const KEY = 'gimpshop:ask-unsent-words-v1';
/** The Ask panel's box, and the bar under the photo. */
type Place = 'box' | 'bar';
let isTaken = false;
/** Written since this start. */
const isOfNow = new Set<Place>();

function kept(): Partial<Record<Place, string>> {
  try {
    const read: unknown = JSON.parse(storedText(KEY) ?? '{}');
    return typeof read === 'object' && read !== null ? Object.fromEntries(Object.entries(read).filter(([place, words]) => (place === 'box' || place === 'bar') && typeof words === 'string').map(([place, words]) => [place, (words as string).slice(0, 2_000)])) : {};
  } catch { return {}; }
}
/** Empty words are forgotten. Without room it goes on without them. */
export function keepUnsentWords(place: Place, words: string): void {
  // Those of last time are not on the screen yet: an empty place says nothing about them.
  if (!isTaken && !isOfNow.has(place) && words.trim() === '') return;
  isOfNow.add(place);
  const all = kept();
  if ((all[place] ?? '') === words.trim()) return;
  if (words.trim() === '') delete all[place]; else all[place] = words.trim();
  // Only a convenience: a full disk is not told here.
  storeText(KEY, Object.keys(all).length > 0 ? JSON.stringify(all) : null, true);
}
/** What stood there when the app ended, as long as nobody has taken it. */
export function waitingUnsentWords(): readonly string[] {
  if (isTaken) return [];
  const all = kept();
  return [...new Set((['box', 'bar'] as const).flatMap(place => (isOfNow.has(place) ? [] : all[place] ?? [])))];
}
/** Once after each start. Later it is on the screen itself. */
export function unsentWordsOfLastTime(): readonly string[] {
  const words = waitingUnsentWords();
  isTaken = true;
  return words;
}
/** Where the words of last time stand now. They lie there alone, so that clearing that place forgets them. */
export function keepTakenWords(taken: Partial<Record<Place, string>>): void {
  for (const place of ['box', 'bar'] as const) if (taken[place] !== undefined || !isOfNow.has(place)) keepUnsentWords(place, taken[place] ?? '');
}
export function forgetUnsentWords(): void { isTaken = true; storeText(KEY, null, true); }
