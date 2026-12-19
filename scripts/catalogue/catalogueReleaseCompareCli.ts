import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { batchInput, batchRead, missing, refuseHeldOutPath } from './batchJournal';
import { catalogueReleaseCompareText, compareCatalogueReleases } from './catalogueReleaseCompare';
import { message } from './storage';

export const RELEASE_COMPARE_USAGE = `npm run catalogue:compare -- --a PATH --b PATH [--json]
Says what changed between two flat catalogue releases. PATH is a release report.json or a flat release --out folder.
Photos are joined by their original's byte hash, so renamed or renumbered photos still pair.
It trusts each report's recorded hashes: it reads no image, hashes no output and writes nothing.
Recursive releases: compare each folder's report.json. Exit 0 when compared, 1 on invalid input.`;

/** A recursive release's tree report (`RELEASE_TREE_REPORT` in release.ts); restated so this CLI does not load the release pipeline. */
export const RELEASE_COMPARE_TREE_FILE = 'release-tree.json';

async function readReport(path: string, name: 'A' | 'B'): Promise<unknown> {
  const resolved = await batchInput(refuseHeldOutPath(path));
  let file = resolved;
  if ((await lstat(resolved)).isDirectory()) {
    const tree = await lstat(join(resolved, RELEASE_COMPARE_TREE_FILE)).then(() => true, error => { if (missing(error)) return false; throw error; });
    if (tree) throw new Error(`${name}: ${path} is a recursive release; compare each folder's report.json instead.`);
    file = join(resolved, 'report.json');
  }
  const bytes = await batchRead(refuseHeldOutPath(file), 256 * 1024 ** 2);
  try { return JSON.parse(bytes.toString('utf8')); }
  catch { throw new Error(`${name}: ${path} is not JSON.`); }
}

/** Runs the comparison for `argv`; prints output through `print`, errors through `printError`, and returns the exit code. */
export async function catalogueReleaseCompareCommand(
  argv: readonly string[],
  print: (line: string) => void = line => console.log(line),
  printError: (line: string) => void = line => console.error(line),
): Promise<number> {
  const args = argv.filter(arg => arg !== '--');
  if (args.includes('--help') || args.includes('-h')) { print(RELEASE_COMPARE_USAGE); return 0; }
  try {
    const paths: { a?: string; b?: string } = {};
    let json = false;
    for (let i = 0; i < args.length; i++) {
      const arg = args[i]!;
      const match = /^--(a|b)(?:=(.*))?$/su.exec(arg);
      if (arg === '--json') json = true;
      else if (match) {
        const value = match[2] ?? args[++i];
        if (!value || value.startsWith('--')) throw new Error(`--${match[1]} needs a path.`);
        paths[match[1] as 'a' | 'b'] = value;
      } else throw new Error('Unknown argument: ' + arg);
    }
    if (!paths.a || !paths.b) throw new Error('Pass --a PATH and --b PATH.');
    const result = compareCatalogueReleases(await readReport(paths.a, 'A'), await readReport(paths.b, 'B'));
    if (json) print(JSON.stringify(result));
    else for (const line of catalogueReleaseCompareText(result)) print(line);
    return 0;
  } catch (error) {
    printError('Catalogue release compare refused: ' + message(error));
    printError(RELEASE_COMPARE_USAGE.split('\n', 1)[0]!);
    return 1;
  }
}

const script = process.argv.findIndex(arg => arg.endsWith('catalogueReleaseCompareCli.ts'));
const entry = process.argv[1];
if (!process.env.VITEST && (script >= 0 || (entry && /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entry)))) {
  process.exitCode = await catalogueReleaseCompareCommand(process.argv.slice(script >= 0 ? script + 1 : 2));
}
