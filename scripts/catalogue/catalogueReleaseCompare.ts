/**
 * What changed between two flat releases of the same catalogue. Rows are joined by the original's byte hash, never by
 * listing id (`product-N` renumbers when a photo is added) or output path (Method numbers outputs per folder, and the
 * prefix follows the route). Read-only: it trusts each report's recorded hashes and reads no image.
 */

export const CATALOGUE_RELEASE_COMPARE_SCHEMA = 'catalogue-release-compare-v1';

/** The fields of a `catalogue-release-v1` row this comparison reads. */
interface CompareRow {
  source: string;
  status: 'released' | 'held';
  route: 'prepare' | 'method' | null;
  sourceSha256: string | null;
  outputs: { path: string; sha256: string }[];
  reasons: string[];
  acceptedBy?: unknown;
}
interface CompareReport { complete: boolean; rows: CompareRow[]; holdGroups: { reason: string; photos: string[] }[] }

/** Precedence order: the first that applies is the pair's change. */
export const RELEASE_CHANGES = ['newly-released', 'newly-held', 'route-changed', 'output-changed', 'groups-changed', 'unchanged'] as const;
export type ReleaseChange = typeof RELEASE_CHANGES[number];

export interface ReleaseComparePhoto {
  change: ReleaseChange;
  joinedBy: 'bytes' | 'source';
  sha256: string | null;
  renamed?: true;
  a: { source: string; status: CompareRow['status']; route: CompareRow['route'] };
  b: { source: string; status: CompareRow['status']; route: CompareRow['route'] };
  /** On pairs held on both sides: raw reasons on one side only (they carry per-photo measurements, so they are not a change by themselves). */
  reasonDetail?: { onlyA: string[]; onlyB: string[] };
}

const TREE_REFUSAL = "This is a recursive release's tree report (catalogue-release-tree-v1); compare each folder's report.json instead.";

const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');

function releaseReport(value: unknown, side: 'A' | 'B'): CompareReport {
  const report = value as Partial<Record<string, unknown>> | null;
  if (report?.schema === 'catalogue-release-tree-v1') throw new Error(`${side}: ${TREE_REFUSAL}`);
  const valid = report !== null && typeof report === 'object' && report.schema === 'catalogue-release-v1' && typeof report.complete === 'boolean'
    && Array.isArray(report.holdGroups) && report.holdGroups.every(group => typeof group?.reason === 'string' && isStrings(group.photos))
    && Array.isArray(report.rows) && report.rows.every(row => typeof row?.source === 'string'
      && (row.status === 'released' || row.status === 'held') && (row.route === 'prepare' || row.route === 'method' || row.route === null)
      && (typeof row.sourceSha256 === 'string' || row.sourceSha256 === null) && isStrings(row.reasons)
      && Array.isArray(row.outputs) && row.outputs.every((output: { sha256?: unknown } | null) => typeof output?.sha256 === 'string'));
  if (!valid) throw new Error(`${side}: expected a catalogue-release-v1 report.`);
  const rows = report.rows as CompareRow[];
  if (new Set(rows.map(row => row.source)).size !== rows.length) throw new Error(`${side}: the report lists one source twice.`);
  return report as unknown as CompareReport;
}

const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, i) => item === b[i]);

/** The holdGroups of this report that list the photo, by each report's own grouping. */
const groupsOf = (report: CompareReport, source: string) => report.holdGroups.filter(group => group.photos.includes(source)).map(group => group.reason).sort(order);

function classify(ra: CompareReport, a: CompareRow, rb: CompareReport, b: CompareRow): ReleaseChange {
  if (a.status === 'held' && b.status === 'released') return 'newly-released';
  if (a.status === 'released' && b.status === 'held') return 'newly-held';
  if (a.status === 'released') {
    if (a.route !== b.route) return 'route-changed';
    const bytes = (row: CompareRow) => row.outputs.map(output => output.sha256).sort(order);
    return sameList(bytes(a), bytes(b)) ? 'unchanged' : 'output-changed';
  }
  return sameList(groupsOf(ra, a.source), groupsOf(rb, b.source)) ? 'unchanged' : 'groups-changed';
}

const side = (report: CompareReport) => ({ count: report.rows.length, released: report.rows.filter(row => row.status === 'released').length,
  held: report.rows.filter(row => row.status === 'held').length, complete: report.complete,
  // A name on a held picture is no change of the release: it is counted, and compared nowhere.
  ...(report.rows.some(row => row.acceptedBy) ? { accepted: report.rows.filter(row => row.acceptedBy).length } : {}) });

/**
 * Compares two `catalogue-release-v1` reports. Inside one byte hash, equal sources pair first, then exactly one leftover
 * on each side pairs as a rename; any other leftovers are ambiguous. Rows with no recorded hash pair only by equal source.
 */
export function compareCatalogueReleases(reportA: unknown, reportB: unknown) {
  const ra = releaseReport(reportA, 'A'), rb = releaseReport(reportB, 'B');
  const pairs: { a: CompareRow; b: CompareRow; joinedBy: 'bytes' | 'source' }[] = [];
  const ambiguous: { sha256: string; a: string[]; b: string[] }[] = [];
  const paired = new Set<CompareRow>();
  const byHash = (rows: readonly CompareRow[]) => {
    const map = new Map<string, CompareRow[]>();
    for (const row of rows) if (row.sourceSha256 !== null) map.set(row.sourceSha256, [...(map.get(row.sourceSha256) ?? []), row]);
    return map;
  };
  const hashesB = byHash(rb.rows);
  for (const [sha256, rowsA] of [...byHash(ra.rows)].sort(([x], [y]) => order(x, y))) {
    const rowsB = hashesB.get(sha256) ?? [];
    for (const a of rowsA) {
      const b = rowsB.find(row => row.source === a.source);
      if (b) { pairs.push({ a, b, joinedBy: 'bytes' }); paired.add(a).add(b); }
    }
    const leftA = rowsA.filter(row => !paired.has(row)), leftB = rowsB.filter(row => !paired.has(row));
    if (leftA.length === 1 && leftB.length === 1) { pairs.push({ a: leftA[0]!, b: leftB[0]!, joinedBy: 'bytes' }); paired.add(leftA[0]!).add(leftB[0]!); }
    else if (leftA.length && leftB.length) {
      ambiguous.push({ sha256, a: leftA.map(row => row.source).sort(order), b: leftB.map(row => row.source).sort(order) });
      for (const row of [...leftA, ...leftB]) paired.add(row);
    }
  }
  for (const a of ra.rows.filter(row => row.sourceSha256 === null)) {
    const b = rb.rows.find(row => row.sourceSha256 === null && row.source === a.source);
    if (b) { pairs.push({ a, b, joinedBy: 'source' }); paired.add(a).add(b); }
  }
  const view = (row: CompareRow) => ({ source: row.source, status: row.status, route: row.route });
  const photos: ReleaseComparePhoto[] = pairs.map(({ a, b, joinedBy }) => {
    const onlyA = a.reasons.filter(reason => !b.reasons.includes(reason)), onlyB = b.reasons.filter(reason => !a.reasons.includes(reason));
    return { change: classify(ra, a, rb, b), joinedBy, sha256: b.sourceSha256, ...(a.source !== b.source ? { renamed: true as const } : {}),
      a: view(a), b: view(b),
      ...(a.status === 'held' && b.status === 'held' && (onlyA.length || onlyB.length) ? { reasonDetail: { onlyA, onlyB } } : {}) };
  }).sort((x, y) => RELEASE_CHANGES.indexOf(x.change) - RELEASE_CHANGES.indexOf(y.change) || order(x.b.source, y.b.source));
  const onlyInA = ra.rows.filter(row => !paired.has(row)).map(row => row.source).sort(order);
  const onlyInB = rb.rows.filter(row => !paired.has(row)).map(row => row.source).sort(order);
  const counts = { ...Object.fromEntries(RELEASE_CHANGES.map(change => [change, photos.filter(photo => photo.change === change).length])) as Record<ReleaseChange, number>,
    renamed: photos.filter(photo => photo.renamed).length, onlyInA: onlyInA.length, onlyInB: onlyInB.length,
    ambiguous: ambiguous.reduce((sum, entry) => sum + entry.a.length + entry.b.length, 0) };
  return { schema: CATALOGUE_RELEASE_COMPARE_SCHEMA, a: side(ra), b: side(rb), counts, photos, onlyInA, onlyInB, ambiguous };
}

export type CatalogueReleaseComparison = ReturnType<typeof compareCatalogueReleases>;

/** The terminal lines: an INCOMPLETE warning first when either side is an unfinished run, totals, the join, then each non-zero change. */
export function catalogueReleaseCompareText(result: CatalogueReleaseComparison): string[] {
  const lines: string[] = [];
  const unfinished = (['A', 'B'] as const).filter(name => !result[name === 'A' ? 'a' : 'b'].complete);
  if (unfinished.length) lines.push(`INCOMPLETE: ${unfinished.join(' and ')} ${unfinished.length > 1 ? 'are unfinished runs' : 'is an unfinished run'}; `
    + 'photos it had not reached count as held (run-incomplete), so newly-held and newly-released mean little.');
  for (const name of ['A', 'B'] as const) {
    const totals = result[name === 'A' ? 'a' : 'b'];
    lines.push(`${name}: ${totals.count} photos, ${totals.released} released, ${totals.held} held${totals.accepted ? ` (${totals.accepted} accepted by a named reviewer)` : ''}${totals.complete ? '' : ' (incomplete)'}.`);
  }
  const bytes = result.photos.filter(photo => photo.joinedBy === 'bytes').length;
  lines.push(`Joined by bytes: ${bytes} (${result.counts.renamed} renamed); by name: ${result.photos.length - bytes}; `
    + `only in A: ${result.counts.onlyInA}; only in B: ${result.counts.onlyInB}; ambiguous: ${result.counts.ambiguous}.`);
  for (const change of RELEASE_CHANGES) if (result.counts[change]) lines.push(`  ${change}: ${result.counts[change]}`);
  return lines;
}
