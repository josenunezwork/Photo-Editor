import { lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { batchRead, missing, refuseHeldOutPath } from './batchJournal';
import { holdClusters, holdClustersText, treeRefusal } from './holdClusters';
import { RELEASE_TREE_REPORT } from './release';
import { message } from './storage';

export const HOLD_CLUSTERS_USAGE = 'npm run catalogue:holds -- --report REPORT.json|RELEASE_OUT_DIR [--json]\n'
  + 'Counts each held photo of one flat release once, by the reasons of the last stage that held it. Reads only; writes nothing.';

const readJson = async (path: string): Promise<unknown> => JSON.parse((await batchRead(path)).toString('utf8'));

async function readReport(path: string): Promise<unknown> {
  const target = refuseHeldOutPath(resolve(path));
  if (!(await lstat(target)).isDirectory()) return readJson(target);
  // A recursive release keeps the root folder's own report.json beside the tree report; reading it alone would
  // quietly cover one folder of many.
  const tree = join(target, RELEASE_TREE_REPORT);
  const treeFound = await lstat(tree).then(() => true, error => { if (missing(error)) return false; throw error; });
  if (treeFound) throw new Error(treeRefusal(await readJson(tree).catch(() => null)));
  return readJson(join(target, 'report.json'));
}

/** Exit 1 on invalid input, 0 otherwise. */
export async function holdClustersCommand(argv: readonly string[],
  io: { out: (text: string) => void; err: (text: string) => void } = { out: text => process.stdout.write(text), err: text => process.stderr.write(text) }): Promise<number> {
  const args = argv.filter(arg => arg !== '--');
  if (args.includes('--help') || args.includes('-h')) { io.out(HOLD_CLUSTERS_USAGE + '\n'); return 0; }
  try {
    const at = args.indexOf('--report');
    const path = at >= 0 ? args[at + 1] : undefined;
    const unknown = args.filter((arg, i) => arg !== '--json' && i !== at && i !== at + 1);
    if (!path || path.startsWith('--') || unknown.length) throw new Error('Usage: ' + HOLD_CLUSTERS_USAGE);
    const result = holdClusters(await readReport(path));
    io.out((args.includes('--json') ? JSON.stringify(result) : holdClustersText(result)) + '\n');
    return 0;
  } catch (error) {
    io.err('Hold clusters refused: ' + message(error) + '\n');
    return 1;
  }
}

const entry = process.argv[1];
if (!process.env.VITEST && entry && (resolve(entry) === fileURLToPath(import.meta.url) || /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entry))) {
  process.exitCode = await holdClustersCommand(process.argv.slice(2));
}
