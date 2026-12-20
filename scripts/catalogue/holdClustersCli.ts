import { lstat, realpath } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { batchInput, batchRead, missing, refuseHeldOutPath } from './batchJournal';
import { holdClusters, holdClustersForTree, holdClustersText, type HoldClusters } from './holdClusters';
import { RELEASE_TREE_REPORT } from './release';
import { inside, message } from './storage';

export const HOLD_CLUSTERS_USAGE = 'npm run catalogue:holds -- --report REPORT.json|RELEASE_OUT_DIR [--json]\n'
  + 'Counts each held photo of a flat or --recursive release once, by the reasons of the last stage that held it. Reads only; writes nothing.';

const TREE_SCHEMA = 'catalogue-release-tree-v1';

const readJson = async (path: string): Promise<unknown> => JSON.parse((await batchRead(path)).toString('utf8'));

async function contained(root: string, path: string): Promise<string> {
  refuseHeldOutPath(path);
  const absolute = resolve(root, path);
  if (!inside(root, absolute)) throw new Error('Release path escapes the release folder: ' + path);
  const real = await realpath(absolute).catch(error => { if (missing(error)) return absolute; throw error; });
  if (!inside(root, real)) throw new Error('Release path escapes the release folder: ' + path);
  return refuseHeldOutPath(real);
}

interface TreeShape { schema?: unknown; complete?: unknown; folders?: unknown }
interface TreeFolderEntry { folder?: unknown; report?: unknown }

async function readTreeClusters(treeDir: string, parsed: TreeShape): Promise<HoldClusters> {
  if (!Array.isArray(parsed.folders)) throw new Error('Not a catalogue release tree report.');
  const root = await batchInput(treeDir);
  const entries: { folder: string; report: unknown }[] = [];
  for (const item of parsed.folders as TreeFolderEntry[]) {
    const folder = item && typeof item === 'object' ? item.folder : undefined;
    const report = item && typeof item === 'object' ? item.report : undefined;
    if (typeof folder !== 'string' || !folder || typeof report !== 'string' || !report) {
      throw new Error('Invalid release tree folder entry.');
    }
    refuseHeldOutPath(folder);
    if (folder !== '.' && !inside(root, resolve(root, folder))) {
      throw new Error('Release path escapes the release folder: ' + folder);
    }
    const reportPath = await contained(root, report);
    entries.push({ folder, report: await readJson(reportPath) });
  }
  return holdClustersForTree(entries, parsed.complete !== false);
}

async function readHoldClusters(path: string): Promise<HoldClusters> {
  const target = refuseHeldOutPath(resolve(path));
  if ((await lstat(target)).isDirectory()) {
    // A recursive release keeps the root folder's own report.json beside the tree report; reading release-tree.json
    // aggregates every folder instead of quietly covering only the root.
    const tree = join(target, RELEASE_TREE_REPORT);
    const treeFound = await lstat(tree).then(() => true, error => { if (missing(error)) return false; throw error; });
    if (treeFound) {
      const parsed = await readJson(tree) as TreeShape;
      if (!parsed || typeof parsed !== 'object' || parsed.schema !== TREE_SCHEMA) {
        throw new Error('Not a catalogue release tree report.');
      }
      return readTreeClusters(target, parsed);
    }
    return holdClusters(await readJson(join(target, 'report.json')));
  }
  const parsed = await readJson(target);
  if (parsed && typeof parsed === 'object' && (parsed as TreeShape).schema === TREE_SCHEMA) {
    return readTreeClusters(dirname(target), parsed as TreeShape);
  }
  return holdClusters(parsed);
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
    const result = await readHoldClusters(path);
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
