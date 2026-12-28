/**
 * Copies in the order they are worth keeping. The resource map alone cannot say it: a layer that a merge took off the photo
 * keeps its old, early place there. What no step names goes last, the youngest first.
 */
export function orderCopies<T extends { readonly id: string }>(copies: readonly T[], newestFirst: readonly string[] = []): T[] {
  const byId = new Map(copies.map((copy) => [copy.id, copy]));
  const named = [...new Set(newestFirst)].flatMap((id) => byId.get(id) ?? []);
  const isNamed = new Set(named);
  return [...named, ...copies.filter((copy) => !isNamed.has(copy)).reverse()];
}
