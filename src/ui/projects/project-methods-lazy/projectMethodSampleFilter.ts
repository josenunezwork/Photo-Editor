/** Keeps the entries whose title contains the query (case-insensitive), in their original order. An empty query returns the list unchanged. */
export function filterSampleOptionsByTitle<T>(
  options: readonly T[],
  query: string,
  titleOf: (option: T) => string,
): readonly T[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return options;
  return options.filter(option => titleOf(option).toLocaleLowerCase().includes(needle));
}
