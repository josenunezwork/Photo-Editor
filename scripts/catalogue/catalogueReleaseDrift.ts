import { lstat, realpath } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import {
  measureCatalogueSetRow,
  summarizeCatalogueSetMetrics,
  type CatalogueSetMetricFlag,
  type CatalogueSetMetrics,
  type CatalogueSetRowMetrics,
} from '@/lib/automation/generalImage/catalogueSetSummary';
import { deltaE2000Lab, srgb8ToLab } from '@/lib/marketplace/color';
import { startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { decodeSourceSrgbOrRaw } from './rawSource';
import { downscaleForSetMeasure } from './auditSet';
import { batchInput, batchRead, missing, refuseHeldOutPath } from './batchJournal';
import { hash } from './identity';
import { RELEASE_TREE_REPORT } from './release';
import { parseSpec } from './spec';
import { atomic, directory, inside, message, outputPath } from './storage';

/**
 * The physical floors `summarizeCatalogueSetMetrics` uses before it flags a row, restated so a route split is judged by
 * the same bar (src/lib/automation/generalImage/catalogueSetSummary.ts): backdrop ΔE00 2 (:997), margins 0.03
 * (:1000-1003), ground line 0.03 (:1005). `catalogueReleaseDrift.test.ts` fails if these and that file's flags disagree.
 */
export const RELEASE_DRIFT_FLOORS = { margin: 0.03, groundline: 0.03, backdropDe00: 2 } as const;

export type ReleaseDriftRoute = 'prepare' | 'method' | 'outline';
const ROUTES: readonly ReleaseDriftRoute[] = ['prepare', 'method', 'outline'];
/** A route needs this many measured rows before its medians are compared. */
const ROUTE_MIN_ROWS = 3;
const IMAGE_OUTPUT = /\.(png|jpe?g|webp)$/iu;
const MAX_OUTPUT_BYTES = 128 * 1024 ** 2;
const MARGINS = ['left', 'top', 'right', 'bottom'] as const;

export interface ReleaseDriftOptions {
  readonly release: string;
  /** Receipt folder for `release-drift.json`; nothing is written when absent. */
  readonly out?: string;
  /** When true, the CLI exits 2 if the audit finds any drift, unreadable output, or changed sidecar. */
  readonly failOnDrift?: boolean;
}

type SplitMetric = 'margin-left' | 'margin-top' | 'margin-right' | 'margin-bottom' | 'groundline-y' | 'backdrop-de00';

export interface ReleaseDriftRow {
  /** Output path relative to the release folder (tree rows start with their folder). */
  readonly path: string;
  readonly source: string;
  readonly route: ReleaseDriftRoute;
  readonly margins: CatalogueSetRowMetrics['margins'];
  readonly groundlineY: number | null;
  readonly backdropLab: readonly [number, number, number];
  readonly backdropDe00: number;
  readonly flags: readonly CatalogueSetMetricFlag[];
}

interface RouteMedians {
  readonly route: ReleaseDriftRoute;
  readonly measured: number;
  readonly margins: Record<(typeof MARGINS)[number], number | null>;
  readonly groundlineY: number | null;
  readonly backdropLab: readonly [number, number, number];
}

export interface ReleaseDriftSplit {
  readonly metric: SplitMetric;
  readonly routes: readonly [ReleaseDriftRoute, ReleaseDriftRoute];
  /** Route medians (for `backdrop-de00`, the ΔE00 between the two route-median backdrops is `difference`). */
  readonly medians: readonly [number, number] | null;
  readonly difference: number;
  readonly floor: number;
}

export interface CatalogueReleaseDrift {
  readonly schema: 'catalogue-release-drift-v1';
  readonly localOnly: true;
  readonly providerRequests: 0;
  readonly providerSpend: 0;
  readonly release: string;
  readonly folders: readonly string[];
  /** Image outputs listed by released rows. */
  readonly images: number;
  readonly measured: number;
  readonly seconds: number;
  readonly byRoute: Readonly<Record<ReleaseDriftRoute, number>>;
  readonly rows: readonly ReleaseDriftRow[];
  readonly setSummary: CatalogueSetMetrics;
  /** Null when fewer than two routes have 3 measured rows. */
  readonly routeSplit: { readonly routes: readonly RouteMedians[]; readonly splits: readonly ReleaseDriftSplit[] } | null;
  readonly look: {
    readonly background: string;
    readonly margin: number;
    readonly backdrop: { readonly set: string; readonly de00: number; readonly floor: number; readonly drift: boolean } | null;
    /** Printed beside the Look margin, never flagged: see `LOOK_MARGIN_NOTE`. */
    readonly setMedianMargins: Record<(typeof MARGINS)[number], number | null>;
    readonly setMedianLimitingMargin: number | null;
  } | null;
  readonly unreadable: readonly { readonly path: string; readonly route: ReleaseDriftRoute; readonly reason: string }[];
  /** Non-image outputs (the Method `.gimpshop` document) whose bytes no longer match the report; hashed, never decoded. */
  readonly sidecarsChanged: readonly { readonly path: string; readonly route: ReleaseDriftRoute }[];
  readonly notes: readonly string[];
}

/**
 * frame-subject fills `1 - 2 * margin` on the limiting axis only (methodLocalFraming.ts
 * `measureLocalMethodPlacement`, `fillError`), so the Look's margin is the smaller of the two per-axis mean gutters,
 * and only on the plain centre route: keep-size, clipped edges, a baseline or a reserved mark change it, and Prepare's
 * own framing is not that code. Printed, not flagged.
 */
export const LOOK_MARGIN_NOTE = 'Look margin is the limiting-axis gutter of frame-subject (see measureLocalMethodPlacement in methodLocalFraming.ts); shown for reference, not flagged.';

interface ReleaseReportRow {
  source: string;
  status: string;
  route: 'prepare' | 'method' | null;
  outputs: { path: string; sha256: string }[];
  paidOutline?: true;
}

const round4 = (value: number) => Math.round(value * 10_000) / 10_000;
function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return round4(sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2);
}
const lab = (value: readonly [number, number, number]) => ({ l: value[0], a: value[1], b: value[2] });

async function readJson(path: string): Promise<unknown> {
  return JSON.parse((await batchRead(path, 64 * 1024 ** 2)).toString('utf8'));
}

/** Resolves a path the release recorded, refusing one that leaves the release folder (lexically or through a link). */
async function contained(root: string, base: string, path: string): Promise<string> {
  refuseHeldOutPath(path);
  const absolute = resolve(base, path);
  if (!inside(root, absolute)) throw new Error('Release path escapes the release folder: ' + path);
  const real = await realpath(absolute).catch(error => { if (missing(error)) return absolute; throw error; });
  if (!inside(root, real)) throw new Error('Release path escapes the release folder: ' + path);
  return refuseHeldOutPath(real);
}

/** The folders of a release: the tree's when `release-tree.json` is present, else the release folder itself (`''`). */
async function releaseFolders(root: string): Promise<{ folder: string; report: string }[]> {
  const tree = await lstat(join(root, RELEASE_TREE_REPORT)).catch(error => { if (!missing(error)) throw error; });
  if (!tree) return [{ folder: '', report: 'report.json' }];
  const value = await readJson(join(root, RELEASE_TREE_REPORT)) as { schema?: unknown; folders?: { folder: string; report: string }[] };
  if (value.schema !== 'catalogue-release-tree-v1' || !Array.isArray(value.folders)) throw new Error('Not a catalogue release tree report.');
  return value.folders.map(entry => ({ folder: entry.folder === '.' ? '' : entry.folder, report: entry.report }));
}

function routeMedians(route: ReleaseDriftRoute, rows: readonly (CatalogueSetRowMetrics & { route: ReleaseDriftRoute })[]): RouteMedians {
  const own = rows.filter(row => row.route === route);
  const side = (key: (typeof MARGINS)[number]) => median(own.flatMap(row => row.margins ? [row.margins[key]] : []));
  return {
    route, measured: own.length,
    margins: { left: side('left'), top: side('top'), right: side('right'), bottom: side('bottom') },
    groundlineY: median(own.flatMap(row => row.groundlineY === null ? [] : [row.groundlineY])),
    backdropLab: [0, 1, 2].map(c => median(own.map(row => row.backdropLab[c]!))!) as unknown as [number, number, number],
  };
}

/** Pairs of routes whose medians differ by more than the per-row physical floors. */
export function routeSplits(routes: readonly RouteMedians[]): ReleaseDriftSplit[] {
  const splits: ReleaseDriftSplit[] = [];
  for (let i = 0; i < routes.length; i++) for (let j = i + 1; j < routes.length; j++) {
    const a = routes[i]!, b = routes[j]!;
    const pair = [a.route, b.route] as const;
    const compare = (metric: SplitMetric, x: number | null, y: number | null, floor: number) => {
      if (x === null || y === null) return;
      const difference = round4(Math.abs(x - y));
      if (difference > floor) splits.push({ metric, routes: pair, medians: [x, y], difference, floor });
    };
    for (const key of MARGINS) compare(`margin-${key}`, a.margins[key], b.margins[key], RELEASE_DRIFT_FLOORS.margin);
    compare('groundline-y', a.groundlineY, b.groundlineY, RELEASE_DRIFT_FLOORS.groundline);
    const de = round4(deltaE2000Lab(lab(a.backdropLab), lab(b.backdropLab)));
    if (de > RELEASE_DRIFT_FLOORS.backdropDe00) splits.push({ metric: 'backdrop-de00', routes: pair, medians: null, difference: de, floor: RELEASE_DRIFT_FLOORS.backdropDe00 });
  }
  return splits;
}

/**
 * Measures every image a catalogue release delivered (Prepare, Method and paid-outline Method outputs) as one set:
 * the per-row set test, a route-split check between the routes' medians, and the set backdrop against the Look.
 * Read-only unless `out` is given.
 */
export async function auditReleaseDrift(options: ReleaseDriftOptions): Promise<CatalogueReleaseDrift> {
  const started = performance.now();
  const root = await batchInput(refuseHeldOutPath(resolve(options.release)));
  const notes: string[] = [];
  const folders = await releaseFolders(root);
  const inputs: string[] = [];
  const looks: { background: string; margin: number }[] = [];
  const outputs: { path: string; absolute: string; sha256: string; source: string; route: ReleaseDriftRoute }[] = [];

  for (const { folder, report } of folders) {
    const base = await contained(root, root, folder || '.');
    const reportPath = await contained(root, root, report);
    const value = await readJson(reportPath) as { schema?: unknown; rows?: ReleaseReportRow[] };
    if (value.schema !== 'catalogue-release-v1' || !Array.isArray(value.rows)) throw new Error('Not a catalogue release report: ' + (folder ? folder + '/' : '') + 'report.json');
    const spec = parseSpec(await readJson(join(dirname(reportPath), 'spec.json')));
    looks.push({ background: spec.background, margin: spec.framing.margin });
    const run = await readJson(join(dirname(reportPath), 'release-run.json')).catch(() => null) as { input?: unknown } | null;
    if (typeof run?.input === 'string') inputs.push(run.input);
    for (const row of value.rows) {
      if (row.status !== 'released' || !row.route) continue;
      const route: ReleaseDriftRoute = row.paidOutline ? 'outline' : row.route;
      for (const output of row.outputs) {
        outputs.push({ path: folder ? folder + '/' + output.path : output.path, absolute: await contained(root, base, output.path),
          sha256: output.sha256, source: folder ? folder + '/' + row.source : row.source, route });
      }
    }
  }
  const look = looks[0] ?? null;
  if (looks.some(item => item.background !== look?.background || item.margin !== look?.margin)) {
    notes.push('Folders of this release use different Looks; the first folder\'s Look is the comparison.');
  }

  let out = null as string | null;
  if (options.out) {
    out = refuseHeldOutPath(await outputPath(refuseHeldOutPath(resolve(options.out))));
    for (const other of [root, ...inputs]) {
      if (inside(other, out) || inside(out, other)) throw new Error('--out must be separate from the release and its input.');
    }
  }

  const measured: (CatalogueSetRowMetrics & { route: ReleaseDriftRoute; path: string; source: string })[] = [];
  const unreadable: { path: string; route: ReleaseDriftRoute; reason: string }[] = [];
  const sidecarsChanged: { path: string; route: ReleaseDriftRoute }[] = [];
  let images = 0;
  // WebP and colour-managed outputs the CPU decoder declines go through one Chromium decoder, started only when needed.
  let browser = null as Promise<BrowserColorDecoder> | null;
  try {
    for (const output of outputs) {
      const image = IMAGE_OUTPUT.test(output.path);
      if (image) images++;
      let bytes: Buffer;
      try { bytes = await batchRead(output.absolute, MAX_OUTPUT_BYTES); }
      catch (error) {
        if (image) unreadable.push({ path: output.path, route: output.route, reason: message(error) });
        else sidecarsChanged.push({ path: output.path, route: output.route });
        continue;
      }
      if (hash(bytes) !== output.sha256) {
        if (image) unreadable.push({ path: output.path, route: output.route, reason: 'output-changed' });
        else sidecarsChanged.push({ path: output.path, route: output.route });
        continue;
      }
      if (!image) continue;
      try {
        const decoded = await decodeSourceSrgbOrRaw(bytes, () => browser ??= startBrowserColorDecoder());
        if (!decoded.ok) { unreadable.push({ path: output.path, route: output.route, reason: decoded.reason }); continue; }
        const { width, height, rgba } = decoded.source;
        const row = measureCatalogueSetRow({ photoId: output.path, raster: downscaleForSetMeasure(width, height, rgba) });
        measured.push({ ...row, width, height, route: output.route, path: output.path, source: output.source });
      } catch (error) { unreadable.push({ path: output.path, route: output.route, reason: message(error) }); }
    }
  } finally { if (browser) await (await browser.catch(() => null))?.close(); }

  const setSummary = summarizeCatalogueSetMetrics(measured);
  const rows: ReleaseDriftRow[] = measured.map((row, index) => ({
    path: row.path, source: row.source, route: row.route, margins: row.margins, groundlineY: row.groundlineY,
    backdropLab: row.backdropLab, backdropDe00: setSummary.rows[index]!.backdropDe00, flags: setSummary.rows[index]!.flags,
  }));
  const qualified = ROUTES.filter(route => measured.filter(row => row.route === route).length >= ROUTE_MIN_ROWS).map(route => routeMedians(route, measured));
  for (const route of ROUTES) {
    const count = measured.filter(row => row.route === route).length;
    if (count > 0 && count < ROUTE_MIN_ROWS) notes.push(`Route ${route} has ${count} measured row(s); ${ROUTE_MIN_ROWS} are needed to compare its medians.`);
  }
  const routeSplit = qualified.length >= 2 ? { routes: qualified, splits: routeSplits(qualified) } : null;

  const setSide = (key: (typeof MARGINS)[number]) => setSummary.margins[key]?.median ?? null;
  const limiting = median(measured.flatMap(row => row.margins
    ? [Math.min((row.margins.left + row.margins.right) / 2, (row.margins.top + row.margins.bottom) / 2)] : []));
  let lookResult = null as CatalogueReleaseDrift['look'];
  if (look) {
    const rgb = [1, 3, 5].map(i => parseInt(look.background.slice(i, i + 2), 16)) as [number, number, number];
    const de = measured.length ? round4(deltaE2000Lab(srgb8ToLab(rgb[0], rgb[1], rgb[2]), lab(setSummary.backdrop.labMedian))) : null;
    lookResult = {
      background: look.background, margin: look.margin,
      backdrop: de === null ? null : { set: setSummary.backdrop.hex, de00: de, floor: RELEASE_DRIFT_FLOORS.backdropDe00, drift: de > RELEASE_DRIFT_FLOORS.backdropDe00 },
      setMedianMargins: { left: setSide('left'), top: setSide('top'), right: setSide('right'), bottom: setSide('bottom') },
      setMedianLimitingMargin: limiting,
    };
    notes.push(LOOK_MARGIN_NOTE);
  }

  const result: CatalogueReleaseDrift = {
    schema: 'catalogue-release-drift-v1', localOnly: true, providerRequests: 0, providerSpend: 0,
    release: root, folders: folders.map(entry => entry.folder || '.'), images, measured: measured.length,
    seconds: round4((performance.now() - started) / 1000),
    byRoute: { prepare: measured.filter(row => row.route === 'prepare').length, method: measured.filter(row => row.route === 'method').length,
      outline: measured.filter(row => row.route === 'outline').length },
    rows, setSummary, routeSplit, look: lookResult, unreadable, sidecarsChanged, notes,
  };
  if (out) {
    await directory(out);
    await atomic(out, 'release-drift.json', result);
  }
  return result;
}

const fixed = (value: number | null) => value === null ? '-' : value.toFixed(3);

/** A short plain table for a person; the JSON on stdout is the receipt. */
export function formatReleaseDriftTable(result: CatalogueReleaseDrift): string {
  const lines = [`Release drift: ${result.measured} of ${result.images} image outputs measured `
    + `(prepare ${result.byRoute.prepare}, method ${result.byRoute.method}, outline ${result.byRoute.outline}) in ${result.seconds.toFixed(1)} s.`];
  const flagged = result.rows.filter(row => row.flags.length);
  lines.push(`Per-row set test: ${flagged.length} flagged.`);
  for (const row of flagged) lines.push(`  ${row.path} [${row.route}] ${row.flags.map(flag => flag.metric).join(', ')}`);
  if (result.routeSplit) {
    lines.push(`Route split: ${result.routeSplit.splits.length ? result.routeSplit.splits.length + ' found' : 'none'}.`);
    for (const split of result.routeSplit.splits) {
      lines.push(`  ${split.metric}: ${split.routes[0]} vs ${split.routes[1]}`
        + (split.medians ? ` ${fixed(split.medians[0])} vs ${fixed(split.medians[1])}` : '') + ` (diff ${split.difference}, floor ${split.floor})`);
    }
  }
  if (result.look) {
    const l = result.look;
    if (l.backdrop) lines.push(`Backdrop vs Look: set ${l.backdrop.set} vs ${l.background}, dE00 ${l.backdrop.de00}${l.backdrop.drift ? ' (DRIFT, floor ' + l.backdrop.floor + ')' : ''}.`);
    lines.push(`Margins: Look ${l.margin}; set median L ${fixed(l.setMedianMargins.left)} T ${fixed(l.setMedianMargins.top)} `
      + `R ${fixed(l.setMedianMargins.right)} B ${fixed(l.setMedianMargins.bottom)}, limiting axis ${fixed(l.setMedianLimitingMargin)} (not flagged).`);
  }
  for (const item of result.unreadable) lines.push(`Not measured: ${item.path} (${item.reason})`);
  for (const item of result.sidecarsChanged) lines.push(`Changed since the report: ${item.path}`);
  return lines.join('\n');
}

/**
 * True when the audit found any per-row flag, cross-route split, backdrop drift against the Look, unreadable image
 * output, or changed sidecar. Informational notes do not count as drift.
 */
export function hasReleaseDrift(result: CatalogueReleaseDrift): boolean {
  return result.rows.some(row => row.flags.length > 0)
    || (result.routeSplit?.splits.length ?? 0) > 0
    || result.look?.backdrop?.drift === true
    || result.unreadable.length > 0
    || result.sidecarsChanged.length > 0;
}

export const RELEASE_DRIFT_USAGE = 'npm run catalogue:drift -- --release DIR [--out DIR] [--fail-on-drift]\n'
  + 'Local and read-only unless --out is given: measures every image a catalogue release delivered as one set, per row and per route\n'
  + '(prepare, method, outline), and against the release Look. JSON to stdout, a short table to stderr; --out writes release-drift.json.\n'
  + 'With --fail-on-drift, exits 2 when any row flag, route split, backdrop drift, unreadable output, or changed sidecar is found.';

export function parseReleaseDriftArgs(args: readonly string[]): ReleaseDriftOptions {
  const values = new Map<string, string>();
  let failOnDrift = false;
  for (let i = 0; i < args.length; i++) {
    const key = args[i]!;
    if (key === '--') continue;
    if (key === '--fail-on-drift') {
      if (failOnDrift) throw new Error('--fail-on-drift given twice.');
      failOnDrift = true;
      continue;
    }
    if (key !== '--release' && key !== '--out') throw new Error(`Unknown option ${key}. Usage: ${RELEASE_DRIFT_USAGE}`);
    const value = args[++i];
    if (value === undefined || value.startsWith('--')) throw new Error(`${key} needs a value.`);
    if (values.has(key)) throw new Error(`${key} given twice.`);
    values.set(key, value);
  }
  const release = values.get('--release');
  if (!release) throw new Error(`--release is required. Usage: ${RELEASE_DRIFT_USAGE}`);
  return {
    release,
    ...(values.has('--out') ? { out: values.get('--out')! } : {}),
    ...(failOnDrift ? { failOnDrift: true } : {}),
  };
}

export async function runReleaseDriftCommand(
  args: readonly string[],
  io: { readonly out: (line: string) => void; readonly err: (line: string) => void } = { out: console.log, err: console.error },
): Promise<number> {
  if (args.some(arg => arg === '--help' || arg === '-h')) { io.out(RELEASE_DRIFT_USAGE); return 0; }
  const options = parseReleaseDriftArgs(args);
  const result = await auditReleaseDrift(options);
  io.err(formatReleaseDriftTable(result));
  io.out(JSON.stringify(result, null, 2));
  return options.failOnDrift && hasReleaseDrift(result) ? 2 : 0;
}
