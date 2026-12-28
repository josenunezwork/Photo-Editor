import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { decodeSource, type DecodedSource } from '../marketplaceBatch/decode';
import { cutout } from '../catalogue/consistency';
import { approvalReason, effectiveComparableView, readComparableViews, recheckComparableView, refuseComparableViewPath, verifyComparableView, type ComparableViewApproval } from '../catalogue/comparableViews';
import { batchInput } from '../catalogue/batchJournal';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { PROJECT_FILE_EXTENSION } from '@/lib/project/projectFileKinds';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { distinctToneCaptures, toneReferenceCounts } from '@/lib/marketplace/toneMatch';
import { planToneCorrection, proposeCatalogueTone, type TonePolicy } from '@/lib/automation/agent/creativePartner/tonePolicy';
import { decodedToneCaptureIdentity } from '../catalogue/identity';
import { analysePhotoStatistics, type PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { mixedToneGroups, productToneGroup, subjectToneGroup } from '@/lib/marketplace/toneMatch';
import type { ConsistencyMeasurement } from '@/lib/library/projectConsistencyStore';
import type { MaskedToneRegion, ToneRenderer } from './browser';
import { folderLight, measureLight } from './folderLight';
import { catalogueToneDocument } from './toneDocument';

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const limitBytes = 128 * 1024 * 1024, limitPixels = 64_000_000;
const SUPPORTED_TONE_EXTENSIONS = ['.png', '.jpg', '.jpeg'] as const;
/** The names a run reads (and fails on when not PNG or JPEG): unchanged, so a run's count and exit code stay the same. */
const PHOTO_TONE_EXTENSIONS = [
  '.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.bmp', '.tif', '.tiff', '.heic', '.heif', '.jxl',
] as const;
/** Photo extensions a run never lists (so they never fail it); a dry run names them so they are not mistaken for other files. */
const UNREAD_PHOTO = /\.(jpe|hif|dng|raw|cr2|cr3|nef|arw|orf|rw2|raf|psd)$/iu;
const isSupportedToneExtension = (ext: string) =>
  (SUPPORTED_TONE_EXTENSIONS as readonly string[]).includes(ext);
const isPhotoToneExtension = (ext: string) =>
  (PHOTO_TONE_EXTENSIONS as readonly string[]).includes(ext);
function preflight(bytes: Uint8Array): void {
  let width = 0, height = 0;
  if (bytes.length >= 24 && bytes[0] === 137 && bytes[1] === 80) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); width = view.getUint32(16); height = view.getUint32(20);
  } else if (bytes[0] === 255 && bytes[1] === 216) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 255) { offset++; continue; }
      const marker = bytes[offset + 1]!;
      if (marker === 255) { offset++; continue; }
      if (marker === 216 || marker === 1 || (marker >= 208 && marker <= 215)) { offset += 2; continue; }
      const length = bytes[offset + 2]! * 256 + bytes[offset + 3]!;
      if (length < 2 || offset + 2 + length > bytes.length) break;
      if (marker >= 192 && marker <= 207 && ![196, 200, 204].includes(marker)) { height = bytes[offset + 5]! * 256 + bytes[offset + 6]!; width = bytes[offset + 7]! * 256 + bytes[offset + 8]!; break; }
      if (marker === 218 || marker === 217) break;
      offset += length + 2;
    }
  }
  if (!width || !height || width * height > limitPixels) throw new Error('Missing or excessive image dimensions');
}
/** The most of a photo that evening out may turn into pure white, unless half the folder has more: past it, pale things melt into a pale ground. */
const MOST_NEW_WHITE = 0.02;
export function countWhite(rgba: Uint8Array): number {
  let white = 0;
  for (let i = 0; i < rgba.length; i += 4) if (rgba[i]! > 253 && rgba[i + 1]! > 253 && rgba[i + 2]! > 253) white++;
  return white;
}
/** Without a policy, a folder is evened out by the app's own rule; this one is for a folder that rule cannot read. */
const CAREFUL: TonePolicy = {
  allowed: { exposure: true, contrast: false, whiteBalance: true, shadowsHighlights: false, vibrance: false },
  caps: { exposure: 500, contrast: 0, whiteBalance: 150, shadowsHighlights: 0, vibrance: 0 },
  target: { exposure: 0.2, whiteBalance: 'neutral' }, holdIfUncertain: true,
};
/** `policy` may be left out only with `cohere`. */
export interface Options { input: string; out: string; policy?: TonePolicy; cohere: boolean; assumeSrgb: boolean; comparableViewsPath?: string }

function subjectStatistics(source: DecodedSource, alpha: Uint8Array): PhotoStatistics | null {
  const { width, height, rgba } = source;
  const sampledWidth = Math.min(256, width), sampledHeight = Math.min(256, height);
  const pixels = new Uint8Array(sampledWidth * sampledHeight * 4);
  const mask = new Uint8Array(sampledWidth * sampledHeight);
  for (let y = 0; y < sampledHeight; y++) {
    for (let x = 0; x < sampledWidth; x++) {
      const i = Math.floor((y + 0.5) * height / sampledHeight) * width + Math.floor((x + 0.5) * width / sampledWidth);
      if (alpha[i]! < 250) continue;
      const sample = y * sampledWidth + x;
      pixels.set(rgba.subarray(i * 4, i * 4 + 4), sample * 4);
      mask[sample] = 255;
    }
  }
  const stats = analysePhotoStatistics(pixels, mask);
  return stats && stats.sampleCount >= 32 ? stats : null;
}

function trustedMatte(source: DecodedSource) {
  const matte = cutout(source);
  return matte.usable || matte.sweep ? matte : null;
}

async function readOriginal(path: string, afterAnalysis = false) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > limitBytes) {
    throw new Error(afterAnalysis ? 'Source changed or is not a regular file' : 'Source must be a regular file within the byte limit');
  }
  return readFile(path);
}

export interface CatalogueToneUnsupported {
  readonly file: string;
  readonly extension: string;
  readonly reason: 'unsupported-format';
}

export interface CatalogueToneSkipped {
  readonly file: string;
  readonly reason: 'subfolder-not-read' | 'photo-not-read' | 'not-an-image';
}

export interface CatalogueTonePreflight {
  readonly input: string;
  readonly destination: string;
  readonly names: string[];
  readonly files: string[];
  readonly unsupported: CatalogueToneUnsupported[];
  readonly skipped: CatalogueToneSkipped[];
  readonly viewFile: Awaited<ReturnType<typeof readComparableViews>> | null;
}

export async function preflightCatalogueTone(options: Options): Promise<CatalogueTonePreflight> {
  if (!options.assumeSrgb) throw new Error('Pass --assume-srgb to acknowledge that embedded color profiles are not converted');
  if (!options.policy && (!options.cohere || options.comparableViewsPath)) throw new Error('--policy is needed, except with --cohere alone');
  if (options.comparableViewsPath && !options.cohere) throw new Error('--comparable-views requires --cohere');
  refuseComparableViewPath(options.input);
  if ((await lstat(options.input)).isSymbolicLink()) throw new Error('Input directory must not be a symlink');
  const input = refuseComparableViewPath(await batchInput(options.input)), output = refuseComparableViewPath(resolve(options.out));
  if (!(await lstat(input)).isDirectory()) throw new Error('Input must be a directory');
  const parent = refuseComparableViewPath(await batchInput(dirname(output)));
  const destination = join(parent, basename(output));
  if (destination === input || destination.startsWith(input + sep) || input.startsWith(destination + sep)) throw new Error('Input and output must be separate');
  const entries = (await readdir(input, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const names: string[] = [];
  const files: string[] = [];
  const unsupported: CatalogueToneUnsupported[] = [];
  const skipped: CatalogueToneSkipped[] = [];
  for (const entry of entries) {
    const ext = extname(entry.name).toLowerCase();
    if (isPhotoToneExtension(ext)) {
      // Selection by extension alone, dotfiles and folders included, exactly as runs have always read the input.
      names.push(refuseComparableViewPath(entry.name));
      if (isSupportedToneExtension(ext)) files.push(entry.name);
      else unsupported.push({ file: entry.name, extension: ext, reason: 'unsupported-format' });
    } else if (entry.isDirectory()) {
      skipped.push({ file: entry.name + '/', reason: 'subfolder-not-read' });
    } else if (!entry.name.startsWith('.')) {
      skipped.push({ file: entry.name, reason: UNREAD_PHOTO.test(entry.name) ? 'photo-not-read' : 'not-an-image' });
    }
  }
  if (!names.length) throw new Error(`No supported photos found in ${input}. catalogue:tone reads PNG and JPEG files.`);
  const product = (name: string) => productToneGroup(name) ?? 'whole-set';
  const viewFile = options.comparableViewsPath ? await readComparableViews(options.comparableViewsPath, names.map(path => ({ path, productGroup: product(path) }))) : null;
  return { input, destination, names, files, unsupported, skipped, viewFile };
}

export async function dryRunCatalogueTone(options: Options) {
  const checked = await preflightCatalogueTone(options);
  return {
    dryRun: true as const,
    input: checked.input,
    out: checked.destination,
    supportedFormats: [...SUPPORTED_TONE_EXTENSIONS],
    count: checked.files.length,
    files: checked.files,
    unsupportedCount: checked.unsupported.length,
    unsupported: checked.unsupported,
    skippedCount: checked.skipped.length,
    skipped: checked.skipped,
  };
}

export async function runCatalogueTone(asked: Options, renderer: ToneRenderer) {
  const options = { ...asked, policy: asked.policy ?? CAREFUL };
  const { input, destination, names, viewFile } = await preflightCatalogueTone(options);
  const product = (name: string) => productToneGroup(name) ?? 'whole-set';
  const views = viewFile?.labels;
  // Comparable views and a named paper color are rules of their own.
  const byFolder = options.cohere && !views && !options.policy.target.backdrop;
  await mkdir(destination);
  const entries: Array<{ id: string; captureIdentity?: string; sourceSha256?: string; approval?: ComparableViewApproval; before?: PhotoStatistics; backdrop?: PhotoStatistics | null; subject?: PhotoStatistics | null; light?: ConsistencyMeasurement; white?: number; error?: string; elapsedMs: number }> = [];
  for (const name of names) {
    const start = performance.now(); const entry: typeof entries[number] = { id: name, elapsedMs: 0 }; entries.push(entry);
    const label = views?.get(name);
    try {
      const bytes = await readOriginal(join(input, name)); entry.sourceSha256 = hash(bytes);
      entry.approval = verifyComparableView(label, entry.sourceSha256);
      const ext = extname(name).toLowerCase();
      if (!isSupportedToneExtension(ext)) {
        throw new Error(`Unsupported image format (${ext}): only PNG and JPEG are supported; convert to PNG or JPEG first`);
      }
      preflight(bytes);
      const decoded = decodeSource(bytes); if (!decoded.ok) throw new Error(decoded.reason);
      if (options.cohere) entry.captureIdentity = decodedToneCaptureIdentity(decoded.source);
      if (byFolder) { entry.light = measureLight(decoded.source); entry.white = countWhite(decoded.source.rgba) / (decoded.source.width * decoded.source.height); }
      const sample = await renderer.render(decoded.source, [], false, options.policy.target.backdrop?.region);
      if (effectiveComparableView(label, entry.approval)) {
        const matte = trustedMatte(decoded.source);
        entry.subject = matte ? subjectStatistics(decoded.source, matte.alpha) : null;
      }
      entry.before = sample.statistics; entry.backdrop = sample.backdropStatistics;
    } catch (error) { entry.error = error instanceof Error ? error.message : String(error); }
    entry.approval ??= verifyComparableView(label, entry.sourceSha256);
    entry.elapsedMs = performance.now() - start;
  }
  for (const entry of entries) {
    if (entry.approval?.status !== 'verified' || entry.error) continue;
    const current = await readOriginal(join(input, entry.id), true).then(hash, () => null);
    entry.approval = recheckComparableView(entry.approval, current);
    if (entry.approval.status !== 'verified') entry.error = 'Source changed after analysis';
  }
  const valid = entries.filter((entry): entry is typeof entry & { before: PhotoStatistics } => !!entry.before && !entry.error);
  const references = options.cohere ? distinctToneCaptures(valid) : [];
  const proposed = references.length ? proposeCatalogueTone(references.map(e => e.before), options.policy, references.map(e => e.backdrop ?? null)) : null;
  const reportByCapture = new Map(proposed?.images.map((report, index) => [references[index]!.captureIdentity, report]));
  const viewSamples = views ? entries.map(({ id, approval }) => ({ name: id, productGroup: product(id),
    comparableView: views.has(id) ? effectiveComparableView(views.get(id), approval) : undefined })) : [];
  const mixed = mixedToneGroups(viewSamples);
  const viewKeys = new Map(viewSamples.map(sample => [sample.name, subjectToneGroup(sample, mixed)]));
  const groups = new Map<string, { id: string; captureIdentity?: string; stats: PhotoStatistics }[]>();
  for (const entry of valid) {
    const key = viewKeys.get(entry.id);
    if (!views?.has(entry.id) || !entry.subject || !key) continue;
    const group = groups.get(key) ?? [];
    group.push({ id: entry.id, captureIdentity: entry.captureIdentity, stats: entry.subject });
    groups.set(key, group);
  }
  const lights = byFolder ? folderLight(references.flatMap(({ captureIdentity, light }) => light ? [{ id: captureIdentity!, measurement: light }] : []), asked.policy ?? null) : null;
  const whites = valid.flatMap(({ white }) => white ?? []).sort((a, b) => a - b), usualWhite = whites[whites.length >> 1] ?? 0;
  const { backdrop: backdropPolicy, ...subjectTarget } = options.policy.target;
  const subjectPolicy = { ...options.policy, target: subjectTarget };
  let eligiblePairs = 0;
  const subjectPlans = new Map([...groups.values()].flatMap(group => {
    const peers = distinctToneCaptures(group);
    if (peers.length < 2) return [];
    eligiblePairs += peers.length * (peers.length - 1) / 2;
    const plan = proposeCatalogueTone(peers.map(row => row.stats), subjectPolicy);
    const byCapture = new Map(peers.map((row, i) => [row.captureIdentity ?? row.id, plan.images[i]!]));
    return group.map(row => {
      const reference = byCapture.get(row.captureIdentity ?? row.id);
      const correction = reference?.outlier ? reference : planToneCorrection(row.stats, plan.policy);
      return [row.id, { policy: plan.policy, ...correction, outlier: reference?.outlier ?? false }] as const;
    });
  }));
  let subjectCorrections = 0;
  const results: unknown[] = [];
  for (const entry of entries) {
    const start = performance.now();
    let result: Record<string, unknown> = { source: entry.id, sourceSha256: entry.sourceSha256 ?? null, policy: proposed?.policy ?? options.policy };
    work: try {
      if (entry.error || !entry.before || !entry.sourceSha256) throw new Error(entry.error ?? 'Missing source');
      const bytes = await readOriginal(join(input, entry.id), true).catch(error => {
        if (entry.approval) entry.approval = recheckComparableView(entry.approval, null);
        throw error;
      });
      const consumedSha256 = hash(bytes);
      if (entry.approval) entry.approval = recheckComparableView(entry.approval, consumedSha256);
      if (consumedSha256 !== entry.sourceSha256) throw new Error('Source changed after analysis');
      preflight(bytes);
      const decoded = decodeSource(bytes); if (!decoded.ok) throw new Error(decoded.reason);
      const source = decoded.source, light = lights?.get(entry.captureIdentity!);
      if (light && !light.operations.length) {
        await writeFile(join(destination, entry.id), bytes, { flag: 'wx' });
        result = { ...result, status: light.look ? 'look' : 'ok', held: false, change: 'copied', look: light.look, copy: entry.id, before: entry.before, after: entry.before, operations: [] };
        break work;
      }
      const policy = proposed?.policy ?? options.policy;
      const isComparable = views?.has(entry.id) ?? false;
      const subjectPlan = subjectPlans.get(entry.id);
      const reference = reportByCapture.get(entry.captureIdentity);
      const planned = reference?.outlier ? reference : planToneCorrection(entry.before, policy, entry.backdrop ?? undefined);
      const paperPlan = isComparable && backdropPolicy ? planToneCorrection(entry.before, {
        ...options.policy,
        allowed: { ...options.policy.allowed, contrast: false, shadowsHighlights: false, vibrance: false },
      }, entry.backdrop) : null;
      const masked: MaskedToneRegion[] = [];
      if (isComparable && (subjectPlan?.operations.length || paperPlan?.operations.length)) {
        const matte = trustedMatte(source);
        if (matte && subjectPlan?.operations.length) masked.push({ id: 'subject', operations: subjectPlan.operations, mask: matte.alpha });
        if (matte && !source.alphaInput && paperPlan?.operations.length) {
          const paper = Uint8Array.from(matte.alpha, (alpha, i) => alpha === 0 && (!matte.sweep || matte.sweep.cleanSweep[i]) ? 255 : 0);
          if (paper.some(alpha => alpha > 0)) masked.push({ id: 'backdrop', operations: paperPlan.operations, mask: paper });
        }
      }
      const operations = light ? light.operations : isComparable ? [] : planned.operations;
      const rendered = await renderer.render(source, operations, true, policy.target.backdrop?.region, masked);
      if (!rendered.rgba) throw new Error('Renderer did not return pixels');
      if (light && countWhite(rendered.rgba) / (source.width * source.height) > (entry.white ?? 0) + Math.max(MOST_NEW_WHITE, usualWhite)) {
        await writeFile(join(destination, entry.id), bytes, { flag: 'wx' });
        result = { ...result, status: 'look', held: false, change: 'copied', look: 'would-wash-out', copy: entry.id, before: entry.before, after: entry.before, operations: [], refused: operations };
        break work;
      }
      const png = encodeRgba8Png({ data: rendered.rgba, width: source.width, height: source.height });
      const document = catalogueToneDocument(source.width, source.height, operations, masked);
      const archive = await createGimpshopArchive({ document, viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => ({ data: source.rgba, width: source.width, height: source.height }),
        readMaskPixels: layer => {
          const mask = masked.find(region => region.id === layer.id)?.mask;
          if (!mask) return null;
          const data = new Uint8Array(mask.length * 4);
          for (let i = 0; i < mask.length; i++) {
            const value = mask[i]!, p = i * 4;
            data[p] = data[p + 1] = data[p + 2] = value;
            data[p + 3] = 255;
          }
          return { data, width: source.width, height: source.height };
        },
        encodePixels: async pixels => encodeRgba8Png(pixels) });
      const files = unzipSync(archive);
      const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']!)) as Record<string, unknown>;
      manifest.savedAt = '1980-01-01T00:00:00.000Z';
      files['manifest.json'] = new TextEncoder().encode(JSON.stringify(manifest));
      const deterministic = zipSync(files, { level: 6, mtime: new Date(1980, 0, 1) });
      const pngName = `${entry.id}.png`, projectName = `${entry.id}${PROJECT_FILE_EXTENSION}`;
      await writeFile(join(destination, pngName), png, { flag: 'wx' }); await writeFile(join(destination, projectName), deterministic, { flag: 'wx' });
      const held = light ? false : isComparable ? Boolean(subjectPlan?.held || paperPlan?.held) : planned.held;
      result = { ...result, status: held ? 'held' : light?.look ? 'look' : 'ok', held, ...(light ? { change: 'corrected', look: light.look } : {}), png: pngName, pngSha256: hash(png), project: projectName, projectSha256: hash(deterministic), before: entry.before, after: rendered.statistics, backdropBefore: planned.backdropBefore, backdropAfter: rendered.backdropStatistics, operations, ...(light ? {} : { skipped: planned.skipped, uncertain: planned.uncertain, outlier: reference?.outlier ?? false }) };
      if (isComparable) {
        if (masked.some(region => region.id === 'subject')) subjectCorrections++;
        result = { ...result, comparableView: effectiveComparableView(views?.get(entry.id), entry.approval), subjectBefore: entry.subject ?? null,
          policy: options.policy, subjectPolicy: subjectPlan?.policy ?? null,
          regionalOperations: masked.map(({ id, operations }) => ({ id, operations })),
          skipped: subjectPlan?.skipped ?? [{ correction: 'exposure', reason: 'no-comparable-view-peer' }],
          ...(paperPlan ? { backdropSkipped: paperPlan.skipped } : {}),
          uncertain: Boolean(subjectPlan?.uncertain || paperPlan?.uncertain), outlier: subjectPlan?.outlier ?? false };
      }
    } catch (error) { result = { ...result, status: 'error', error: error instanceof Error ? error.message : String(error) }; }
    if (entry.approval) result = { ...result, comparableViewApproval: entry.approval,
      comparableViewReason: approvalReason(entry.approval) };
    result.elapsedMs = Math.round((entry.elapsedMs + performance.now() - start) * 1000) / 1000;
    result.providerCalls = 0; result.spend = 0;
    await writeFile(join(destination, `${entry.id}.report.json`), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    results.push(result);
  }
  // What became of each photo, short enough to read on the screen.
  const photos = (results as { source: string; status: string; change?: string; look?: string | null; copy?: string; png?: string; error?: string }[])
    .map(({ source, status, change, look, copy, png, error }) => ({ source, status, ...(change ? { change, file: copy ?? png } : {}), ...(look ? { look } : {}), ...(error ? { error } : {}) }));
  const summary = { count: results.length, succeeded: results.filter(r => (r as { status: string }).status === 'ok').length, ...(lights ? { look: results.filter(r => (r as { status: string }).status === 'look').length } : {}), held: results.filter(r => (r as { status: string }).status === 'held').length, failed: results.filter(r => (r as { status: string }).status === 'error').length, policy: proposed?.policy ?? options.policy, mixedLighting: proposed?.mixedLighting ?? false, ...(options.cohere ? { toneReferences: toneReferenceCounts(entries, references) } : {}), providerCalls: 0, spend: 0, ...(views ? { comparableViews: { eligiblePairs, subjectCorrections } } : {}), ...(lights ? { photos } : {}), results };
  await writeFile(join(destination, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
  return summary;
}
