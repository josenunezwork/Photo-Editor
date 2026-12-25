import { combineReleaseReport } from './release';

/**
 * Splits a release's held photos into clusters that count each photo once, by the reasons of the last stage that held
 * it. A release's `holdGroups` count a photo in every group any stage gave a reason for, so a photo Method held for
 * `margin-text` after removing the vendor mark Prepare held it for is still in the `vendor-mark-present` group.
 */
export interface HoldCluster { groups: string[]; count: number; photos: string[] }
export interface HoldClusters {
  schema: 'catalogue-hold-clusters-v1';
  complete: boolean;
  count: number;
  held: number;
  /** Of the held ones, how many a named reviewer accepted. They stay in the clusters, which are about the tool. */
  accepted?: number;
  clusters: HoldCluster[];
}

interface ReportRow { acceptedBy?: unknown; source: string; status: string; reasons: unknown; prepareReasons: unknown; methodReasons: unknown }
interface ReportShape {
  schema?: unknown;
  complete?: unknown;
  rows?: unknown;
  holdGroups?: unknown;
  folders?: unknown;
}

const RELEASE_SCHEMA = 'catalogue-release-v1';
const TREE_SCHEMA = 'catalogue-release-tree-v1';

/** The refusal for a recursive release, naming each folder's report (paths relative to the tree's output). */
export function treeRefusal(tree: unknown): string {
  const folders = (tree as ReportShape | null)?.folders;
  const reports = Array.isArray(folders) ? folders.map(folder => (folder as { report?: unknown }).report).filter(report => typeof report === 'string') : [];
  return `This is a recursive release (${TREE_SCHEMA}), which has no rows. Run it on each folder's report`
    + (reports.length ? ': ' + reports.join(', ') : ' (folders[].report).');
}

// Each lookup runs a whole one-photo release report, and a report of hundreds of photos repeats a handful of reasons;
// the group depends on the reason string alone, so one lookup per distinct reason is enough.
const groupByReason = new Map<string, string>();

/**
 * The release group of one reason, as release.ts's own (private) grouping names it. A lone `.png` Prepare error is not
 * sent to Method, so the report holds that photo for exactly this reason and its one hold group is the answer.
 */
export function releaseGroupOf(reason: string): string {
  const known = groupByReason.get(reason);
  if (known !== undefined) return known;
  const report = combineReleaseReport([{ sourceImage: 'reason.png', listingId: 'reason', imageId: 'reason', status: 'error', complete: true,
    approvedForRelease: false, sourceSha256: null, outputs: [], exceptions: [{ reason, blocking: true }] }], []);
  const [group, ...rest] = report.holdGroups;
  if (!group || rest.length || group.count !== 1) throw new Error(`Could not derive the release group of ${JSON.stringify(reason)}.`);
  groupByReason.set(reason, group.reason);
  return group.reason;
}

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
const byKey = (a: readonly string[], b: readonly string[]) => { const x = a.join('\n'); const y = b.join('\n'); return x < y ? -1 : x > y ? 1 : 0; };

export function holdClusters(input: unknown): HoldClusters {
  const report = (input && typeof input === 'object' ? input : {}) as ReportShape;
  if (report.schema === TREE_SCHEMA) throw new Error(treeRefusal(report));
  if (report.schema !== RELEASE_SCHEMA) throw new Error(`Expected a ${RELEASE_SCHEMA} report, not ${JSON.stringify(report.schema ?? null)}.`);
  if (!Array.isArray(report.rows) || !Array.isArray(report.holdGroups)) throw new Error('The report has no rows or holdGroups list.');
  const memberships = new Map<string, Set<string>>();
  for (const group of report.holdGroups as { reason: string; photos: string[] }[]) {
    for (const photo of group.photos) memberships.set(photo, (memberships.get(photo) ?? new Set()).add(group.reason));
  }
  const rows = report.rows as ReportRow[];
  const held = rows.filter(row => row.status === 'held');
  const clusters = new Map<string, HoldCluster>();
  for (const row of held) {
    if (!strings(row.prepareReasons) || !strings(row.methodReasons)) throw new Error(`${row.source} has no prepareReasons/methodReasons list; use a ${RELEASE_SCHEMA} report written by the current release.`);
    if (!strings(row.reasons)) throw new Error(`${row.source} has no reasons list.`);
    // An unfinished run holds what it had not reached; otherwise Method's reasons, when it held the photo for any;
    // otherwise the row's reasons (Method held it with none, or never saw it, as with an unreadable PNG or JPEG).
    const deciding = row.reasons.includes('run-incomplete') ? ['run-incomplete'] : row.methodReasons.length ? row.methodReasons : row.reasons;
    const own = memberships.get(row.source) ?? new Set<string>();
    const found = [...new Set(deciding.map(releaseGroupOf))].sort();
    // The release lists a room scene, or a photo that is too small, under that one group although it has more reasons.
    const groups = own.size === 1 && found.some(group => own.has(group)) ? [...own] : found;
    for (const group of groups) if (!own.has(group)) throw new Error(`${row.source}: cluster ${group} is not one of its hold groups.`);
    const key = JSON.stringify(groups);
    const cluster = clusters.get(key) ?? { groups, count: 0, photos: [] };
    cluster.count += 1;
    cluster.photos.push(row.source);
    clusters.set(key, cluster);
  }
  const accepted = held.filter(row => row.acceptedBy).length;
  return { schema: 'catalogue-hold-clusters-v1', complete: report.complete === true, count: rows.length, held: held.length, ...(accepted ? { accepted } : {}),
    clusters: [...clusters.values()].sort((a, b) => b.count - a.count || byKey(a.groups, b.groups)) };
}

/**
 * Aggregates hold clusters across the folder reports of a recursive release (`catalogue-release-tree-v1`), prefixing
 * each photo with its folder (`.` stays unprefixed, matching `combineReleaseTree`).
 */
export function holdClustersForTree(
  entries: readonly { folder: string; report: unknown }[],
  treeComplete = true,
): HoldClusters {
  const clusters = new Map<string, HoldCluster>();
  let complete = treeComplete;
  let count = 0;
  let held = 0;
  let accepted = 0;
  for (const entry of entries) {
    const prefix = entry.folder && entry.folder !== '.' ? entry.folder.replace(/\/+$/u, '') + '/' : '';
    const sub = holdClusters(entry.report);
    if (!sub.complete) complete = false;
    count += sub.count;
    held += sub.held;
    accepted += sub.accepted ?? 0;
    for (const item of sub.clusters) {
      const key = JSON.stringify(item.groups);
      const cluster = clusters.get(key) ?? { groups: [...item.groups], count: 0, photos: [] };
      cluster.count += item.count;
      for (const photo of item.photos) cluster.photos.push(prefix + photo);
      clusters.set(key, cluster);
    }
  }
  return {
    schema: 'catalogue-hold-clusters-v1',
    complete,
    count,
    held,
    ...(accepted ? { accepted } : {}),
    clusters: [...clusters.values()].sort((a, b) => b.count - a.count || byKey(a.groups, b.groups)),
  };
}

/** The terminal lines: one per cluster, largest first. */
export function holdClustersText(result: HoldClusters): string {
  const head = `held ${result.held} of ${result.count} photos` + (result.accepted ? `, ${result.accepted} of them accepted by a named reviewer` : '') + (result.held ? ', each counted once by the last stage that held it:' : '.');
  const lines = [result.complete ? head[0]!.toUpperCase() + head.slice(1) : 'INCOMPLETE report (the run did not finish): ' + head];
  for (const cluster of result.clusters) lines.push(`  ${cluster.count}: ${cluster.groups.join(' + ') || '(no reason given)'}`);
  return lines.join('\n');
}
