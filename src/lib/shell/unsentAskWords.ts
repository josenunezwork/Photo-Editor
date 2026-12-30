/** Words for the new Ask that nobody has sent yet, on this device alone: they are there again after the app was killed. */
const KEY = 'gimpshop:ask-unsent-words-v1';
/** The Ask panel's box, and the bar under the photo. */
type Place = 'box' | 'bar';
let isTaken = false;

function kept(): Partial<Record<Place, string>> {
  try {
    const read: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return typeof read === 'object' && read !== null ? Object.fromEntries(Object.entries(read).filter(([place, words]) => (place === 'box' || place === 'bar') && typeof words === 'string').map(([place, words]) => [place, (words as string).slice(0, 2_000)])) : {};
  } catch { return {}; }
}
/** Empty words are forgotten. Without room it goes on without them. */
export function keepUnsentWords(place: Place, words: string): void {
  // Those of last time are not on the screen yet: an empty place says nothing about them.
  if (!isTaken && words.trim() === '') return;
  const all = kept();
  if ((all[place] ?? '') === words.trim()) return;
  if (words.trim() === '') delete all[place]; else all[place] = words.trim();
  try { if (Object.keys(all).length > 0) localStorage.setItem(KEY, JSON.stringify(all)); else localStorage.removeItem(KEY); } catch { /* Only a convenience. */ }
}
/** Once after each start: what stood there when the app ended. Later it is on the screen itself. */
export function unsentWordsOfLastTime(): readonly string[] {
  if (isTaken) return [];
  isTaken = true;
  const { bar, box } = kept();
  return [...new Set([box, bar])].filter(words => words !== undefined);
}
export function forgetUnsentWords(): void { isTaken = true; try { localStorage.removeItem(KEY); } catch { /* Nothing is there. */ } }
