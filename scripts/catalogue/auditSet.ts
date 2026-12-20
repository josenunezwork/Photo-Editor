import { constants } from 'node:fs';
import { lstat, open, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import {
  measureCatalogueSetRow,
  summarizeCatalogueSetMetrics,
  type CatalogueSetMetric,
  type CatalogueSetMetrics,
  type CatalogueSetRowMetrics,
} from '@/lib/automation/generalImage/catalogueSetSummary';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { parseImageMetadataDimensionsFromPrefix } from '@/lib/image/fastHeaderProbe';
import { decodeSourceSrgb, heicHeaderSize, startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { batchInput, batchRead, refuseHeldOutPath } from './batchJournal';
import { deriveSetTarget, SET_TARGET_LONG_EDGES, SET_TARGET_MAX_SAMPLES, SET_TARGET_MIN_SAMPLES, type CatalogueSetTarget } from './deriveSetTarget';
import { NO_ORIGINALS, scanCatalogueFolder, type ReleaseSkipped } from './catalogueFolderInput';
import { atomic, directory, message, outputPath } from './storage';

/** Rows measured by default; each is one full decode, so a 300-photo folder costs 48 decodes, not 300. */
export const AUDIT_SET_DEFAULT_LIMIT = 48;
/** Rasters handed to the measurer: its thresholds are tuned for about 512 px. */
const MEASURE_LONG_EDGE = 512;
const HEADER_PREFIX_BYTES = 256 * 1024;
const MAX_SOURCE_BYTES = 128 * 1024 ** 2;

export interface AuditSetOptions {
  readonly input: string;
  /** Receipt folder; nothing is written when absent. */
  readonly out?: string;
  readonly limit?: number;
  /** Also read subfolders; rows are then named by their path relative to `input`. */
  readonly recursive?: boolean;
  /** Write a derived `.look.json` from the audited target to this new file path. */
  readonly writeLook?: string;
}

export interface AuditDriftRow {
  readonly source: string;
  readonly reasons: readonly string[];
  /** Counterfactuals: what a local, $0 change would do for this row. */
  readonly unlocks: readonly string[];
}

export interface CatalogueSetAudit {
  readonly schema: 'catalogue-set-audit-v1';
  readonly localOnly: true;
  readonly providerRequests: 0;
  readonly providerSpend: 0;
  readonly count: number;
  readonly measured: number;
  readonly sampleIds: readonly string[];
  /** Null when fewer than 3 photos could be measured. */
  readonly target: CatalogueSetTarget | null;
  readonly setSummary: CatalogueSetMetrics;
  readonly drift: readonly AuditDriftRow[];
  readonly unreadable: readonly { readonly source: string; readonly reason: string }[];
  readonly notes: readonly string[];
  readonly look?: { readonly file: string; readonly methodDigest: string };
}

const METRIC_TEXT: Record<CatalogueSetMetric, { reason: string; unlock: string }> = {
  'backdrop-de00': { reason: 'backdrop differs from the set backdrop', unlock: 'Recolour the backdrop to the set backdrop (local backdrop match).' },
  'margin-left': { reason: 'left margin differs from the set', unlock: 'Re-frame the subject at the set margin (frame-subject).' },
  'margin-top': { reason: 'top margin differs from the set', unlock: 'Re-frame the subject at the set margin (frame-subject).' },
  'margin-right': { reason: 'right margin differs from the set', unlock: 'Re-frame the subject at the set margin (frame-subject).' },
  'margin-bottom': { reason: 'bottom margin differs from the set', unlock: 'Re-frame the subject at the set margin (frame-subject).' },
  'groundline-y': { reason: 'ground line sits off the set line', unlock: 'Re-frame with the set baseline fraction (frame-subject).' },
  'shadow-style': { reason: 'shadow style differs from the set', unlock: 'Match the shadow to the set style (shadow: keep or remove).' },
  'shadow-opacity': { reason: 'shadow strength differs from the set', unlock: 'Match the shadow to the set style (shadow: keep or remove).' },
  'shadow-direction': { reason: 'shadow direction differs from the set', unlock: 'Match the shadow to the set style (shadow: keep or remove).' },
  'shadow-softness': { reason: 'shadow edge softness differs from the set', unlock: 'Match the shadow to the set style (shadow: keep or remove).' },
};

/** Evenly spaced picks, first and last included, in input order. */
export function evenlySpaced<T>(items: readonly T[], count: number): T[] {
  if (items.length <= count) return [...items];
  if (count <= 1) return items.slice(0, count);
  const picked = new Set<number>();
  for (let i = 0; i < count; i++) picked.add(Math.round(i * (items.length - 1) / (count - 1)));
  return [...picked].map(i => items[i]!);
}

/** Box-average down to `MEASURE_LONG_EDGE` on the long side; smaller rasters pass through. */
export function downscaleForSetMeasure(width: number, height: number, rgba: Uint8Array): Raster {
  const factor = Math.floor(Math.max(width, height) / MEASURE_LONG_EDGE);
  if (factor < 2) return { width, height, data: rgba };
  const w = Math.max(1, Math.floor(width / factor));
  const h = Math.max(1, Math.floor(height / factor));
  const data = new Uint8Array(w * h * 4);
  const area = factor * factor;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sum = [0, 0, 0, 0];
      for (let dy = 0; dy < factor; dy++) {
        let p = ((y * factor + dy) * width + x * factor) * 4;
        for (let dx = 0; dx < factor; dx++, p += 4) for (let c = 0; c < 4; c++) sum[c]! += rgba[p + c]!;
      }
      const q = (y * w + x) * 4;
      for (let c = 0; c < 4; c++) data[q + c] = Math.round(sum[c]! / area);
    }
  }
  return { width: w, height: h, data };
}

async function readPrefix(path: string): Promise<{ bytes: Uint8Array; size: number }> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error('Source images must be regular files.');
    const buffer = Buffer.alloc(Math.min(info.size, HEADER_PREFIX_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return { bytes: buffer.subarray(0, bytesRead), size: info.size };
  } finally { await handle.close(); }
}

/** Long edge of the original at `path` from its header, or null when the header does not say. */
export async function fileHeaderLongEdge(path: string): Promise<number | null> {
  const { bytes, size } = await readPrefix(path);
  return headerLongEdge(bytes, size);
}

/** Long edge of an original from its header prefix, or null when the header does not say. */
export function headerLongEdge(bytes: Uint8Array, totalBytes = bytes.byteLength): number | null {
  const size = parseImageMetadataDimensionsFromPrefix(bytes, totalBytes) ?? heicHeaderSize(bytes);
  return size ? Math.max(size.width, size.height) : null;
}

export type { ReleaseSkipped } from './catalogueFolderInput';

/**
 * Folder entries a flat folder run (release, audit-set) does not process. Photos it cannot read and subfolders (which may
 * hold photos) count as not released, so the exit code cannot say "all released" while they sit in the folder; dotfiles
 * are ignored. With `recursive`, subfolders are read and only their unreadable entries are listed, by relative path.
 */
export async function skippedEntries(input: string, options: { readonly recursive?: boolean } = {}): Promise<ReleaseSkipped[]> {
  return [...(await scanCatalogueFolder(input, options)).skipped];
}

/** Image paths the batch CLI reads (relative to the input folder), sorted. Fixture banks and held-out paths are refused. */
async function folderImages(requested: string, recursive: boolean): Promise<{ input: string; names: string[]; skipped: readonly ReleaseSkipped[] }> {
  if (/(^|\/)fixtures(\/|$)/u.test(requested)) throw new Error('Stage explicitly named fixture files outside the fixture bank first.');
  const input = await batchInput(requested);
  if (/(^|\/)fixtures(\/|$)/u.test(input)) throw new Error('Stage explicitly named fixture files outside the fixture bank first.');
  const { images, skipped } = await scanCatalogueFolder(input, { recursive });
  if (!images.length) throw new Error(NO_ORIGINALS);
  return { input, names: [...images], skipped };
}

/**
 * The one rule for unreadable headers, shared by the audit and the release default: unreadable headers are ignored and
 * the readable ones decide. An empty result means no header was readable (the audit then derives from decoded
 * samples; the release default keeps 2000 px).
 */
export function readableFolderEdges(longEdges: readonly (number | null)[]): number[] {
  return longEdges.filter((edge): edge is number => edge !== null);
}

/**
 * The one canvas derivation for a folder whose photos are not decoded: `deriveSetTarget`'s cohort rule (25th
 * percentile of the qualifying long edges, snapped down to a standard size) over header-only long edges. The canvas
 * size depends on the readable edges alone, so neutral sample rows give the same edge a decoded sample would.
 * Unreadable headers are ignored (`readableFolderEdges`); an empty list, or none readable, keeps the 2000 px default.
 */
export function folderCanvasEdge(longEdges: readonly (number | null)[]): number {
  const readable = readableFolderEdges(longEdges);
  if (!readable.length) return 2000;
  const white: Raster = { width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).fill(255) };
  const samples = [0, 1, 2].map(i => measureCatalogueSetRow({ photoId: `neutral-${i}`, raster: white }));
  return deriveSetTarget(samples, { folderLongEdges: readable }).target.height;
}

/**
 * The $0 advice for a source too small for the set canvas. A canvas is only offered when the source can fill it within
 * the enlargement limit; below the smallest canvas the honest advice is a cleaner original.
 */
export function tooSmallUnlock(edge: number, maxEnlargement: number): string {
  const reach = edge * maxEnlargement;
  const fit = [...SET_TARGET_LONG_EDGES].reverse().find(size => size <= reach);
  if (fit === undefined) {
    const smallest = SET_TARGET_LONG_EDGES[0];
    return `Needs a cleaner original (at least ${Math.ceil(smallest / maxEnlargement)} px on the long edge for the smallest frame, ${smallest} px), or keep the native size (whenTooSmall: keep-size).`;
  }
  return `Keep the native size (whenTooSmall: keep-size) or fit a ${fit} px canvas.`;
}

/** Measures a folder, derives its target from samples, and lists the rows that drift from the set, with reasons. */
export async function auditCatalogueSet(options: AuditSetOptions): Promise<CatalogueSetAudit> {
  const limit = options.limit ?? AUDIT_SET_DEFAULT_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < SET_TARGET_MIN_SAMPLES || limit > 500) {
    throw new Error(`--limit must be an integer from ${SET_TARGET_MIN_SAMPLES} to 500.`);
  }
  const { input, names, skipped } = await folderImages(refuseHeldOutPath(resolve(options.input)), options.recursive === true);
  const outDir = options.out ? refuseHeldOutPath(await outputPath(refuseHeldOutPath(resolve(options.out)))) : null;
  if (outDir && (outDir === input || outDir.startsWith(input + '/'))) throw new Error('Input and output must be separate.');
  let lookFile = null as string | null;
  if (options.writeLook !== undefined) {
    if (!options.writeLook.endsWith('.look.json')) throw new Error('--write-look must end in .look.json.');
    refuseHeldOutPath(options.writeLook);
    lookFile = refuseHeldOutPath(await outputPath(refuseHeldOutPath(resolve(options.writeLook))));
    if (lookFile === input || lookFile.startsWith(input + '/')) throw new Error('Input and output must be separate.');
    const existingLook = await lstat(lookFile).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (existingLook) throw new Error('--write-look requires a new .look.json path; existing files are not overwritten.');
    const parent = dirname(lookFile);
    if (parent !== outDir) {
      const parentInfo = await lstat(parent).catch(() => null);
      if (!parentInfo || !parentInfo.isDirectory() || parentInfo.isSymbolicLink()) {
        throw new Error('--write-look parent directory must already exist.');
      }
    }
  }

  const headerEdges = new Map<string, number | null>();
  for (const name of names) {
    headerEdges.set(name, await fileHeaderLongEdge(join(input, name)));
  }

  const rows: CatalogueSetRowMetrics[] = [];
  const unreadable: { source: string; reason: string }[] = [];
  // WebP and colour-managed sources the CPU decoder declines (HEIC decodes in process) go through one Chromium decoder, started only when needed.
  let browser = null as Promise<BrowserColorDecoder> | null;
  try {
    for (const name of evenlySpaced(names, limit)) {
      try {
        const decoded = await decodeSourceSrgb(await batchRead(join(input, name), MAX_SOURCE_BYTES), () => browser ??= startBrowserColorDecoder());
        if (!decoded.ok) { unreadable.push({ source: name, reason: decoded.reason }); continue; }
        const { width, height, rgba } = decoded.source;
        const row = measureCatalogueSetRow({ photoId: name, raster: downscaleForSetMeasure(width, height, rgba) });
        rows.push({ ...row, width, height });
      } catch (error) { unreadable.push({ source: name, reason: message(error) }); }
    }
  } finally { if (browser) await (await browser.catch(() => null))?.close(); }

  const notes: string[] = [];
  const sampleRows = evenlySpaced(rows, SET_TARGET_MAX_SAMPLES);
  const known = readableFolderEdges([...headerEdges.values()]);
  let target = null as CatalogueSetTarget | null;
  if (sampleRows.length >= SET_TARGET_MIN_SAMPLES) {
    target = deriveSetTarget(sampleRows, known.length ? { folderLongEdges: known } : {});
  } else notes.push(`Only ${sampleRows.length} photo(s) could be measured; ${SET_TARGET_MIN_SAMPLES} are needed to derive a target.`);
  if (names.length > rows.length + unreadable.length) {
    notes.push(`Measured ${rows.length} of ${names.length} photos (--limit ${limit}); size drift covers every photo.`);
  }

  // A photo whose header cannot be read is left out of the size rule; say so even when it was not a decoded sample.
  for (const [name, edge] of headerEdges) {
    if (edge === null && !unreadable.some(item => item.source === name)) unreadable.push({ source: name, reason: 'header-unreadable: empty, damaged or not a PNG, JPEG, WebP or HEIC' });
  }
  for (const item of skipped) if (item.photo) unreadable.push({ source: item.source, reason: item.reason });

  const setSummary = summarizeCatalogueSetMetrics(rows);
  const drift: AuditDriftRow[] = [];
  const driftReasons = new Map<string, { reasons: string[]; unlocks: string[] }>();
  const entry = (source: string) => {
    let value = driftReasons.get(source);
    if (!value) driftReasons.set(source, value = { reasons: [], unlocks: [] });
    return value;
  };
  for (const row of setSummary.rows) {
    for (const flag of row.flags) {
      const text = METRIC_TEXT[flag.metric];
      const e = entry(row.photoId);
      e.reasons.push(`${text.reason} (${flag.metric}: ${flag.value} vs ${flag.median}, limit ${flag.limit})`);
      if (!e.unlocks.includes(text.unlock)) e.unlocks.push(text.unlock);
    }
  }
  if (target) {
    const canvas = Math.max(target.target.width, target.target.height);
    for (const name of names) {
      const edge = headerEdges.get(name);
      if (edge === null || edge === undefined || edge * target.target.maxEnlargement >= canvas) continue;
      const e = entry(name);
      e.reasons.push(`source long edge ${edge} px needs more than ${target.target.maxEnlargement}x to fill ${canvas} px`);
      e.unlocks.push(tooSmallUnlock(edge, target.target.maxEnlargement));
    }
  }
  for (const name of names) {
    const e = driftReasons.get(name);
    if (e) drift.push({ source: name, reasons: e.reasons, unlocks: e.unlocks });
  }

  let look: CatalogueSetAudit['look'];
  if (lookFile) {
    if (!target) throw new Error('--write-look requires at least 3 measurable photos to derive a target.');
    const { handBuiltMethodVersion } = await import('@/ui/projects/project-methods-lazy/projectMethodHandBuilt');
    const lookName = basename(lookFile, '.look.json').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Consistent set';
    const { definition, contentDigest } = await handBuiltMethodVersion({
      name: lookName,
      request: '',
      size: { width: target.target.width, height: target.target.height },
      margin: target.target.margin,
      background: target.target.background,
      shadow: target.target.shadow,
      maxEnlargement: target.target.maxEnlargement,
      whenTooSmall: target.target.whenTooSmall,
    });
    if (outDir) await directory(outDir);
    await writeFile(lookFile, JSON.stringify(definition, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    look = { file: options.writeLook!, methodDigest: contentDigest };
  }

  const audit: CatalogueSetAudit = {
    schema: 'catalogue-set-audit-v1', localOnly: true, providerRequests: 0, providerSpend: 0,
    count: names.length, measured: rows.length, sampleIds: sampleRows.map(row => row.photoId),
    target, setSummary, drift, unreadable, notes,
    ...(look ? { look } : {}),
  };
  if (outDir) {
    await directory(outDir);
    await atomic(outDir, 'set-audit.json', audit);
  }
  return audit;
}

/** A short plain table of the audit, for a person; the JSON is the receipt. */
export function formatAuditTable(audit: CatalogueSetAudit): string {
  const lines: string[] = [];
  const t = audit.target?.target;
  lines.push(`Set audit: ${audit.count} photos, ${audit.measured} measured, ${audit.drift.length} drifting.`);
  if (t) lines.push(`Target: ${t.width}x${t.height}, margin ${t.margin}, background ${t.background}, shadow ${t.shadow}, small sources ${t.whenTooSmall}.`);
  lines.push(`Set: backdrop ${audit.setSummary.backdrop.hex}, shadow ${audit.setSummary.shadow.style}.`);
  if (audit.drift.length) {
    lines.push('', 'Photo | Why | $0 unlock');
    for (const row of audit.drift) lines.push(`${row.source} | ${row.reasons.map(r => r.replace(/ \(.*\)$/u, '')).join('; ')} | ${row.unlocks.join(' ')}`);
  }
  for (const item of audit.unreadable) lines.push(`Unreadable: ${item.source} (${item.reason})`);
  for (const note of audit.notes) lines.push(note);
  if (audit.look) lines.push(`Look written: ${audit.look.file} (${audit.look.methodDigest.slice(0, 12)})`);
  return lines.join('\n');
}

export const AUDIT_SET_USAGE = 'npm run catalogue:prepare -- audit-set --in DIR [--out DIR] [--limit N] [--recursive] [--write-look FILE.look.json]\n'
  + '(also: npm --silent run method -- audit-set --in DIR [--out DIR] [--limit N] [--recursive] [--write-look FILE.look.json])\n'
  + 'Local, read-only unless --out or --write-look is given: derives the Look target for a folder of PNG, JPEG, WebP or HEIC originals and lists the\n'
  + 'photos that drift from the set. --recursive also reads subfolders as one set, naming photos by relative path.\n'
  + '--write-look writes a runnable .look.json derived from the set target to a new file.\n'
  + 'The table goes to stderr, the JSON to stdout. -h, --help prints this and exits 0.';

/** Runs `audit-set` for either entry point (`catalogue:prepare` and `method`); `--help` prints the usage and exits 0. */
export async function runAuditSetCommand(
  args: readonly string[],
  io: { readonly out: (line: string) => void; readonly err: (line: string) => void } = { out: console.log, err: console.error },
): Promise<void> {
  if (args.some(arg => arg === '--help' || arg === '-h')) { io.out(AUDIT_SET_USAGE); return; }
  const audit = await auditCatalogueSet(parseAuditSetArgs(args));
  io.err(formatAuditTable(audit));
  io.out(JSON.stringify(audit, null, 2));
}

export function parseAuditSetArgs(args: readonly string[]): AuditSetOptions {
  const values = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const key = args[i]!;
    if (key === '--') continue;
    if (key === '--recursive') {
      if (values.has(key)) throw new Error(`${key} given twice.`);
      values.set(key, 'true');
      continue;
    }
    if (key !== '--in' && key !== '--out' && key !== '--limit' && key !== '--write-look') {
      throw new Error(`Unknown option ${key}. Usage: ${AUDIT_SET_USAGE}`);
    }
    const value = args[++i];
    if (value === undefined || value.startsWith('--')) throw new Error(`${key} needs a value.`);
    if (values.has(key)) throw new Error(`${key} given twice.`);
    values.set(key, value);
  }
  const input = values.get('--in');
  if (!input) throw new Error(`--in is required. Usage: ${AUDIT_SET_USAGE}`);
  const limit = values.get('--limit');
  return {
    input,
    ...(values.has('--out') ? { out: values.get('--out')! } : {}),
    ...(values.has('--recursive') ? { recursive: true } : {}),
    ...(limit !== undefined ? { limit: /^\d+$/u.test(limit) ? Number(limit) : Number.NaN } : {}),
    ...(values.has('--write-look') ? { writeLook: values.get('--write-look')! } : {}),
  };
}
