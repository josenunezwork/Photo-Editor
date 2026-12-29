import { lstat, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, join, posix, relative, resolve, sep } from 'node:path';
import { isRecord } from '@/lib/guards';
import { DEFAULT_ARCHIVE_LIMITS } from '@/lib/platform/archiveLimits';
import { StreamingZipWriter } from '@/lib/project/projectArchiveZip';
import { hasProjectFileExtension } from '@/lib/project/projectFileKinds';
import { readSkuNames } from './skuNames';
import { batchInput, batchRead, missing, refuseHeldOutPath } from './batchJournal';
import { hash } from './identity';
import { readRegularMethodFile, writeVerifiedMethodArchive } from './methodFileIO';
import { containedReleasePath, DISPUTED, readReleaseDecisions, releaseReviewMarks, rowIn, rowOutputs, rowPictures, standingDecision, type DecidableRow } from './releaseDecisions';
import { refuseWorkingRelease, RELEASE_TREE_REPORT, releaseRoot as rootOf } from './releaseState';
import { planPackageShopList, type PackageShopList, type PackageShopListOptions } from './packageShopList';
import { acceptedFolder } from './reviewPack/accepted';
import { namedAccepts, type NamedAccept } from './reviewPack/report';
import { readReleaseShown, shownFiles } from './showProduct/record';
import { directory, inside, message, outputPath, shellQuote } from './storage';

const SHA256_HEX = /^[a-f0-9]{64}$/u;
const MAX_REPORT_BYTES = 64 * 1024 ** 2;
const MAX_OUTPUT_BYTES = 128 * 1024 ** 2;
const MAX_SKU_MAP_BYTES = 8 * 1024 ** 2;

export type CataloguePackageRoute = 'prepare' | 'method' | 'outline' | 'second-outline' | 'first-outline';

export interface CataloguePackageOptions {
  /** Finished flat or `--recursive` catalogue release directory. */
  readonly release: string;
  /** Destination directory for verified copies (mutually exclusive with `file`). */
  readonly dir?: string;
  /** Destination `.zip` archive path (mutually exclusive with `dir`). */
  readonly file?: string;
  /** Optional JSON object mapping release-relative source paths to portable SKUs. */
  readonly skuMap?: string;
  /** Include Method's editable files (`.gates`, older ones `.gimpshop`) alongside packaged images (default false). */
  readonly includeGimpshop?: boolean;
  /** Also write the product list a shop imports, with the package's pictures in it. */
  readonly shopList?: PackageShopListOptions;
}

export interface PackagedFileEntry {
  /** Release-relative original source path (POSIX `/`, e.g. `mug.jpg` or `lockers/mug.jpg`). */
  readonly source: string;
  /** Packaged relative path inside `--dir` or `--file` (POSIX `/`). */
  readonly name: string;
  /** Which release stage produced this output. */
  readonly route: CataloguePackageRoute;
  /** Release-relative output path that was verified and packaged. */
  readonly releasePath: string;
  /** Output file role: rendered image or optional editable file. */
  readonly kind: 'image' | 'gimpshop';
  /** Lowercase file extension without leading dot (for example `jpg`, `png`, `gates`). */
  readonly format: string;
  /** Verified SHA-256 digest of the packaged bytes. */
  readonly sha256: string;
  /** Byte size of the packaged file. */
  readonly bytes: number;
  /** Assigned SKU when `--sku-map` was given. */
  readonly sku?: string;
  /** When the person accepted this exact picture; without that answer it would have been left out. */
  readonly acceptedAt?: string;
  /** The named reviewer who accepted this exact picture. It is in that name's folder and the device never proved it. */
  readonly acceptedBy?: string;
}

export interface PackageLeftOut {
  readonly source: string;
  /** `picture-changed`: the person answered about an earlier picture of this photo, so the present one needs a new answer. */
  readonly why: 'held' | 'needs-review' | 'rejected' | 'picture-changed';
  /** The hold or review reasons in the release report. */
  readonly reasons: readonly string[];
}

export interface CataloguePackageResult {
  readonly schema: 'catalogue-package-v1';
  readonly localOnly: true;
  readonly providerRequests: 0;
  readonly providerSpend: 0;
  readonly mode: 'dir' | 'zip';
  readonly release: string;
  readonly destination: string;
  readonly folders: readonly string[];
  /** Total originals across the release report(s). */
  readonly count: number;
  /** Released originals across the release report(s). */
  readonly released: number;
  /** Held originals across the release report(s). */
  readonly held: number;
  /** Skipped unreadable photos recorded by the release report(s). */
  readonly skippedPhotos: number;
  /** Photos whose picture is in the package. */
  readonly packagedPhotos: number;
  /** Of those, the ones that are in only because the person accepted them. */
  readonly accepted: number;
  /** Photos in only because a named reviewer accepted them, by name; never in `byRoute`. Absent when there are none. */
  readonly acceptedBy?: Readonly<Record<string, number>>;
  /** Every photo in the report(s) that is not in the package, and why. */
  readonly leftOut: readonly PackageLeftOut[];
  /** Number of files written to the package (images, plus sidecars when `includeGimpshop` is true). */
  readonly packagedFiles: number;
  /** Packaged image counts by release route. */
  readonly byRoute: Readonly<Record<Exclude<CataloguePackageRoute, 'second-outline' | 'first-outline'>, number> & { 'second-outline'?: number; 'first-outline'?: number }>;
  /** Packaged image counts by lowercase format extension (for example `{ jpg: 4, png: 2 }`). */
  readonly byFormat: Readonly<Record<string, number>>;
  readonly includeGimpshop: boolean;
  /** Total bytes of the packaged files (`mode: 'dir'`) or of the verified archive (`mode: 'zip'`). */
  readonly bytes: number;
  /** Verified SHA-256 of the written `.zip` archive (`mode: 'zip'` only). */
  readonly sha256?: string;
  /** The list written for `shopList`. Pictures accepted by a named reviewer are not in it. */
  readonly shopList?: PackageShopList;
  /** 0 when every photo is in the package (and in the shop list, if one was asked for); 2 when any was left out or skipped. */
  readonly exitCode: 0 | 2;
  readonly files: readonly PackagedFileEntry[];
}

interface ParsedOutput {
  readonly path: string;
  readonly sha256: string;
}

interface ParsedRow extends DecidableRow {
  readonly route: 'prepare' | 'method' | null;
  readonly reasons: readonly string[];
  readonly paidOutline: boolean;
}

interface PlannedOutput {
  readonly source: string;
  readonly name: string;
  readonly route: CataloguePackageRoute;
  readonly releasePath: string;
  readonly absolute: string;
  readonly kind: 'image' | 'gimpshop';
  readonly format: string;
  readonly sha256: string;
  readonly sku?: string;
  readonly acceptedAt?: string;
  readonly acceptedBy?: string;
}

function safeRelativePath(raw: string, label: string): string {
  refuseHeldOutPath(raw);
  if (!raw || raw.includes('\0') || raw.includes('\\') || raw.startsWith('/')) {
    throw new Error(`Invalid ${label} path: ${JSON.stringify(raw)}.`);
  }
  const segments = raw.split('/');
  if (segments.some(segment => !segment || segment === '.' || segment === '..')) {
    throw new Error(`Invalid ${label} path: ${JSON.stringify(raw)}.`);
  }
  const normalized = posix.normalize(raw);
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../') || normalized.startsWith('/')) {
    throw new Error(`Invalid ${label} path: ${JSON.stringify(raw)}.`);
  }
  return normalized;
}

async function readJson(path: string): Promise<unknown> {
  const bytes = await batchRead(path, MAX_REPORT_BYTES);
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Error(`Expected valid JSON in ${path}.`);
  }
}

function parseReleaseReport(value: unknown, pathLabel: string): {
  readonly complete: boolean;
  readonly skippedPhotos: number;
  readonly rows: readonly ParsedRow[];
} {
  if (!isRecord(value) || value.schema !== 'catalogue-release-v1'
    || typeof value.complete !== 'boolean' || !Array.isArray(value.rows)) {
    throw new Error(`Not a catalogue release report: ${pathLabel}`);
  }
  if (!value.complete) {
    throw new Error(`Catalogue release is incomplete (${pathLabel}); finish the release before packaging.`);
  }
  const seenSources = new Set<string>();
  const rows: ParsedRow[] = [];
  for (const item of value.rows) {
    if (!isRecord(item) || typeof item.source !== 'string'
      || (item.status !== 'released' && item.status !== 'held')
      || (item.route !== 'prepare' && item.route !== 'method' && item.route !== null)
      || !Array.isArray(item.outputs)) {
      throw new Error(`Invalid row in catalogue release report: ${pathLabel}`);
    }
    const source = safeRelativePath(item.source, 'source');
    if (seenSources.has(source)) {
      throw new Error(`Duplicate source ${JSON.stringify(source)} in ${pathLabel}.`);
    }
    seenSources.add(source);
    const parseOutputs = (list: readonly unknown[]): ParsedOutput[] => list.map(out => {
      if (!isRecord(out) || typeof out.path !== 'string' || typeof out.sha256 !== 'string' || !SHA256_HEX.test(out.sha256)) {
        throw new Error(`Invalid output entry for ${JSON.stringify(source)} in ${pathLabel}.`);
      }
      return { path: out.path, sha256: out.sha256 };
    });
    const { draft, smaller, overEnlarged } = item;
    if (draft !== undefined && !(isRecord(draft) && Array.isArray(draft.outputs)
      && (draft.stage === 'prepare' || draft.stage === 'method' || draft.stage === 'outline' || draft.stage === 'second-outline' || draft.stage === 'first-outline'))) {
      throw new Error(`Invalid draft for ${JSON.stringify(source)} in ${pathLabel}.`);
    }
    rows.push({
      source,
      status: item.status,
      route: item.route,
      outputs: parseOutputs(item.outputs),
      reasons: Array.isArray(item.reasons) ? item.reasons.filter(reason => typeof reason === 'string') : [],
      sourceSha256: typeof item.sourceSha256 === 'string' ? item.sourceSha256 : null,
      ...(draft ? { draft: { stage: draft.stage as CataloguePackageRoute, outputs: parseOutputs(draft.outputs as unknown[]) } } : {}),
      // A mark of any shape counts: one this version cannot read must not pass as finished.
      ...(item.advisory ? { advisory: String(item.advisory) } : {}),
      ...(smaller ? { smaller: { note: isRecord(smaller) ? String(smaller.note) : 'smaller', review: !isRecord(smaller) || Boolean(smaller.review) } } : {}),
      ...(overEnlarged ? { overEnlarged: { note: isRecord(overEnlarged) ? String(overEnlarged.note) : 'enlarged' } } : {}),
      paidOutline: Boolean(item.paidOutline),
    });
  }
  const skippedPhotos = typeof value.skippedPhotos === 'number' && Number.isSafeInteger(value.skippedPhotos) && value.skippedPhotos >= 0
    ? value.skippedPhotos
    : 0;
  return { complete: true, skippedPhotos, rows };
}

async function readReleaseFolders(root: string): Promise<{
  readonly folders: readonly { readonly folder: string; readonly report: string }[];
  readonly treeSkippedPhotos: number | null;
}> {
  const treePath = join(root, RELEASE_TREE_REPORT);
  const treeInfo = await lstat(treePath).catch(error => {
    if (missing(error)) return null;
    throw error;
  });
  if (!treeInfo) return { folders: [{ folder: '', report: 'report.json' }], treeSkippedPhotos: null };
  const raw = await readJson(treePath);
  if (!isRecord(raw) || raw.schema !== 'catalogue-release-tree-v1'
    || typeof raw.complete !== 'boolean' || !Array.isArray(raw.folders)) {
    throw new Error(`Not a catalogue release tree report: ${treePath}`);
  }
  if (!raw.complete) {
    throw new Error('Catalogue release tree is incomplete; finish the release before packaging.');
  }
  const seenFolders = new Set<string>();
  const folders: { folder: string; report: string }[] = [];
  for (const entry of raw.folders) {
    if (!isRecord(entry) || typeof entry.folder !== 'string' || typeof entry.report !== 'string') {
      throw new Error(`Invalid folder entry in ${treePath}.`);
    }
    const folder = entry.folder === '.' ? '' : safeRelativePath(entry.folder, 'release folder');
    if (seenFolders.has(folder)) {
      throw new Error(`Duplicate folder ${JSON.stringify(entry.folder)} in ${treePath}.`);
    }
    seenFolders.add(folder);
    folders.push({ folder, report: entry.report });
  }
  if (!folders.length) throw new Error(`Release tree report lists no folders: ${treePath}`);
  const treeSkippedPhotos = typeof raw.skippedPhotos === 'number' && Number.isSafeInteger(raw.skippedPhotos) && raw.skippedPhotos >= 0
    ? raw.skippedPhotos
    : 0;
  return { folders, treeSkippedPhotos };
}

async function readSkuMap(
  skuMapPath: string,
  allSources: ReadonlySet<string>,
  releasedSources: ReadonlySet<string>,
): Promise<ReadonlyMap<string, string>> {
  const bytes = await readRegularMethodFile(refuseHeldOutPath(resolve(skuMapPath)), MAX_SKU_MAP_BYTES);
  return readSkuNames(bytes, allSources, releasedSources);
}

function sourceStem(source: string): string {
  const dir = posix.dirname(source);
  const base = posix.basename(source);
  const ext = posix.extname(base);
  const stem = ext ? base.slice(0, -ext.length) : base;
  return dir === '.' ? stem : `${dir}/${stem}`;
}

function assertSeparate(destination: string, forbidden: readonly string[]): void {
  for (const other of forbidden) {
    if (inside(other, destination) || inside(destination, other)) {
      throw new Error('Package destination must be separate from the release, its input photos, and --sku-map.');
    }
  }
}

async function ensureSubdirectories(root: string, relativePath: string): Promise<void> {
  const dir = posix.dirname(relativePath);
  if (dir === '.') return;
  let current = root;
  for (const segment of dir.split('/')) {
    current = join(current, segment);
    await directory(current);
  }
}

async function readVerifiedOutput(item: PlannedOutput): Promise<Buffer> {
  const bytes = await batchRead(item.absolute, MAX_OUTPUT_BYTES);
  if (hash(bytes) !== item.sha256) {
    throw new Error(`Output hash mismatch for ${JSON.stringify(item.source)} (${item.releasePath}); refusing to package.`);
  }
  return bytes;
}

/**
 * Packages the verified released outputs of a completed flat or `--recursive` catalogue release into a clean
 * directory (`--dir`) or verified ZIP archive (`--file`), under original relative names or `--sku-map` SKUs.
 * Local only; skips the editable files unless `includeGimpshop` is true; never overwrites existing files.
 */
export async function packageCatalogueRelease(options: CataloguePackageOptions): Promise<CataloguePackageResult> {
  if (Boolean(options.dir) === Boolean(options.file)) {
    throw new Error('Choose exactly one of --dir or --file.');
  }
  const mode: 'dir' | 'zip' = options.dir ? 'dir' : 'zip';
  const releaseRequested = refuseHeldOutPath(resolve(options.release));
  const releaseInfo = await lstat(releaseRequested).catch(error => {
    if (missing(error)) throw new Error(`Release directory not found: ${releaseRequested}`);
    throw error;
  });
  if (!releaseInfo.isDirectory()) {
    throw new Error('--release must be a catalogue release directory.');
  }
  const releaseRoot = await batchInput(releaseRequested);
  const includeGimpshop = options.includeGimpshop === true;

  // One folder of a recursive release can be packaged too; its answers and its state are the whole release's.
  const whole = await rootOf(releaseRoot), within = relative(whole, releaseRoot).split(sep).join('/');
  const finished = async () => [await refuseWorkingRelease(whole), await refuseWorkingRelease(releaseRoot)].join();
  const before = await finished();
  const decisions = await readReleaseDecisions(whole), byName = await namedAccepts(whole);
  const { folders, treeSkippedPhotos } = await readReleaseFolders(releaseRoot);
  const inputs: string[] = [];
  const allSources = new Set<string>();
  const releasedSources = new Set<string>();
  const releasedRows: {
    readonly source: string;
    readonly route: CataloguePackageRoute;
    readonly folder: string;
    readonly base: string;
    readonly images: readonly ParsedOutput[];
    readonly gimpshops: readonly ParsedOutput[];
    readonly acceptedAt?: string;
    readonly named?: NamedAccept;
  }[] = [];
  const leftOut: PackageLeftOut[] = [];
  let totalCount = 0;
  let totalHeld = 0;
  let flatSkippedPhotos = 0;

  for (const { folder, report } of folders) {
    const base = await containedReleasePath(releaseRoot, releaseRoot, folder || '.');
    const reportPath = await containedReleasePath(releaseRoot, releaseRoot, report);
    const reportLabel = folder ? `${folder}/report.json` : 'report.json';
    if (folder) await refuseWorkingRelease(dirname(reportPath));
    const parsed = parseReleaseReport(await readJson(reportPath), reportLabel);
    flatSkippedPhotos += parsed.skippedPhotos;

    const runPath = join(dirname(reportPath), 'release-run.json');
    const run = await readJson(runPath).catch(() => null);
    if (isRecord(run) && typeof run.input === 'string') {
      inputs.push(refuseHeldOutPath(resolve(run.input)));
    }

    const shown = await readReleaseShown(base);
    for (const row of parsed.rows) {
      totalCount++;
      const treeSource = folder ? `${folder}/${row.source}` : row.source;
      allSources.add(treeSource);
      const held = row.status !== 'released';
      if (held) totalHeld++;
      const shownOut = held ? shownFiles(shown.photos, { source: row.source, sourceSha256: row.sourceSha256 ?? null }, shown.methodDigest) : undefined;
      const decidable = shownOut ? { ...row, shownOutputs: shownOut } : row;
      const marks = releaseReviewMarks(row);
      const standing = standingDecision(rowIn(within, { ...decidable, source: treeSource }), decisions);
      const disputed = standing !== null && standing !== 'changed' && standing.disputed;
      const accepted = standing !== null && standing !== 'changed' && standing.decision === 'accept' ? standing : null;
      const named = held && !accepted ? byName.get(within ? `${within}/${treeSource}` : treeSource) : undefined;
      if (!accepted && !named && (held || marks.length || standing)) {
        leftOut.push({ source: treeSource, reasons: [...held ? row.reasons : marks, ...disputed ? [DISPUTED] : []],
          why: disputed ? 'needs-review' : standing === 'changed' ? 'picture-changed' : standing ? 'rejected' : held ? 'held' : 'needs-review' });
        continue;
      }
      if (!held && !row.route) {
        throw new Error(`Released row ${JSON.stringify(treeSource)} has no route in ${reportLabel}.`);
      }
      const outputs = named?.files ?? rowOutputs(decidable);
      const images = named ? named.files.filter(file => !hasProjectFileExtension(file.path)) : rowPictures(decidable);
      if (!images.length) {
        throw new Error(`Released row ${JSON.stringify(treeSource)} has no image output in ${reportLabel}.`);
      }
      const gimpshops = includeGimpshop ? outputs.filter(output => hasProjectFileExtension(output.path)) : [];
      releasedSources.add(treeSource);
      releasedRows.push({
        source: treeSource,
        route: held ? (shownOut ? 'method' : row.draft?.stage ?? 'method') : row.paidOutline ? 'outline' : row.route!,
        folder,
        base,
        images,
        gimpshops,
        ...(accepted && (held || marks.length) ? { acceptedAt: accepted.decidedAt } : {}),
        ...(named ? { named } : {}),
      });
    }
  }

  // A run that started while the reports were read could have left some of them old and some new.
  if (await finished() !== before) throw new Error('The release was run again while it was being packaged. Nothing was packaged; run catalogue:package again.');

  if (!releasedRows.length) {
    throw new Error('There are no released photos to package. Review the held photos first.'
      + (leftOut.length ? ' ' + leftOutText(leftOut).join(' ') : ''));
  }

  const skus = options.skuMap ? await readSkuMap(options.skuMap, allSources, releasedSources) : null;
  const resolvedSkuMapPath = options.skuMap ? await batchInput(refuseHeldOutPath(resolve(options.skuMap))) : null;

  // Plan every destination path and reject case-insensitive collisions before reading image bytes or writing anything.
  const planned: PlannedOutput[] = [];
  const targetOwners = new Map<string, string>();
  const claimTarget = (name: string, source: string) => {
    const key = name.toLowerCase();
    const existing = targetOwners.get(key);
    if (existing !== undefined) {
      throw new Error(
        `Two released photos map to the same package path ${JSON.stringify(name)} `
        + `(${JSON.stringify(existing)} and ${JSON.stringify(source)}). Pass --sku-map to assign distinct names.`,
      );
    }
    targetOwners.set(key, source);
  };

  for (const row of releasedRows) {
    const sku = skus?.get(row.source);
    const stem = (row.named ? row.named.filedIn + '/' : '') + (sku ?? sourceStem(row.source));
    if (!row.named && /^accepted-by-[^/]*\//iu.test(stem) && releasedRows.some(other => other.named)) throw new Error(`${JSON.stringify(row.source)} would be packaged among the pictures accepted by name. Rename its folder, or pass --sku-map.`);
    for (let index = 0; index < row.images.length; index++) {
      const output = row.images[index]!;
      const ext = posix.extname(output.path).toLowerCase();
      const suffix = row.images.length > 1 ? `-${index + 1}` : '';
      const name = `${stem}${suffix}${ext}`;
      claimTarget(name, row.source);
      planned.push({
        source: row.source,
        name,
        route: row.route,
        releasePath: row.folder ? `${row.folder}/${output.path}` : output.path,
        absolute: await containedReleasePath(releaseRoot, row.base, output.path),
        kind: 'image',
        format: ext.slice(1),
        sha256: output.sha256,
        ...(sku ? { sku } : {}),
        ...(row.acceptedAt ? { acceptedAt: row.acceptedAt } : {}),
        ...(row.named ? { acceptedBy: row.named.by.name } : {}),
      });
    }
    for (let index = 0; index < row.gimpshops.length; index++) {
      const output = row.gimpshops[index]!;
      const ext = posix.extname(output.path).toLowerCase();
      const suffix = row.gimpshops.length > 1 ? `-${index + 1}` : '';
      const name = `${stem}${suffix}${ext}`;
      claimTarget(name, row.source);
      planned.push({
        source: row.source,
        name,
        route: row.route,
        releasePath: row.folder ? `${row.folder}/${output.path}` : output.path,
        absolute: await containedReleasePath(releaseRoot, row.base, output.path),
        kind: 'gimpshop',
        format: ext.slice(1),
        sha256: output.sha256,
        ...(sku ? { sku } : {}),
        ...(row.acceptedAt ? { acceptedAt: row.acceptedAt } : {}),
        ...(row.named ? { acceptedBy: row.named.by.name } : {}),
      });
    }
  }

  const forbidden = [releaseRoot, ...inputs, ...(resolvedSkuMapPath ? [resolvedSkuMapPath] : [])];
  const skippedPhotos = treeSkippedPhotos ?? flatSkippedPhotos;
  // One picture for each photo, as an export of the app has it. The shop gets nothing that only a named reviewer accepted.
  const seen = new Set<string>();
  const listed = planned.filter(item => item.kind === 'image' && !item.acceptedBy && !seen.has(item.source) && seen.add(item.source));
  const shopListPlan = options.shopList
    ? await planPackageShopList(options.shopList, listed, [...forbidden, await outputPath(resolve((options.dir ?? options.file)!))])
    : null;
  const outcome = async () => {
    const shopList = await shopListPlan?.save();
    return { ...(shopList ? { shopList } : {}), exitCode: leftOut.length > 0 || skippedPhotos > 0 || shopList?.unplaced.length ? 2 as const : 0 as const };
  };
  const byRoute: { -readonly [route in keyof CataloguePackageResult['byRoute']]: number } = { prepare: 0, method: 0, outline: 0 };
  const byFormat: Record<string, number> = {};
  const files: PackagedFileEntry[] = [];

  if (mode === 'zip') {
    const rawFile = options.file!;
    if (!rawFile.toLowerCase().endsWith('.zip')) {
      throw new Error('--file must end in .zip.');
    }
    const requested = refuseHeldOutPath(resolve(rawFile));
    const parentReal = refuseHeldOutPath(await realpath(dirname(requested)));
    const file = refuseHeldOutPath(join(parentReal, basename(requested)));
    assertSeparate(file, forbidden);
    const existing = await lstat(file).catch(error => {
      if (missing(error)) return null;
      throw error;
    });
    if (existing) {
      throw new Error('Choose a new --file path. Existing files are never overwritten.');
    }

    const writer = new StreamingZipWriter({ label: 'catalogue package ZIP', limits: DEFAULT_ARCHIVE_LIMITS });
    for (const item of planned) {
      const bytes = await readVerifiedOutput(item);
      writer.add(item.name, { bytes });
      if (item.kind === 'image') {
        byRoute[item.route] = (byRoute[item.route] ?? 0) + 1;
        byFormat[item.format] = (byFormat[item.format] ?? 0) + 1;
      }
      files.push({
        source: item.source,
        name: item.name,
        route: item.route,
        releasePath: item.releasePath,
        kind: item.kind,
        format: item.format,
        sha256: item.sha256,
        bytes: bytes.byteLength,
        ...(item.sku ? { sku: item.sku } : {}),
        ...(item.acceptedAt ? { acceptedAt: item.acceptedAt } : {}),
        ...(item.acceptedBy ? { acceptedBy: item.acceptedBy } : {}),
      });
    }
    const written = await writeVerifiedMethodArchive(file, writer.finish());
    return {
      schema: 'catalogue-package-v1',
      localOnly: true,
      providerRequests: 0,
      providerSpend: 0,
      mode: 'zip',
      release: releaseRoot,
      destination: written.file,
      folders: folders.map(entry => entry.folder || '.'),
      count: totalCount,
      released: totalCount - totalHeld,
      held: totalHeld,
      skippedPhotos,
      packagedPhotos: releasedRows.length,
      accepted: releasedRows.filter(row => row.acceptedAt).length,
      ...countsByName(releasedRows, byRoute, files),
      leftOut,
      packagedFiles: files.length,
      byRoute,
      byFormat: Object.fromEntries(Object.entries(byFormat).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
      includeGimpshop,
      bytes: written.bytes,
      sha256: written.sha256,
      ...await outcome(),
      files,
    };
  }

  const rawDir = refuseHeldOutPath(resolve(options.dir!));
  const dirInfo = await lstat(rawDir).catch(error => {
    if (missing(error)) return null;
    throw error;
  });
  if (dirInfo) {
    if (!dirInfo.isDirectory() || dirInfo.isSymbolicLink()) {
      throw new Error('Destination --dir must be a regular directory.');
    }
    if ((await readdir(rawDir)).length > 0) {
      throw new Error('Choose a new or empty --dir path. Existing files are never overwritten.');
    }
  }
  const destRoot = refuseHeldOutPath(await outputPath(rawDir));
  assertSeparate(destRoot, forbidden);

  // Pass 1: verify every planned output before creating the destination directory or writing any bytes.
  for (const item of planned) {
    await readVerifiedOutput(item);
  }

  // Pass 2: create the destination and write each verified file exclusively (re-verifying bytes on read).
  if (!dirInfo) await directory(destRoot);
  let totalBytes = 0;
  for (const item of planned) {
    const bytes = await readVerifiedOutput(item);
    await ensureSubdirectories(destRoot, item.name);
    const targetPath = resolve(destRoot, item.name);
    if (!inside(destRoot, targetPath) || targetPath === destRoot) {
      throw new Error(`Unsafe package target path: ${item.name}`);
    }
    // Exclusive temp + hard link + readback: publishes complete bytes and refuses any existing file.
    await writeVerifiedMethodArchive(targetPath, new Blob([Uint8Array.from(bytes)]));
    totalBytes += bytes.byteLength;
    if (item.kind === 'image') {
      byRoute[item.route] = (byRoute[item.route] ?? 0) + 1;
      byFormat[item.format] = (byFormat[item.format] ?? 0) + 1;
    }
    files.push({
      source: item.source,
      name: item.name,
      route: item.route,
      releasePath: item.releasePath,
      kind: item.kind,
      format: item.format,
      sha256: item.sha256,
      bytes: bytes.byteLength,
      ...(item.sku ? { sku: item.sku } : {}),
      ...(item.acceptedAt ? { acceptedAt: item.acceptedAt } : {}),
      ...(item.acceptedBy ? { acceptedBy: item.acceptedBy } : {}),
    });
  }

  return {
    schema: 'catalogue-package-v1',
    localOnly: true,
    providerRequests: 0,
    providerSpend: 0,
    mode: 'dir',
    release: releaseRoot,
    destination: destRoot,
    folders: folders.map(entry => entry.folder || '.'),
    count: totalCount,
    released: totalCount - totalHeld,
    held: totalHeld,
    skippedPhotos,
    packagedPhotos: releasedRows.length,
    accepted: releasedRows.filter(row => row.acceptedAt).length,
    ...countsByName(releasedRows, byRoute, files),
    leftOut,
    packagedFiles: files.length,
    byRoute,
    byFormat: Object.fromEntries(Object.entries(byFormat).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    includeGimpshop,
    bytes: totalBytes,
    ...await outcome(),
    files,
  };
}

/** Counts the pictures accepted by name apart and takes them out of the counts of what the release itself finished. */
function countsByName(rows: readonly { readonly named?: NamedAccept }[], byRoute: { [route in CataloguePackageRoute]?: number }, files: readonly PackagedFileEntry[]): Pick<CataloguePackageResult, 'acceptedBy'> {
  const acceptedBy: Record<string, number> = {};
  for (const { named } of rows) if (named) acceptedBy[named.by.name] = (acceptedBy[named.by.name] ?? 0) + 1;
  for (const file of files) if (file.acceptedBy && file.kind === 'image') byRoute[file.route] = byRoute[file.route]! - 1;
  return Object.keys(acceptedBy).length ? { acceptedBy } : {};
}

const LEFT_OUT: readonly (readonly [PackageLeftOut['why'], string])[] = [
  ['held', 'held by the release'], ['needs-review', 'released but marked for review'],
  ['picture-changed', 'the picture changed after you answered; answer again'], ['rejected', 'rejected by you'],
];
const LEFT_OUT_NAMES = 20;

function leftOutText(leftOut: readonly PackageLeftOut[]): string[] {
  return LEFT_OUT.flatMap(([why, text]) => {
    const names = leftOut.filter(item => item.why === why).map(item => item.source);
    const more = names.length > LEFT_OUT_NAMES ? ` and ${names.length - LEFT_OUT_NAMES} more (all are in leftOut in the JSON)` : '';
    return names.length ? [`Left out ${names.length}, ${text}: ${names.slice(0, LEFT_OUT_NAMES).join(', ')}${more}.`] : [];
  });
}

function shopListText({ shopList }: CataloguePackageResult): string[] {
  if (!shopList) return [];
  const { file, products, replaced, added, unplaced, otherName } = shopList;
  const more = unplaced.length > LEFT_OUT_NAMES ? ` and ${unplaced.length - LEFT_OUT_NAMES} more (all are in shopList in the JSON)` : '';
  return [`Shop list for ${products} product${products === 1 ? '' : 's'} saved to ${file} (${replaced} replaced, ${added} added).`,
    ...(unplaced.length ? [`Not in the shop list ${unplaced.length}, no product in your list fits: ${unplaced.slice(0, LEFT_OUT_NAMES).join(', ')}${more}.`] : []),
    ...(otherName ? [`"${otherName}" in --picture-address is not a file of this package. If the shop changed the names, the addresses in the list will not work.`] : [])];
}

/** Plain-English terminal summary for stderr; stdout carries the structured JSON receipt. */
export function formatCataloguePackageSummary(result: CataloguePackageResult): string {
  const routes = (['prepare', 'method', 'outline', 'second-outline', 'first-outline'] as const)
    .filter(route => (result.byRoute[route] ?? 0) > 0)
    .map(route => `${result.byRoute[route]} ${route}`)
    .join(', ');
  const formats = Object.entries(result.byFormat)
    .map(([format, count]) => `${count} ${format}`)
    .join(', ');
  const sidecars = result.includeGimpshop ? result.files.filter(file => file.kind === 'gimpshop').length : 0;
  const held = result.leftOut.filter(item => item.why === 'held').length;
  const extras = [
    routes,
    formats,
    ...(sidecars ? [`${sidecars} editable`] : []),
    ...(held ? [`${held} held`] : []),
    ...(result.skippedPhotos ? [`${result.skippedPhotos} not read`] : []),
  ].filter(Boolean).join('; ');
  const undecided = result.leftOut.some(item => item.why !== 'rejected');
  const releaseArg = shellQuote(result.release);
  return [`Packaged ${result.packagedPhotos} of ${result.count} photos to ${result.destination} (${extras}; exit ${result.exitCode}).`,
    ...(result.accepted ? [`${result.accepted} of them because you accepted the picture.`] : []),
    ...Object.entries(result.acceptedBy ?? {}).map(([name, count]) => `${count} of them Accepted by ${name}, not Ready: in ${acceptedFolder(name)}/.`), ...leftOutText(result.leftOut), ...shopListText(result),
    ...(undecided ? [`To include one, accept its picture on the review sheet: npm run catalogue:review -- --release ${releaseArg}`] : [])].join('\n');
}

export const CATALOGUE_PACKAGE_USAGE = `npm run catalogue:package -- --release DIR (--dir OUT | --file OUT.zip) [--sku-map FILE] [--include-gimpshop]
  [--products LIST.csv --shop-list NEW.csv [--picture-address URL] [--title-as-alt]]

Collects verified released outputs from a finished flat or --recursive catalogue release into one clean folder
(--dir) or ZIP archive (--file), named by original relative path (with each output's real extension) or by
--sku-map. A held photo, or a released picture still marked for review, is left out until you accept it with
catalogue:review; a picture you rejected is left out too. A held photo a named reviewer accepted (--answers) goes into
its own folder, accepted-by-NAME/, and is counted apart. The summary and the JSON name every photo left out.
Skips the editable .gates projects by default; pass --include-gimpshop to include them.
--shop-list also writes the product list that Shopify imports, the same one as Shop List in the app: --products is the
list you exported from the shop, and only its picture columns change. A photo finds its product by handle, product code
or old picture name (mug-2.jpg is the second picture of mug). --picture-address is the web address of one uploaded
picture; without it the list names each file in its own column. --title-as-alt fills empty picture descriptions.
Local only; reads only the release folder and writes nothing back into it. Prints JSON to stdout and a short
summary to stderr. Exit 0 when every photo is in the package, 2 when any was left out or not read, 1 on refusal.`;

export function parseCataloguePackageArgs(args: readonly string[]): CataloguePackageOptions | 'help' {
  const cleaned = args.filter(arg => arg !== '--');
  if (cleaned.includes('--help') || cleaned.includes('-h')) return 'help';
  const values = new Map<string, string>();
  let includeGimpshop = false, titleAsAltText = false;
  for (let i = 0; i < cleaned.length; i++) {
    const key = cleaned[i]!;
    if (key === '--include-gimpshop') {
      if (includeGimpshop) throw new Error('Repeated argument: --include-gimpshop');
      includeGimpshop = true;
      continue;
    }
    if (key === '--title-as-alt') {
      if (titleAsAltText) throw new Error('Repeated argument: --title-as-alt');
      titleAsAltText = true;
      continue;
    }
    if (!['--release', '--dir', '--file', '--sku-map', '--products', '--shop-list', '--picture-address'].includes(key)) {
      throw new Error('Unknown argument: ' + key);
    }
    if (values.has(key)) throw new Error('Repeated argument: ' + key);
    const value = cleaned[++i];
    if (!value || value.startsWith('--')) throw new Error('Missing value for ' + key);
    values.set(key, key === '--picture-address' ? value : refuseHeldOutPath(resolve(value)));
  }
  const release = values.get('--release');
  if (!release) throw new Error('--release is required.');
  const dir = values.get('--dir');
  const file = values.get('--file');
  if (Boolean(dir) === Boolean(file)) throw new Error('Choose exactly one of --dir OUT or --file OUT.zip.');
  const skuMap = values.get('--sku-map');
  const shopList = values.get('--shop-list'), products = values.get('--products'), pictureAddress = values.get('--picture-address');
  if (Boolean(shopList) !== Boolean(products)) throw new Error('--shop-list NEW.csv and --products LIST.csv go together.');
  if (!shopList && (pictureAddress || titleAsAltText)) throw new Error('--picture-address and --title-as-alt need --shop-list.');
  return {
    release,
    ...(dir ? { dir } : {}),
    ...(file ? { file } : {}),
    ...(skuMap ? { skuMap } : {}),
    ...(includeGimpshop ? { includeGimpshop: true } : {}),
    ...(shopList && products ? { shopList: { file: shopList, products, ...(pictureAddress ? { pictureAddress } : {}), titleAsAltText } } : {}),
  };
}

export async function runCataloguePackageCommand(
  args: readonly string[],
  io: { readonly out: (line: string) => void; readonly err: (line: string) => void } = {
    out: line => console.log(line),
    err: line => console.error(line),
  },
): Promise<number> {
  let parsed: ReturnType<typeof parseCataloguePackageArgs>;
  try {
    parsed = parseCataloguePackageArgs(args);
  } catch (error) {
    io.err('Catalogue package refused: ' + message(error));
    io.err(CATALOGUE_PACKAGE_USAGE.split('\n', 1)[0]!);
    return 1;
  }
  if (parsed === 'help') {
    io.out(CATALOGUE_PACKAGE_USAGE);
    return 0;
  }
  try {
    const result = await packageCatalogueRelease(parsed);
    io.err(formatCataloguePackageSummary(result));
    io.out(JSON.stringify(result, null, 2));
    return result.exitCode;
  } catch (error) {
    io.err('Catalogue package refused: ' + message(error));
    return 1;
  }
}
