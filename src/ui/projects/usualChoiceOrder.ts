/**
 * Puts the photos a remembered choice made a draft for ahead of the other ready photos, so the first row shows what
 * the app did unasked. Each part keeps the order it came in. When nothing would move, the list comes back as the same
 * array, so a caller that memoises on it does not redraw.
 *
 * Imports nothing on purpose: the project page loads this with its grid, and anything imported here would load with it.
 */
export function usualChoiceFirst<T>(ready: readonly T[], idOf: (item: T) => string, marked: ReadonlySet<string>): readonly T[] {
  if (marked.size === 0) return ready;
  const first: T[] = [];
  const rest: T[] = [];
  for (const item of ready) (marked.has(idOf(item)) ? first : rest).push(item);
  return first.length === 0 || rest.length === 0 ? ready : [...first, ...rest];
}
