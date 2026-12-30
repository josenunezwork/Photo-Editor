// Matches macOS disk equivalence (NFD, ü, ß/ss, σ/ς): lowercase before uppercase so ẞ folds with ß, and leave dotless ı untouched.
export const nameOnDisk = (path: string): string => path.normalize('NFD').toLowerCase().replace(/[^ı]+/gu, part => part.toUpperCase()).normalize('NFD');

export function firstSameFile(names: readonly string[]): readonly [number, number] | null {
  const seen = new Map<string, number>();
  for (const [index, name] of names.entries()) {
    const earlier = seen.get(nameOnDisk(name));
    if (earlier !== undefined) return [earlier, index];
    seen.set(nameOnDisk(name), index);
  }
  return null;
}
