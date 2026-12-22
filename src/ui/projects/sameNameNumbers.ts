const NONE: ReadonlyMap<string, number> = new Map();

/**
 * The place in the grid, counted from 1, of each shown photo whose name another shown photo also has. Thumbnails tell
 * such photos apart on screen; the number does it in words. The same empty map comes back when every name differs.
 */
export function sameNameNumbers(shown: readonly { readonly id: string; readonly title: string }[]): ReadonlyMap<string, number> {
  const firstAt = new Map<string, number>();
  let numbers: Map<string, number> | null = null;
  shown.forEach((photo, index) => {
    const name = photo.title.trim();
    const first = firstAt.get(name);
    if (first === undefined) { firstAt.set(name, index); return; }
    numbers ??= new Map();
    numbers.set(shown[first]!.id, first + 1);
    numbers.set(photo.id, index + 1);
  });
  return numbers ?? NONE;
}
