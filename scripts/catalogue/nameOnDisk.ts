/**
 * One text for all names a Mac's disk takes as the same file: "Mug.png" and "mug.png", both spellings of ü, ß and ss,
 * σ and ς. Lower before upper, or ẞ stays apart from ß; ı keeps its own place, as it does on the disk.
 * For comparing only: a file keeps the name it has.
 */
export const nameOnDisk = (path: string): string => path.normalize('NFD').toLowerCase().replace(/[^ı]+/gu, part => part.toUpperCase()).normalize('NFD');

/** The places of the first two names that would be one file on a Mac, or null when each is a file of its own. */
export function firstSameFile(names: readonly string[]): readonly [number, number] | null {
  const seen = new Map<string, number>();
  for (const [index, name] of names.entries()) {
    const earlier = seen.get(nameOnDisk(name));
    if (earlier !== undefined) return [earlier, index];
    seen.set(nameOnDisk(name), index);
  }
  return null;
}
