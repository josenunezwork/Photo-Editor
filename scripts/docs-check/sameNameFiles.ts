/**
 * Tracked files whose names differ only in capitals, or only in `.ts` / `.tsx` / `.d.ts`.
 *
 * When an include pattern matches both `foo.test.ts` and `foo.test.tsx`, TypeScript keeps one and drops
 * the other without a word, so the dropped file is never type-checked. On a Mac disk, which ignores
 * capitals, `Foo.test.tsx` beside `foo.test.ts` is dropped too, and only Linux reports its errors.
 */
const TYPESCRIPT_FILE = /^(.+?)(?:\.d\.ts|\.tsx?)$/u;

/** Each group of same-name files, sorted. */
export function sameNameFiles(tracked: readonly string[]): string[][] {
  const groups = new Map<string, string[]>();
  for (const path of tracked) {
    const folded = path.toLowerCase();
    const stem = TYPESCRIPT_FILE.exec(folded)?.[1];
    const key = stem === undefined ? folded : `${stem}.ts`;
    const group = groups.get(key);
    if (group) group.push(path);
    else groups.set(key, [path]);
  }
  return [...groups.values()].filter((group) => group.length > 1).map((group) => [...group].sort());
}

export function sameNameFailures(tracked: readonly string[]): string[] {
  const groups = sameNameFiles(tracked);
  if (groups.length === 0) return [];
  return [
    'Files whose names differ only in capitals or in .ts/.tsx: TypeScript skips all but one of each group. '
    + 'Rename one, for example Foo.test.tsx to Foo.view.test.tsx.',
    ...groups.map((group) => `  - ${group.join(' and ')}`),
  ];
}
