import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { createBrandMarkLearner, downscaleForBrandMarkLearning, type BrandMarkSet } from '@/lib/marketplace/brandMarks';
import { isRecord } from '@/lib/guards';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { distinctToneCaptures, mixedToneGroups, subjectToneGroup, TONE_KEPT_FOLDER_UNVERIFIED, toneReferenceCounts } from '@/lib/marketplace/toneMatch';
import { decodeSource, startBrowserColorDecoder, type DecodeResult } from '../marketplaceBatch/decode';
import { isCatalogueSourceFileName } from './catalogueFolderInput';
import { decodeSourceSrgbOrRaw } from './rawSource';
import { CONSISTENCY_MARK_POLICY, detectConsistencyMarks, isConsistencyMarkReason, pasteConsistencyMarks, planConsistencyMarks, prepareConsistencyMarks, type ConsistencyMarkEvidence } from './consistencyMarks';
import { CONSISTENCY_CLEAN_SOURCE_SUFFIX, CONSISTENCY_ENLARGEMENT_MAX, CONSISTENCY_PHOTO_RULES, consistencyBackdropTarget, keepToneTarget, correct, cutout, findings, measure, needsPerson, setTarget, summarizeMeasurements, thumbnail, validatePolicy, type ConsistencyPolicy, type Finding, type Measurement, type SetTarget } from './consistency';
import { DAMAGE_CHECK_REVISION, findFixDamage, fixFindings, fixVerdict } from './fixVerdict';
import type { PhotoDamage, PhotoVerdict } from './photoDamage';
import { countNewClipping, planAnchorToneMatch, productToneGroup, type AnchorToneAdjustment, type ToneAnchorEvidence, type ToneScope, type ToneTarget } from './toneMatch';
import { hardwareToneReceipt, isAnchorEvidence, measureHardwareTone, NO_HARDWARE_EVIDENCE, renderHardwareTone } from './hardwareTone';
import type { HeroSpecReport } from './heroSpec';
import { CatalogueUsageError, parseSpec, type PresentationSpec } from './spec';
import { canonical, decodedToneCaptureIdentity, isDecodedToneCaptureIdentity } from './identity';
import { consistencyAnswer, consistencyReasons, fixAnswer } from '../run/answers';
import { photoDigests, withRunRecord } from '../run/record';
import { replaceOutput } from '../run/replaced';
import { batchDigest, batchInput, batchJson, batchOutputRoot, batchRead, batchWrite, refuseHeldOutPath, type BatchJournal, type BatchRow } from './batchJournal';
import { withContinuedBatch, type BatchContinueOptions, type BatchRun } from './batchContinue';
import { directory } from './storage';
import { consistencyWorkerBytes, largestPhotoPixels, machineWorkerCount, readMachine } from './machineWorkers';
import { PersistentPhotoWorker, superviseBatch, WorkerLosses } from './batchSupervisor';
import { writeBatchTriage, type TriagePhoto } from './batchTriage';
import { approvalReason, COMPARABLE_VIEW_SCHEMA, effectiveComparableView, isComparableViewApproval, isComparableViewKey,
  readComparableViews, recheckComparableView, verifyComparableView, type ComparableViewApproval } from './comparableViews';

const SCHEMA = 'catalogue-consistency-v1';
const KEEP_TONE_CONFLICT = '--keep-tone cannot be combined with --tone-anchors=hardware or --tone-scope=whole-set';
const HARDWARE_CLIPPING_ERROR = 'Hardware tone introduced clipping';
/** The most workers `--concurrency` takes. */
const MAX_WORKERS = 16;
async function automaticWorkers(input: string, rows: readonly { path: string }[]): Promise<number> {
  const largest = await largestPhotoPixels(rows.map(({ path }) => join(input, path)));
  const count = machineWorkerCount(await readMachine(), consistencyWorkerBytes(largest), Math.max(1, Math.min(MAX_WORKERS, rows.length)));
  console.error(`Photos at a time: ${count}, sized from this machine. --concurrency N sets it.`);
  return count;
}
// Keep run-dependent timings and process memory in the journal and performance sidecar.
const localTriage = { providerRequests: 0, providerSpend: 0, omitHostPeakRss: true };
export const COVERAGE = [
  'catalogue:prepare already conducts marketplace separation, exact sizes, optional marks, source hashes, resume, exceptions and candidate set geometry/background summaries.',
  'marketplace:batch already supplies PNG/JPEG decoding with orientation, alpha/plain-background cutouts, linear-light resampling, marketplace QC and contact sheets.',
  'catalogue:tone already applies explicit local tone policies through native WebGL and retains editable projects. This report adds source-set measurements and bounded inferred tone matching; its PNG candidates are flattened exports.',
];
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const inside = (root: string, path: string) => { const rel = relative(root, path); return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)); };
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const escapeHtml = (value: unknown) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
export type ConsistencyInputFormats = 'png-jpeg' | 'webp' | 'all';
export interface ConsistencySkippedFile {
  readonly path: string;
  readonly reason: 'unsupported-format' | 'not-an-image';
}
export interface ConsistencyScan {
  readonly files: { path: string; product: string }[];
  readonly skipped: ConsistencySkippedFile[];
}
const CONSISTENCY_PHOTO_LIKE = /\.(png|jpe?g|jpe|webp|gif|bmp|avif|tiff?|heic|heif|hif|jxl|dng|raw|cr2|cr3|crw|nef|nrw|arw|srf|sr2|orf|rw2|raf|pef|srw|3fr|iiq|erf|kdc|mrw|x3f|psd)$/iu;
function matchesInputFormats(name: string, formats: ConsistencyInputFormats): boolean {
  if (formats === 'all') return isCatalogueSourceFileName(name);
  if (formats === 'webp') return /\.(png|jpe?g|webp)$/iu.test(extname(name));
  return /\.(png|jpe?g)$/iu.test(extname(name));
}
interface SourceRow { path: string; product: string; comparableView?: string | null; comparableViewApproval?: ComparableViewApproval; sha256: string; captureIdentity?: string; measurement: Measurement | null; error: string | null; preview: string | null; anchorEvidence?: ToneAnchorEvidence; anchorAdjustment?: AnchorToneAdjustment }
interface Report { schema: typeof SCHEMA; input: string; policy: ConsistencyPolicy; inputFormats?: 'webp' | 'all'; hero?: HeroSpecReport; spec?: PresentationSpec; toneScope?: ToneScope; keepTone?: true; backdropTarget?: ToneTarget | null; localOnly: true; providerRequests: 0; coverage: string[]; toneAnchors?: ReturnType<typeof hardwareToneReceipt>; comparableViewsSchema?: typeof COMPARABLE_VIEW_SCHEMA; rows: (SourceRow & { flags: ReturnType<typeof findings> })[]; sets: Record<string, SetTarget>; setMeasurements: Record<string, ReturnType<typeof summarizeMeasurements> & { flaggedImages: number; flags: number; outlierPaths: string[] }> }
interface Cost { path: string; wallMs: number; processWallMs: number; peakRssMiB: number; anchorAnalysisMs?: number }
interface Work { markSet?: BrandMarkSet; markLearning?: { policy: string; decoded: number; identity: string | null }; source: string; expectedHash?: string; out: string; id: string; target?: SetTarget; backdropTarget?: ToneTarget | null; policy: ConsistencyPolicy; spec?: PresentationSpec; keepTone?: true; measureCapture?: true; measureAnchors?: boolean; anchorAdjustment?: AnchorToneAdjustment }
type Correction = ReturnType<typeof correct>;
interface WorkResult { damage?: PhotoDamage[]; marks?: ConsistencyMarkEvidence[]; sha256: string; captureIdentity?: string; measurement: Measurement; preview: string; output: string | null; outputSha256: string | null; after: Measurement | null; operations: Correction['operations'] | null; status: Correction['status']; grades: Correction['grades'] | null; withheld: string[]; anchorEvidence?: ToneAnchorEvidence; newClippedPixels?: number; wallMs: number; peakRssMiB: number; anchorAnalysisMs?: number }
type WorkerResult = { result: WorkResult; files: { path: string; bytes: Uint8Array }[] };
export async function worker(work: Work): Promise<WorkerResult> {
  const start = performance.now(), bytes = await batchRead(work.source), sha256 = hash(bytes);
  if (work.expectedHash && sha256 !== work.expectedHash) throw new Error('Source hash changed since report');
  const decoded = await decodeSourceSrgbOrRaw(bytes);
  if (!decoded.ok) throw new Error(decoded.reason);
  const source = decoded.source, matte = cutout(source);
  const includeGroundline = work.spec?.framing.baseline !== undefined;
  const measurement = measure(source, matte, includeGroundline);
  const detectedMarks = work.target || work.anchorAdjustment ? detectConsistencyMarks(source, work.markSet) : [];
  let marks: ConsistencyMarkEvidence[] | undefined, damage: PhotoDamage[] = [];
  const preview = 'previews/' + work.id + '-before.png';
  const scale = Math.min(240 / source.width, 180 / source.height, 1);
  const files = [{ path: preview, bytes: encodeRgba8Png({ width: Math.max(1, Math.round(source.width * scale)),
    height: Math.max(1, Math.round(source.height * scale)), data: thumbnail(source) }) }];
  let output: string | null = null, outputSha256: string | null = null, after: Measurement | null = null;
  let operations: Correction['operations'] | null = null, withheld: string[] = [];
  let status: Correction['status'] = 'skipped', grades: Correction['grades'] | null = null;
  const anchorStart = performance.now();
  const anchorEvidence = work.measureAnchors ? measureHardwareTone(source, matte, measurement) : undefined;
  const anchorAnalysisMs = anchorEvidence ? performance.now() - anchorStart : undefined;
  let newClippedPixels: number | undefined;
  if (work.anchorAdjustment) {
    const adjustment = work.anchorAdjustment;
    let rgba = renderHardwareTone(source, matte, measurement, adjustment);
    if (detectedMarks.length) {
      const prepared = prepareConsistencyMarks(source, matte.alpha, detectedMarks, matte.sweep?.closedSubject, matte.usable, matte.sweep?.rawSubject);
      const placed = planConsistencyMarks(prepared, { scale: 1, translateX: 0, translateY: 0, canvas: source, mode: 'centre',
        placedBox: { left: 0, top: 0, right: source.width, bottom: source.height } }, true);
      if (placed) { rgba = rgba.slice(); pasteConsistencyMarks(rgba, source.width, prepared); }
      marks = prepared.evidence;
      for (const mark of marks) if (mark.reason && !withheld.includes(mark.reason)) withheld.push(mark.reason);
    }
    newClippedPixels = countNewClipping(source.rgba, rgba);
    if (newClippedPixels) throw new Error(HARDWARE_CLIPPING_ERROR);
    output = 'images/' + work.id + '.png';
    const encoded = encodeRgba8Png({ width: source.width, height: source.height, data: rgba });
    outputSha256 = hash(encoded);
    files.push({ path: output, bytes: encoded });
    const targetBoxes = marks?.length && marks.every(mark => mark.applied) ? marks.map(mark => mark.targetBox!) : [];
    after = rgba === source.rgba && !targetBoxes.length ? measurement : measure({ ...source, rgba }, matte, includeGroundline, targetBoxes);
    status = adjustment.abstainReason || withheld.length ? 'corrected-partly' : 'corrected-fully';
    if (adjustment.abstainReason) withheld.push(adjustment.abstainReason);
  } else if (work.target) {
    const result = correct(source, work.target, work.policy, matte, measurement, work.backdropTarget, work.spec, detectedMarks, work.keepTone);
    marks = result.marks;
    operations = result.operations; withheld = result.withheld; status = result.status; grades = result.grades;
    if (result.image) {
      damage = findFixDamage(source, result, marks);
      output = 'images/' + work.id + '.png';
      const encoded = encodeRgba8Png({ ...result.image.size, data: result.image.rgba });
      outputSha256 = hash(encoded);
      files.push({ path: output, bytes: encoded });
      const back = decodeSource(encoded);
      if (!back.ok) throw new Error(back.reason);
      const targetBoxes = marks?.length && marks.every(mark => mark.applied) ? marks.map(mark => mark.targetBox!) : [];
      after = result.operations.mode === 'cutout'
        ? measure(back.source, { alpha: Uint8Array.from(result.image.alpha, v => Math.round(v * 255)), foreground: back.source.rgba, route: 'rendered-output-matte', reasons: [], usable: true }, includeGroundline, targetBoxes)
        : result.analysisAlpha
          ? measure(back.source, { alpha: result.analysisAlpha, foreground: back.source.rgba, route: 'plain-background-field', reasons: [], usable: false, boundsUsable: true, sweep: null }, includeGroundline, targetBoxes)
          : measure(back.source, undefined, includeGroundline, targetBoxes);
    }
  }
  return { files, result: { ...(damage.length ? { damage } : {}), ...(marks ? { marks } : {}), sha256, ...(work.measureCapture ? { captureIdentity: decodedToneCaptureIdentity(source) } : {}), measurement, preview, output, outputSha256, after, operations, status, grades, withheld, ...(anchorEvidence ? { anchorEvidence, anchorAnalysisMs } : {}), ...(newClippedPixels === undefined ? {} : { newClippedPixels }), wallMs: performance.now() - start, peakRssMiB: process.resourceUsage().maxRSS / 1024 } };
}
export async function scanConsistencySources(
  root: string,
  scope?: ToneScope,
  inputFormats: ConsistencyInputFormats = 'png-jpeg',
): Promise<ConsistencyScan> {
  const files: { path: string; product: string }[] = [];
  const skipped: ConsistencySkippedFile[] = [];
  async function walk(directory: string) {
    const entries = (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isSymbolicLink()) throw new Error('Input symlinks are refused: ' + entry.name);
      const path = refuseHeldOutPath(join(directory, entry.name));
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) {
        const rel = relative(root, path);
        if (matchesInputFormats(entry.name, inputFormats)) {
          const parent = relative(root, dirname(path));
          const product = scope === 'product-groups'
            ? productToneGroup(rel.split(sep).join('/')) ?? 'photo:' + rel
            : scope === 'whole-set' ? 'whole-set' : parent || 'root';
          files.push({ path: rel, product });
        } else {
          skipped.push({ path: rel, reason: CONSISTENCY_PHOTO_LIKE.test(entry.name) ? 'unsupported-format' : 'not-an-image' });
        }
      }
    }
  }
  await walk(root);
  return { files, skipped };
}

async function sources(
  root: string,
  scope?: ToneScope,
  inputFormats: ConsistencyInputFormats = 'png-jpeg',
): Promise<{ path: string; product: string }[]> {
  const { files } = await scanConsistencySources(root, scope, inputFormats);
  if (!files.length) {
    const message = inputFormats === 'all'
      ? 'No supported image files found (PNG, JPEG, WebP, HEIC, or DNG); group images in one directory per product'
      : inputFormats === 'webp'
        ? 'No PNG/JPEG/WebP files found; group images in one directory per product'
        : 'No PNG/JPEG files found; group images in one directory per product';
    throw new Error(message);
  }
  return files;
}
async function journalWork(journal: BatchJournal<WorkResult>, run: BatchRun, worker: PersistentPhotoWorker<Work, WorkerResult>, key: string, stage: string, work: Work) {
  const config = batchDigest({
    ...work, markSet: undefined, source: undefined, out: undefined, expectedHash: undefined,
    photoRules: CONSISTENCY_PHOTO_RULES,
    // Pre-ceiling candidates need a new size grade when Fix resumes.
    ...(work.target && !work.anchorAdjustment ? { sizeGradeEnlargementMax: CONSISTENCY_ENLARGEMENT_MAX, damageCheck: DAMAGE_CHECK_REVISION } : {}),
  });
  const retriesBefore = worker.retryCount;
  let reused = true;
  const row: BatchRow<WorkResult> = await journal.run(key, work.expectedHash ?? null, config, stage, async () => {
    reused = false;
    const { result, files } = await worker.request(work, key).catch((error: unknown) => {
      // The worker sends error text over IPC. Restore the fatal classification before journaling.
      if (work.anchorAdjustment && error instanceof Error && error.message === HARDWARE_CLIPPING_ERROR) {
        throw new CatalogueUsageError(HARDWARE_CLIPPING_ERROR);
      }
      throw error;
    });
    const outputs = [];
    for (const { path, bytes } of files) {
      // The previews are part of the report; only a picture is the person's to keep.
      await (path.startsWith('images/') ? replaceOutput(work.out, path, bytes, (file, digest) => journal.maker(file, digest) ?? key) : batchWrite(work.out, path, bytes));
      outputs.push({ path, sha256: hash(bytes) });
    }
    return { result, outputs, status: !work.target || result.status === 'corrected-fully' ? 'completed' : 'abstained', reason: result.withheld.join('; ') || null };
  }, !run.fresh);
  run.record(key, { reused, retries: worker.retryCount - retriesBefore, failed: row.result ? null : row.reason ?? 'Image worker failed' });
  return row;
}

// The original CLI prefixes a child error and wraps it in an Error in the host.
function legacyWorkerError(reason: string | null) { return 'Error: Error: ' + (reason ?? 'Image worker failed'); }

function photoNumbers(journal: BatchJournal<WorkResult>, paths: string[]): Map<string, string> {
  const numbers = new Map([...journal.rows()].flatMap(row => {
    const number = row.result && /^previews\/(\d+)-before\.png$/u.exec(row.result.preview)?.[1];
    return number ? [[row.key, number] as const] : [];
  }));
  const used = new Set(numbers.values());
  let next = 0;
  for (const path of paths) {
    if (numbers.has(path)) continue;
    let id: string;
    do { id = String(next++).padStart(6, '0'); } while (used.has(id));
    numbers.set(path, id);
    used.add(id);
  }
  return numbers;
}

function backgroundMatches(result: WorkResult, spec?: PresentationSpec): boolean {
  return spec ? result.operations?.background === spec.background : result.grades?.background.applied === true;
}

function hasUnverifiedView(row: SourceRow): boolean {
  return row.comparableViewApproval !== undefined && row.comparableViewApproval.status !== 'verified';
}

function countUnverifiedFolders(sets: Report['sets']): number {
  return Object.values(sets).filter(set => set.exposureReason === TONE_KEPT_FOLDER_UNVERIFIED).length;
}

function rowNeedsReview(row: SourceRow, result: WorkResult, afterFlags: readonly Finding[], report: Report): boolean {
  if (hasUnverifiedView(row) || result.withheld.some(isConsistencyMarkReason)) return true;
  if (report.toneAnchors) return Boolean(row.anchorAdjustment?.abstainReason || row.anchorAdjustment?.conflictFlags.length);
  return !result.grades?.background.applied || !backgroundMatches(result, report.spec)
    || !result.grades?.framing.applied || !result.grades?.size.applied
    || result.withheld.some(needsPerson) || afterFlags.some(needsPerson);
}

/** Measurements that only say light or color could not be compared come after those that found something. */
const decidingFirst = (flags: readonly Finding[]): readonly Finding[] => [...flags.filter(needsPerson), ...flags.filter(flag => !needsPerson(flag))];

function contactSheet(report: Report, results?: Map<string, WorkResult>, answers?: readonly ReturnType<typeof fixVerdict>[], failures = new Map<string, string>()): string {
  const { targets } = comparableTargets(report.rows, report.sets);
  const figures = (row: Report['rows'][number], result?: WorkResult) => {
    const before = result?.preview ?? (results ? null : row.preview);
    return (before ? `<figure><img alt="Before" src="${escapeHtml(before)}"><figcaption>Before</figcaption></figure>` : '')
      + (result?.output ? `<figure><a href="${escapeHtml(result.output)}"><img alt="After" src="${escapeHtml(result.output)}"></a><figcaption>After — open full size</figcaption></figure>` : '');
  };
  const articles = report.rows.map((row, index) => {
    const answer = answers?.[index];
    const result = results?.get(row.path);
    const flagText = row.error ?? (row.flags.map(f => f.reason ?? `${f.metric}: ${JSON.stringify(f.measured)} → ${JSON.stringify(f.target)} (tolerance ${f.tolerance})`).join('; ') || 'No numeric flags');
    const withheld = results ? `<p>${escapeHtml(result?.status ?? 'skipped')}: ${escapeHtml(result?.operations?.mode ?? (result?.output && row.anchorAdjustment ? 'native tone' : 'no output'))}</p><p>${escapeHtml(result?.withheld.join('; ') || (result ? 'All corrections available' : failures.get(row.path) ?? row.error ?? 'worker failed'))}</p>` : '';
    const anchor = row.anchorAdjustment;
    const viewReason = approvalReason(row.comparableViewApproval);
    const badge = anchor ? '<p>' + escapeHtml(anchor.abstained ? 'Abstained — ' + anchor.abstainReason
      : 'Anchored — ' + [...new Set([...anchor.expSources, ...anchor.wbSource])].join(', ')) + '</p>' : '';
    return `<article><h2>${escapeHtml(row.product + ' / ' + row.path)}</h2>${answer ? `<p><strong>${answer.verdict.toUpperCase()}</strong> ${escapeHtml(answer.reason ?? '')}</p>` : ''}${figures(row, result)}${badge}${withheld}${viewReason ? '<p>' + escapeHtml(viewReason) + '</p>' : ''}
<p>${escapeHtml(flagText)}</p><details><summary>Measured numbers and corrections</summary><pre>${escapeHtml(json({ comparableView: row.comparableView, before: row.measurement, setTarget: targets.get(row.path) ?? report.sets[row.product], after: result?.after, operations: result?.operations, confidence: result?.grades, withheld: result?.withheld }))}</pre></details></article>`;
  }).join('');
  const backgroundLabel = report.spec?.background ?? 'white';
  const summaryLine = results && report.toneAnchors
    ? `<p>Native candidates: ${[...results.values()].filter(row => row.output).length} / ${report.rows.length}.</p>`
    : results
    ? `<p>Candidates: ${[...results.values()].filter(r => r.output).length} / ${report.rows.length}; background normalized to ${backgroundLabel}: ${[...results.values()].filter(r => backgroundMatches(r, report.spec)).length} (${[...results.values()].filter(r => r.operations?.mode === 'cutout').length} exact cutout, ${[...results.values()].filter(r => r.operations?.mode === 'plain-background').length} shadow-preserving field); fully corrected: ${[...results.values()].filter(r => r.status === 'corrected-fully').length}; partly corrected: ${[...results.values()].filter(r => r.status === 'corrected-partly').length}.</p>`
    : '';
  const toneSummary = report.toneAnchors?.setConsistencySummary;
  const anchors = toneSummary ? `<p>Hardware tone preserves the source framing. Anchor colour spread (ΔE2000 P90)
${toneSummary.before.anchorDeP90.toFixed(2)} → ${toneSummary.after.anchorDeP90.toFixed(2)} (estimated).
${toneSummary.abstainedCount} abstained.</p>` : '';
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Catalogue consistency</title><style>
body{font:16px system-ui;margin:24px;color:#182226;background:#f1f3f5}
article{background:white;border:1px solid #ccd3db;padding:16px;margin:16px 0;border-radius:8px}
img{width:240px;height:180px;object-fit:contain;border:1px solid #ddd}
figure{display:inline-block;margin:8px}pre{white-space:pre-wrap;overflow-wrap:anywhere}
summary{cursor:pointer}h2{overflow-wrap:anywhere}</style>
<h1>Catalogue consistency</h1>
<p>Local candidates; inspect product edges, colour and detail before use. Zero network/model requests.
Numbers flag differences; they do not certify product identity or colour fidelity.</p>
${anchors || `<p>Targets: ${backgroundLabel}, ${report.policy.width} × ${report.policy.height} px, ${report.policy.margin * 100}% minimum margins.
Exposure uses comparable subject or full-frame medians; different views can legitimately differ. Neutral balance uses a pale background reference only. Certain edges use exact cutout replacement; plain pale sweeps flatten the background field while preserving contact shadows; textured or lifestyle images receive tone and size only. Each correction has its own confidence and reason.</p>`}
${report.hero?.warnings.length ? '<ul>' + report.hero.warnings.map(warning => '<li>' + escapeHtml(warning) + '</li>').join('') + '</ul>' : ''}${summaryLine}<h2>Existing coverage</h2><ul>${COVERAGE.map(s => `<li>${escapeHtml(s)}</li>`).join('')}</ul>
<details><summary>Product set measurements</summary><pre>${escapeHtml(json(report.setMeasurements ?? {}))}</pre></details>
${articles}${answers ? '<p>See manifest.json for original/output SHA-256 and all exceptions.</p>' : ''}</html>`;
}

function flagSeverity(flags: ReturnType<typeof findings>): number[] {
  const distance = (flag: ReturnType<typeof findings>[number]): number => {
    if (flag.measured === null || flag.target === null || !flag.tolerance) return 0;
    const measured = typeof flag.measured === 'number' ? [flag.measured] : flag.measured;
    const target = typeof flag.target === 'number' ? [flag.target] : flag.target;
    return Math.max(0, ...measured.map((value, index) => Math.abs(value - (target[index] ?? value)))) / flag.tolerance;
  };
  return [flags.length, Math.max(0, ...flags.map(distance))];
}

function anchorPlan(rows: readonly SourceRow[]) {
  return planAnchorToneMatch(rows.map(row => ({
    ...(row.anchorEvidence ?? NO_HARDWARE_EVIDENCE),
    id: row.path,
    captureIdentity: row.captureIdentity,
    productGroup: row.comparableView === undefined ? productToneGroup(row.path.split(sep).join('/')) : row.product,
    comparableView: row.comparableView,
  })));
}

function comparableTargets(rows: readonly SourceRow[], sets: Record<string, SetTarget>) {
  if (!rows.some(row => row.comparableView !== undefined)) return { targets: new Map<string, SetTarget>(), mixed: new Set<string>(), eligiblePairs: 0 };
  const samples = rows.map(row => ({ ...row, id: row.path, productGroup: row.product }));
  const mixed = mixedToneGroups(samples);
  const measuredSubject = (row: SourceRow) => {
    const measurement = row.measurement;
    return measurement?.exposureBasis === 'subject' && typeof measurement.exposure === 'number'
      && measurement.exposure >= -16 && measurement.exposure <= 0 ? measurement : null;
  };
  const groups = new Map<string, { id: string; captureIdentity?: string; measurement: Measurement }[]>();
  for (const row of samples) {
    if (!mixed.has(row.product)) continue;
    const key = subjectToneGroup(row, mixed);
    const measurement = measuredSubject(row);
    if (!key || !measurement) continue;
    const members = groups.get(key) ?? [];
    members.push({ id: row.id, captureIdentity: row.captureIdentity, measurement: { ...measurement, whiteBalance: null } });
    groups.set(key, members);
  }
  const viewTargets = new Map([...groups].map(([key, members]) => [key, setTarget(distinctToneCaptures(members).map(member => member.measurement))]));
  const targets = new Map<string, SetTarget>();
  const noPeer = setTarget([]);
  for (const row of samples) {
    if (!mixed.has(row.product)) continue;
    const key = subjectToneGroup(row, mixed);
    const target = (key && measuredSubject(row) ? viewTargets.get(key) : undefined) ?? noPeer;
    targets.set(row.path, target.images >= 2 ? { ...target, whiteBalance: sets[row.product]!.whiteBalance } : target);
  }
  const eligiblePairs = [...viewTargets.values()].reduce((pairs, target) => pairs + target.images * (target.images - 1) / 2, 0);
  return { targets, mixed, eligiblePairs };
}

function targetOptionsForProduct(product: string, scope?: ToneScope) {
  return scope === 'product-groups' && product.startsWith('folder:')
    ? { exposureEvidence: 'required' as const }
    : undefined;
}

export async function dryRunReportCatalogue(
  inputPath: string,
  outPath: string,
  policy: ConsistencyPolicy,
  toneScope: ToneScope = 'product-groups',
  hardware = false,
  comparableViewsPath?: string,
  presentation?: { source: string; spec: PresentationSpec; evidence: HeroSpecReport },
  inputFormats: ConsistencyInputFormats = 'png-jpeg',
) {
  validatePolicy(policy, !!presentation);
  if (hardware && toneScope === 'whole-set') throw new Error('Hardware anchors cannot be combined with whole-set tone');
  if (comparableViewsPath && toneScope === 'whole-set') throw new Error('Comparable views cannot be combined with whole-set tone');
  const input = await batchInput(inputPath);
  const { files, skipped } = await scanConsistencySources(input, toneScope, inputFormats);
  if (comparableViewsPath && files.length) {
    await readComparableViews(comparableViewsPath,
      files.map(file => ({ path: file.path.split(sep).join('/'), productGroup: file.product })));
  }
  const out = await batchOutputRoot(outPath, input);
  if (presentation && inside(out, presentation.source)) throw new Error('Output must be separate from the hero');
  return {
    dryRun: true as const,
    mode: 'report' as const,
    input,
    out,
    formats: inputFormats,
    images: files.length,
    sets: new Set(files.map(file => file.product)).size,
    files,
    skippedCount: skipped.length,
    skippedByReason: {
      'unsupported-format': skipped.filter(item => item.reason === 'unsupported-format').length,
      'not-an-image': skipped.filter(item => item.reason === 'not-an-image').length,
    },
    skipped,
  };
}

export async function reportCatalogue(inputPath: string, outPath: string, policy: ConsistencyPolicy, toneScope: ToneScope = 'product-groups', hardware = false, resume = false, comparableViewsPath?: string,
  presentation?: { source: string; spec: PresentationSpec; evidence: HeroSpecReport }, requestedWorkers?: number,
  inputFormats: ConsistencyInputFormats = 'png-jpeg', continuing: Omit<BatchContinueOptions, 'resume'> = {}, keepTone = false) {
  validatePolicy(policy, !!presentation);
  if (keepTone && (hardware || toneScope === 'whole-set')) throw new Error(KEEP_TONE_CONFLICT);
  if (hardware && toneScope === 'whole-set') throw new Error('Hardware anchors cannot be combined with whole-set tone');
  if (comparableViewsPath && toneScope === 'whole-set') throw new Error('Comparable views cannot be combined with whole-set tone');
  const input = await batchInput(inputPath), files = await sources(input, toneScope, inputFormats);
  const viewFile = comparableViewsPath ? await readComparableViews(comparableViewsPath,
    files.map(file => ({ path: file.path.split(sep).join('/'), productGroup: file.product }))) : null;
  const views = viewFile?.labels;
  const out = await batchOutputRoot(outPath, input);
  if (presentation && inside(out, presentation.source)) throw new Error('Output must be separate from the hero');
  const settings = {
    '--width': policy.width, '--height': policy.height, '--margin': policy.margin, '--tone-scope': toneScope,
    '--tone-anchors': hardware ? 'hardware' : 'off', '--keep-tone': keepTone,
    '--hero contents': presentation ? batchDigest({ spec: presentation.spec, evidence: presentation.evidence }) : null,
    '--comparable-views contents': comparableViewsPath ? hash(await batchRead(comparableViewsPath)) : null,
  };
  return withContinuedBatch<WorkResult, { images: number; sets: number; flags: number; errors: number; unverifiedViews: number; unverifiedFolders: number; out: string; comparableViews?: { eligiblePairs: number } }>(
    out, { stage: 'consistency-measure-v1', input }, settings, { ...continuing, resume }, async (journal, run) => withRunRecord(out, {
      tool: 'catalogue:consistency', version: CONSISTENCY_PHOTO_RULES, kind: 'check', settings, input, details: ['report.json', 'triage.html'],
      photos: await photoDigests(files.map(({ path }) => ({ key: path, path: join(input, path) }))),
    }, async recorder => {
    const losses = new WorkerLosses(), concurrency = requestedWorkers ?? await automaticWorkers(input, files);
    const workers = Array.from({ length: Math.min(concurrency, files.length) }, () => new PersistentPhotoWorker<Work, WorkerResult>('consistency', undefined, undefined, losses));
    try {
      await directory(join(out, 'previews'));
      await directory(join(out, 'images'));
      const numbers = photoNumbers(journal, files.map(file => file.path));
      const rows: SourceRow[] = [], costs: Cost[] = [];
      const receipts = await superviseBatch(files, concurrency, async (item, _, slot) => {
        const label = views?.get(item.path.split(sep).join('/'));
        const source = join(input, item.path), start = performance.now();
        const digest = await batchRead(source).then(hash, () => null);
        const row = await journalWork(journal, run, workers[slot]!, item.path, 'measure', { source, expectedHash: digest ?? undefined, out, id: numbers.get(item.path)!, policy, ...(presentation ? { spec: presentation.spec } : {}), measureCapture: true, ...(hardware ? { measureAnchors: true } : {}) });
        return { item, label, digest, row, processWallMs: performance.now() - start };
      });
      for (const { item, label, digest, row, processWallMs } of receipts) {
        const result = row.result;
        const approval = verifyComparableView(label, result?.sha256 ?? digest);
        const file = label === undefined ? item : { ...item, comparableView: effectiveComparableView(label, approval),
          ...(approval ? { comparableViewApproval: approval } : {}) };
        if (result) {
          rows.push({ ...file, sha256: result.sha256, captureIdentity: result.captureIdentity, measurement: result.measurement, error: null, preview: result.preview, ...(result.anchorEvidence ? { anchorEvidence: result.anchorEvidence } : {}) });
          costs.push({ path: file.path, wallMs: result.wallMs, processWallMs, peakRssMiB: result.peakRssMiB,
            ...(result.anchorAnalysisMs === undefined ? {} : { anchorAnalysisMs: result.anchorAnalysisMs }) });
        } else rows.push({ ...file, sha256: digest ?? '', measurement: null, error: legacyWorkerError(row.reason), preview: null });
      }
      for (const row of rows) {
        if (row.comparableViewApproval?.status !== 'verified') continue;
        const current = await batchRead(join(input, row.path)).then(hash, () => null);
        row.comparableViewApproval = recheckComparableView(row.comparableViewApproval, current);
        if (row.comparableViewApproval.status === 'verified') continue;
        row.comparableView = null;
        row.measurement = null;
        row.captureIdentity = undefined;
        row.anchorEvidence = undefined;
        row.error = approvalReason(row.comparableViewApproval)!;
      }
      const captures = rows.map(row => ({ ...row, id: row.path }));
      const measured = captures.flatMap(row => row.measurement ? [{ ...row, measurement: row.measurement }] : []);
      const sets: Record<string, SetTarget> = Object.fromEntries([...new Set(rows.map(r => r.product))].map(product => [product,
        setTarget(distinctToneCaptures(measured.filter(row => row.product === product)).map(row => row.measurement),
          toneScope, targetOptionsForProduct(product, toneScope))]));
      const { targets, mixed, eligiblePairs } = comparableTargets(rows, sets);
      for (const product of mixed) sets[product] = { ...sets[product]!, exposure: null };
      if (keepTone) {
        for (const product of Object.keys(sets)) sets[product] = keepToneTarget(sets[product]!);
        for (const [path, target] of targets) targets.set(path, keepToneTarget(target));
      }
      const backdropTarget = !keepTone && !hardware && toneScope === 'product-groups'
        ? consistencyBackdropTarget(distinctToneCaptures(measured).map(row => row.measurement)) : null;
      const comparable = measured.filter(({ measurement }) => (measurement.exposure !== null && (toneScope === 'whole-set' || measurement.exposureBasis !== 'frame'))
        || (measurement.whiteBalance && (toneScope === 'whole-set' || !measurement.clippedBackdrop)));
      const anchors = hardware ? anchorPlan(rows) : null;
      const toneReferences = anchors?.toneReferences ?? toneReferenceCounts(captures, comparable);
      const bindCaptures = (hardware || views) && toneReferences.captureCount < toneReferences.rowCount;
      const report: Report = { schema: SCHEMA, input, policy, toneScope, ...(keepTone ? { keepTone } : {}), backdropTarget,
        ...(inputFormats !== 'png-jpeg' ? { inputFormats } : {}),
        ...(presentation ? { spec: presentation.spec, hero: presentation.evidence } : {}),
        ...(viewFile?.schema ? { comparableViewsSchema: viewFile.schema } : {}),
        localOnly: true, providerRequests: 0, coverage: COVERAGE, sets, setMeasurements: {},
        rows: rows.map(({ captureIdentity, ...row }) => ({ ...row, ...(bindCaptures && captureIdentity ? { captureIdentity } : {}),
          flags: row.measurement && !hardware ? findings(row.measurement, targets.get(row.path) ?? sets[row.product]!, policy, presentation?.spec) : [] })) };
      const pairs = anchors?.eligibleComparablePairs ?? eligiblePairs;
      if (anchors) {
        report.toneAnchors = hardwareToneReceipt(anchors);
        for (const row of report.rows) {
          row.anchorEvidence ??= NO_HARDWARE_EVIDENCE;
          row.anchorAdjustment = anchors.adjustments.get(row.path);
        }
      }
      report.setMeasurements = Object.fromEntries(Object.keys(sets).map(product => {
        const group = report.rows.filter(row => row.product === product);
        return [product, { ...summarizeMeasurements(group.flatMap(row => row.measurement ? [row.measurement] : [])), flaggedImages: group.filter(row => row.flags.length > 0).length, flags: group.reduce((n, row) => n + row.flags.length, 0), outlierPaths: group.filter(row => row.flags.length > 0).map(row => row.path) }];
      }));
      await batchJson(out, 'report.json', report);
      await batchJson(out, 'tone-references.json', toneReferences);
      await batchWrite(out, 'contact-sheet.html', contactSheet(report));
      const triage = report.rows.map((row): TriagePhoto => {
        const viewReason = approvalReason(row.comparableViewApproval);
        return {
          photo: row.path, before: join(input, row.path),
          status: row.error ? 'failed' : row.flags.length || viewReason ? 'review' : 'completed',
          stage: 'measure', action: row.error ? 'Measurement failed' : 'Measured the original',
          reasons: row.error ? [row.error] : [...(viewReason ? [viewReason] : []), ...decidingFirst(row.flags).map(flag => flag.reason ?? flag.metric)],
          severity: flagSeverity(row.flags),
        };
      });
      run.judge(triage);
      await writeBatchTriage(out, 'Catalogue Consistency', triage, localTriage);
      await batchJson(out, 'performance.json', { scope: 'Persistent local worker; wallMs covers image work, processWallMs includes IPC, peakRssMiB is the worker high-water mark', hostPeakRssMiB: process.resourceUsage().maxRSS / 1024, images: costs });
      for (const [index, row] of report.rows.entries()) {
        const { status, reasons } = triage[index]!;
        await recorder.photo({ key: row.path, sha256: row.sha256 || null, outputs: [], ms: receipts[index]!.row.durationMs,
          answer: consistencyAnswer(status, consistencyReasons(row.error, approvalReason(row.comparableViewApproval), decidingFirst(row.flags)), reasons, row.measurement) });
      }
      return { images: rows.length, sets: Object.keys(sets).length, flags: report.rows.reduce((n, r) => n + r.flags.length, 0),
        errors: rows.filter(row => row.error !== null).length,
        unverifiedViews: rows.filter(row => row.error === null && hasUnverifiedView(row)).length,
        unverifiedFolders: countUnverifiedFolders(sets), out, ...(views ? { comparableViews: { eligiblePairs: pairs } } : {}) };
    } finally {
      await Promise.all(workers.map(worker => worker.close()));
    }
  }));
}
function parseReport(value: unknown): Report {
  if (!isRecord(value) || value.schema !== SCHEMA || typeof value.input !== 'string' || !isRecord(value.policy) || !Array.isArray(value.rows) || !isRecord(value.sets)) throw new Error('Invalid consistency report');
  if (value.toneScope !== undefined && value.toneScope !== 'product-groups' && value.toneScope !== 'whole-set') throw new Error('Invalid tone scope');
  if (value.inputFormats !== undefined && value.inputFormats !== 'webp' && value.inputFormats !== 'all') throw new Error('Invalid input formats');
  if (value.comparableViewsSchema !== undefined && (value.comparableViewsSchema !== COMPARABLE_VIEW_SCHEMA || value.toneScope !== 'product-groups')) {
    throw new Error('Invalid comparable views schema');
  }
  if (value.keepTone !== undefined && value.keepTone !== true) throw new Error('Invalid keep-tone setting');
  const backdrop = value.backdropTarget;
  if (backdrop != null && (!isRecord(backdrop) || typeof backdrop.targetLuminance !== 'number' || !(backdrop.targetLuminance > 0 && backdrop.targetLuminance <= 1)
    || !Number.isSafeInteger(backdrop.referenceCount) || Number(backdrop.referenceCount) < 2
    || !Array.isArray(backdrop.targetNeutralPoint) || backdrop.targetNeutralPoint.length !== 3
    || backdrop.targetNeutralPoint.some(gain => typeof gain !== 'number' || !(gain > 0 && gain <= 3)))) throw new Error('Invalid backdrop target');
  const policy = { width: Number(value.policy.width), height: Number(value.policy.height), margin: Number(value.policy.margin) };
  const spec = value.spec === undefined ? undefined : parseSpec(value.spec);
  validatePolicy(policy, !!spec);
  if (value.hero !== undefined && (!isRecord(value.hero) || !Array.isArray(value.hero.warnings)
    || value.hero.warnings.some(warning => typeof warning !== 'string'))) throw new Error('Invalid hero warnings');
  if (spec && (spec.sizes.length !== 1 || spec.sizes[0]?.width !== policy.width || spec.sizes[0]?.height !== policy.height
    || spec.framing.margin !== policy.margin || spec.mark !== null || (spec.shadow !== 'none' && spec.shadow !== 'rebuild'))) {
    throw new Error('Hero specification does not match the consistency target');
  }
  for (const row of value.rows) {
    if (!isRecord(row) || typeof row.path !== 'string' || !row.path || isAbsolute(row.path) || row.path.split(/[\\/]/u).includes('..') || typeof row.product !== 'string' || typeof row.sha256 !== 'string'
      || !(/^[a-f0-9]{64}$/u.test(row.sha256) || (value.comparableViewsSchema && row.sha256 === '' && typeof row.error === 'string'))) throw new Error('Invalid source row');
    if (row.captureIdentity !== undefined && !isDecodedToneCaptureIdentity(row.captureIdentity)) throw new Error('Invalid tone capture identity');
    if (row.comparableView !== undefined && (value.toneScope !== 'product-groups'
      || (row.comparableView !== null && !isComparableViewKey(row.comparableView)))) throw new Error('Invalid comparable view');
    const approval = row.comparableViewApproval;
    if (approval !== undefined && (!value.comparableViewsSchema || !isComparableViewApproval(approval, row.sha256)
      || row.comparableView !== (approval.status === 'verified' ? approval.view : null))) throw new Error('Invalid comparable view approval');
    if (value.comparableViewsSchema && typeof row.comparableView === 'string' && !approval) throw new Error('Missing comparable view approval');
    const target = value.sets[row.product];
    if (!isRecord(target) || !Number.isSafeInteger(target.images) || Number(target.images) < 0 || (target.exposure !== null && (typeof target.exposure !== 'number' || !Number.isFinite(target.exposure) || target.exposure < -16 || target.exposure > 0))) throw new Error('Invalid set target');
    if (target.exposureReason !== undefined && typeof target.exposureReason !== 'string') throw new Error('Invalid exposure reason');
    if (target.whiteBalance !== null && (!Array.isArray(target.whiteBalance) || target.whiteBalance.length !== 2 || target.whiteBalance.some(value => typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 2))) throw new Error('Invalid white balance target');
    if (target.frameExposure !== undefined && target.frameExposure !== null && (typeof target.frameExposure !== 'number' || !Number.isFinite(target.frameExposure) || target.frameExposure < -16 || target.frameExposure > 0)) throw new Error('Invalid frame exposure target');
    if (target.frameImages !== undefined && (!Number.isSafeInteger(target.frameImages) || Number(target.frameImages) < 0)) throw new Error('Invalid frame image count');
  }
  const report = { ...value, policy, ...(spec ? { spec } : {}) } as unknown as Report;
  if (value.toneAnchors !== undefined) {
    if (report.toneScope !== 'product-groups' || report.rows.some(row => !isAnchorEvidence(row.anchorEvidence))) {
      throw new Error('Invalid hardware tone evidence');
    }
    const plan = anchorPlan(report.rows);
    if (canonical(hardwareToneReceipt(plan)) !== canonical(value.toneAnchors) || report.rows.some(row =>
      canonical(plan.adjustments.get(row.path)) !== canonical(row.anchorAdjustment))) throw new Error('Invalid hardware tone plan');
  } else if (report.rows.some(row => row.anchorEvidence !== undefined || row.anchorAdjustment !== undefined)) {
    throw new Error('Missing hardware tone plan');
  }
  return report;
}
export async function learnConsistencyMarks(rows: readonly Pick<SourceRow, 'path' | 'sha256'>[], input: string) {
  const learner = createBrandMarkLearner({ maxEdge: null });
  let decoder = null as ReturnType<typeof startBrowserColorDecoder> | null;
  let decoded = 0;
  try {
    for (const row of rows) {
      const bytes = await batchRead(join(input, row.path));
      if (hash(bytes) !== row.sha256) throw new Error('Source hash changed since report');
      let result: DecodeResult;
      try { result = await decodeSourceSrgbOrRaw(bytes, () => decoder ??= startBrowserColorDecoder()); }
      catch { continue; }
      if (result.ok) { learner.add(downscaleForBrandMarkLearning(result.source)); decoded++; }
    }
    const markSet = decoded >= 3 ? learner.finish() : undefined;
    const identity = markSet ? hash(Buffer.from(JSON.stringify(markSet, (_key, value: unknown) =>
      value instanceof Uint8Array ? { bytesSha256: hash(value), length: value.length } : value))) : null;
    return { markSet, markLearning: { policy: CONSISTENCY_MARK_POLICY, decoded, identity } };
  } finally {
    const opened = decoder ? await decoder.catch(() => null) : null;
    if (opened) await opened.close();
  }
}

export async function dryRunFixCatalogue(reportPath: string, outPath: string) {
  const resolvedReport = await batchInput(reportPath);
  const reportBytes = await batchRead(reportPath);
  const report = parseReport(JSON.parse(reportBytes.toString('utf8')));
  const input = await batchInput(report.input);
  const inputFormats: ConsistencyInputFormats = report.inputFormats ?? 'png-jpeg';
  const { files, skipped } = await scanConsistencySources(input, report.toneScope, inputFormats);
  const available = new Map(files.map(file => [file.path, file.product]));
  if (new Set(report.rows.map(row => row.path)).size !== report.rows.length) throw new Error('Duplicate report source');
  const stale = new Set<string>();
  for (const row of report.rows) {
    const path = join(input, row.path);
    const resolved = await batchInput(path).catch(error => { if (!row.comparableViewApproval) throw error; return null; });
    if (resolved && !inside(input, resolved)) throw new Error('Source changed or escaped input: ' + row.path);
    const current = available.get(row.path) === row.product && resolved ? await batchRead(path).then(hash, () => null) : null;
    if (current === row.sha256) continue;
    if (!row.comparableViewApproval) throw new Error('Source changed or escaped input: ' + row.path);
    stale.add(row.path);
  }
  const out = await batchOutputRoot(outPath, input);
  if (inside(out, resolvedReport)) throw new Error('Output must be separate from the report');
  return {
    dryRun: true as const,
    mode: 'fix' as const,
    report: resolvedReport,
    input,
    out,
    formats: inputFormats,
    images: report.rows.length,
    staleCount: stale.size,
    files: report.rows.map(row => ({ path: row.path, product: row.product, stale: stale.has(row.path) })),
    skippedCount: skipped.length,
    skippedByReason: {
      'unsupported-format': skipped.filter(item => item.reason === 'unsupported-format').length,
      'not-an-image': skipped.filter(item => item.reason === 'not-an-image').length,
    },
    skipped,
  };
}

export async function fixCatalogue(reportPath: string, outPath: string, resume = false, requestedWorkers?: number,
  continuing: Omit<BatchContinueOptions, 'resume'> = {}, askedToKeepTone = false) {
  const reportBytes = await batchRead(reportPath);
  const report = parseReport(JSON.parse(reportBytes.toString('utf8'))), input = await batchInput(report.input);
  const available = new Map((await sources(input, report.toneScope, report.inputFormats ?? 'png-jpeg')).map(file => [file.path, file.product]));
  if (new Set(report.rows.map(row => row.path)).size !== report.rows.length) throw new Error('Duplicate report source');
  const stale = new Set<string>();
  // Keep the report bound to its measured bytes, dropping stale approvals before deriving new cohort targets.
  for (const row of report.rows) {
    const path = join(input, row.path);
    const resolved = await batchInput(path).catch(error => { if (!row.comparableViewApproval) throw error; return null; });
    if (resolved && !inside(input, resolved)) throw new Error('Source changed or escaped input: ' + row.path);
    const current = available.get(row.path) === row.product && resolved ? await batchRead(path).then(hash, () => null) : null;
    if (current === row.sha256) continue;
    if (!row.comparableViewApproval) throw new Error('Source changed or escaped input: ' + row.path);
    row.comparableViewApproval = recheckComparableView(row.comparableViewApproval, current);
    row.comparableView = null;
    row.error = 'Source changed since report';
    row.measurement = null;
    row.captureIdentity = undefined;
    row.anchorEvidence = undefined;
    row.anchorAdjustment = undefined;
    row.flags = [];
    stale.add(row.path);
  }
  if (stale.size) {
    const measured = report.rows.flatMap(row => row.measurement ? [{ id: row.path, ...row, measurement: row.measurement }] : []);
    for (const product of new Set(report.rows.filter(row => stale.has(row.path)).map(row => row.product))) {
      report.sets[product] = {
        ...setTarget(distinctToneCaptures(measured.filter(row => row.product === product)).map(row => row.measurement),
          report.toneScope, targetOptionsForProduct(product, report.toneScope)),
        exposure: null,
      };
    }
    if (report.backdropTarget) report.backdropTarget = consistencyBackdropTarget(distinctToneCaptures(measured).map(row => row.measurement));
  }
  // Asked for at either step: a report made with the switch keeps it, and an older report can be fixed with it.
  const keepTone = askedToKeepTone || report.keepTone === true;
  if (keepTone && (report.toneAnchors || report.toneScope === 'whole-set')) throw new Error(KEEP_TONE_CONFLICT);
  const plan = report.toneAnchors ? anchorPlan(report.rows) : null;
  if (plan && stale.size) for (const row of report.rows) row.anchorAdjustment = plan.adjustments.get(row.path);
  const { targets, eligiblePairs } = comparableTargets(report.rows, report.sets);
  let subjectCorrections = 0;
  let newClippedPixels = 0;
  const out = await batchOutputRoot(outPath, input);
  if (inside(out, await batchInput(reportPath))) throw new Error('Output must be separate from the report');
  // A report measured again after photos were added is the same run: each photo's own digest covers the targets it moved.
  const settings = {
    'the report\'s width': report.policy.width, 'the report\'s height': report.policy.height, 'the report\'s margin': report.policy.margin,
    'the report\'s tone scope': report.toneScope ?? null, 'the report\'s hardware tone anchors': plan !== null, '--keep-tone': keepTone,
    'the report\'s hero look contents': report.spec ? batchDigest(report.spec) : null,
  };
  return withContinuedBatch<WorkResult, { images: number; fully: number; backgroundConsistent: number; skipped: number; fixed: number; withheld: number; partial: number; toneKept: number; needsReview: number; needsCleanSource: number; unverifiedFolders: number; verdicts: Record<PhotoVerdict, number>; out: string; comparableViews?: { eligiblePairs: number; subjectCorrections: number } }>(
    out, { stage: 'consistency-fix-v1', input }, settings, { ...continuing, resume }, async (journal, run) => withRunRecord(out, {
      tool: 'catalogue:fix', version: [CONSISTENCY_PHOTO_RULES, DAMAGE_CHECK_REVISION].join(' '), kind: 'make', settings, input, details: ['manifest.json', 'triage.html'],
      photos: report.rows.map(row => ({ key: row.path, sha256: row.sha256 || null })),
    }, async recorder => {
    const markLearning = await learnConsistencyMarks(report.rows.filter(row => !stale.has(row.path)), input);
    const losses = new WorkerLosses(), concurrency = requestedWorkers ?? await automaticWorkers(input, report.rows);
    const workers = Array.from({ length: Math.min(concurrency, report.rows.length) }, () => new PersistentPhotoWorker<Work, WorkerResult>('consistency', undefined, undefined, losses));
    try {
      await directory(join(out, 'previews'));
      await directory(join(out, 'images'));
      const results = new Map<string, WorkResult>(), failures = new Map<string, string>(), rows: object[] = [], costs: Cost[] = [];
      const outputFindings = new Map<string, Finding[]>();
      const numbers = photoNumbers(journal, report.rows.map(row => row.path));
      const receipts = await superviseBatch(report.rows, concurrency, async (row, _, slot) => {
        if (stale.has(row.path)) {
          run.record(row.path, { reused: false, retries: 0, failed: row.error });
          return null;
        }
        const start = performance.now();
        const planned = targets.get(row.path) ?? report.sets[row.product]!;
        const target = keepTone ? keepToneTarget(planned) : planned;
        const receipt = await journalWork(journal, run, workers[slot]!, row.path, 'correct', { ...markLearning, source: join(input, row.path), expectedHash: row.sha256, out, id: numbers.get(row.path)!, policy: report.policy, target, backdropTarget: keepTone ? null : report.backdropTarget, ...(keepTone ? { keepTone } : {}), ...(report.spec ? { spec: report.spec } : {}), ...(plan ? { anchorAdjustment: plan.adjustments.get(row.path) } : {}) });
        return { target, receipt, processWallMs: performance.now() - start };
      });
      for (const [index, row] of report.rows.entries()) {
        const view = () => ({
          ...(row.comparableView !== undefined ? { comparableView: row.comparableView } : {}),
          ...(row.comparableViewApproval ? { comparableViewApproval: row.comparableViewApproval,
            comparableViewReason: approvalReason(row.comparableViewApproval) } : {}),
        });
        const measured = receipts[index];
        if (!measured) {
          const error = row.error!;
          failures.set(row.path, error);
          rows.push({ path: row.path, product: row.product, ...view(), sourceSha256: row.sha256, output: null, status: 'skipped', withheld: [error], error });
          continue;
        }
        const { target, receipt, processWallMs } = measured;
        const result = receipt.result;
        if (result) {
          results.set(row.path, result);
          newClippedPixels += result.newClippedPixels ?? 0;
          if (result.output && targets.has(row.path) && (row.anchorAdjustment ? !row.anchorAdjustment.identity
            : result.operations && (result.operations.exposureEv !== 0 || result.operations.whiteBalanceLinearGains.some(gain => gain !== 1)))) subjectCorrections++;
          const afterTarget = result.grades?.background.applied ? { ...target, whiteBalance: [0, 0] } : target;
          const afterFlags = result.after ? (plan ? [] : findings(result.after, afterTarget, report.policy, report.spec)) : null;
          if (afterFlags) outputFindings.set(row.path, afterFlags);
          rows.push({ path: row.path, product: row.product, ...view(), sourceSha256: row.sha256, output: result.output, outputSha256: result.outputSha256, status: result.status, ...(result.damage ? { damage: result.damage } : {}), confidence: result.grades, operations: result.operations, ...(result.marks ? { marks: result.marks } : {}), withheld: result.withheld, beforeFlags: plan ? [] : findings(result.measurement, target, report.policy, report.spec), afterFlags,
            ...(row.anchorAdjustment ? { anchorEvidence: row.anchorEvidence, anchorAdjustment: row.anchorAdjustment, newClippedPixels: result.newClippedPixels } : {}) });
          costs.push({ path: row.path, wallMs: result.wallMs, processWallMs, peakRssMiB: result.peakRssMiB });
        } else {
          const error = legacyWorkerError(receipt.reason);
          if (row.comparableViewApproval?.status === 'verified' && receipt.reason?.includes('Source hash changed since report')) {
            row.comparableViewApproval = recheckComparableView(row.comparableViewApproval, null);
            row.comparableView = null;
          }
          failures.set(row.path, error);
          rows.push({ path: row.path, product: row.product, ...(row.comparableViewApproval ? view() : {}), sourceSha256: row.sha256, output: null, status: 'skipped', withheld: [error], error });
        }
      }
      if (plan) {
        await batchJson(out, 'exceptions.json', {
          schema: 'catalogue-exceptions-v1',
          rows: report.rows.flatMap(row => {
            const adjustment = row.anchorAdjustment;
            if (!adjustment || (!adjustment.abstainReason && !adjustment.conflictFlags.length)) return [];
            return [{ sourceImage: row.path, stage: 'tone-anchors', blocking: false, reason: adjustment.abstainReason,
              conflicts: adjustment.conflictFlags, recommendedNextStep: 'manual-target-override' }];
          }),
        });
      }
      const comparableViews = targets.size ? { eligiblePairs: plan?.eligibleComparablePairs ?? eligiblePairs, subjectCorrections } : undefined;
      const said = new Map(report.rows.map(row => {
        const result = results.get(row.path);
        return [row.path, fixFindings({ damage: result?.damage, withheld: result?.withheld, marks: result?.marks, enlargement: result?.operations?.enlargement,
          view: approvalReason(row.comparableViewApproval), conflicts: row.anchorAdjustment?.conflictFlags, flags: outputFindings.get(row.path) ?? row.flags })] as const;
      }));
      const triage = report.rows.map((row): TriagePhoto => {
        const result = results.get(row.path);
        const size = result?.grades?.size;
        const needsCleanSource = size?.applied === false && size.reason.endsWith(CONSISTENCY_CLEAN_SOURCE_SUFFIX);
        const afterFlags = outputFindings.get(row.path) ?? row.flags;
        const reason = failures.get(row.path);
        const { deciding, leftAlone } = said.get(row.path)!;
        return {
          photo: row.path, before: join(input, row.path), after: result?.output ? join(out, result.output) : undefined,
          status: reason ? 'failed' : !result?.output ? 'abstained' : needsCleanSource ? 'needs-clean-source'
            : result.damage || rowNeedsReview(row, result, afterFlags, report) ? 'review' : 'completed',
          stage: 'correct', action: result?.operations?.mode ?? (result?.output ? 'Corrected tone' : 'No candidate'),
          reasons: reason ? [reason] : [...new Set([...deciding.map(({ text }) => text), ...leftAlone])],
          severity: flagSeverity(afterFlags),
        };
      });
      run.judge(triage);
      const answers = triage.map(photo => fixVerdict(photo, results.get(photo.photo)?.damage));
      const verdicts = { pass: 0, look: 0, held: 0 };
      for (const { verdict } of answers) verdicts[verdict]++;
      await batchJson(out, 'manifest.json', { schema: 'catalogue-consistency-fix-v1', markLearning: markLearning.markLearning, reportSha256: hash(reportBytes), policy: report.policy, ...(keepTone ? { keepTone } : {}), localOnly: true, providerRequests: 0, verdicts, rows: rows.map((row, index) => ({ ...row, ...answers[index]! })), ...(report.spec ? { spec: report.spec } : {}), ...(plan ? { toneAnchors: hardwareToneReceipt(plan, newClippedPixels) } : {}), ...(comparableViews ? { comparableViews } : {}) });
      await batchWrite(out, 'contact-sheet.html', contactSheet(report, results, answers, failures));
      await writeBatchTriage(out, 'Catalogue Corrections', triage, localTriage);
      await batchJson(out, 'performance.json', { scope: 'Persistent local worker; wallMs covers image work, processWallMs includes IPC, peakRssMiB is the worker high-water mark', hostPeakRssMiB: process.resourceUsage().maxRSS / 1024, images: costs });
      for (const [index, row] of report.rows.entries()) {
        const result = results.get(row.path), { verdict, reason } = answers[index]!, error = failures.get(row.path), { deciding, leftAlone } = said.get(row.path)!;
        const moved = result?.operations?.transform;
        await recorder.photo({ key: row.path, sha256: row.sha256 || null, ms: receipts[index]?.receipt.durationMs,
          // Without a transform the picture kept the frame of the original: only light and color were changed.
          outputs: result?.output ? [{ path: result.output, sha256: result.outputSha256!, placed: moved ? { scale: moved.scale, x: moved.translateX, y: moved.translateY } : { scale: 1, x: 0, y: 0 } }] : [],
          answer: fixAnswer(verdict, error === undefined ? deciding : [error], reason ?? (leftAlone.join('; ') || null), error !== undefined, { size: result?.measurement,
            // At its own size a corner mark no longer sits where the rest of the photo went.
            cleared: moved && result?.marks?.filter(mark => mark.applied).map(mark => ({ box: mark.paddedBox, what: 'logo', how: 'moved' })) }) });
      }
      const corrections = [...results.values()];
      const fixed = corrections.filter(result => result.output !== null).length;
      const skipped = rows.length - fixed;
      return { images: rows.length, fixed,
        fully: corrections.filter(result => result.status === 'corrected-fully').length,
        toneKept: triage.filter(row => row.status === 'completed' && results.get(row.photo)?.status === 'corrected-partly').length,
        needsReview: triage.filter(row => row.status === 'review').length,
        needsCleanSource: triage.filter(row => row.status === 'needs-clean-source').length,
        skipped, withheld: skipped, partial: corrections.filter(result => result.status === 'corrected-partly').length,
        backgroundConsistent: corrections.filter(result => backgroundMatches(result, report.spec)).length,
        unverifiedFolders: countUnverifiedFolders(report.sets), verdicts, out, ...(comparableViews ? { comparableViews } : {}) };
    } finally {
      await Promise.all(workers.map(worker => worker.close()));
    }
  }));
}
