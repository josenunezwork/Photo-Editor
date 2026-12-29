import { mkdir, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import { basename, extname, join, relative } from 'node:path';
import { isRecord } from '@/lib/guards';
import {
  type EditFeasibilityClass,
  type FeasibilityStatus,
  type ProductQualificationResult,
  type QualificationFeasibilityInput,
  type QualificationHardwareAuditInput,
  type QualificationPatchMetricsInput,
  type QualificationTierVerdicts,
} from '@/lib/marketplace/qualification';
import type { Rect } from '@/lib/marketplace/types';
import { parseHexBackgroundColor } from '@/lib/selection/subjectBackgroundFill';
import { decodeSource } from '../marketplaceBatch/decode';
import { SEGMENTATION_REVISION } from '../marketplaceBatch/segmentation';
import { crop } from '../studioAssets/images';
import { prepareConcurrency, type Options, type RoleCatalogueOptions } from './args';
import { BatchStoppedError, firstLine, superviseBatch, WorkerLosses, WorkerLostError } from './batchSupervisor';
import { emptyTally, tallyAlreadyDone, tallyFailed, tallyFinished, tallyText } from './batchTally';
import { startSupervisedCatalogueEditorSession, type CatalogueEditorSession } from './editorSession';
import { canonical, cpuSeparationImplementation, decodedToneCaptureIdentity, hash, listingRenderDigest, parseListings, planImages, selectImages, shouldResume, type CatalogueRenderIdentity, type Listing, type PlannedImage } from './identity';
import { heroSpecWarnings, mergeHeroSpec, readHeroSpec, type HeroSpecReport } from './heroSpec';
import {
  createPrepareMarkGuard, isPrepareMarkFinding, PREPARE_MARK_CLEAN_REVISION, type CleanSourceOffload, type CleanSourceResult, type PrepareMarkFinding,
} from './prepareMarkGuard';
import { preflight } from './preflight';
import { consistency, imageSummary, manifestCsv, prepareHoldGroups, summary, type ExceptionRow, type ImageRow, type Manifest, type OutputRow } from './report';
import { CatalogueUsageError, parseSpec, reviewsAspectVariantsSeparately, type PresentationSpec } from './spec';
import { builtinStages, encodeFinal, markFramedOutput, markOutput, RelativeMarkHold, sizeOutputs, StageFailure, type StageContext } from './stages';
import { assetPath, atomic, candidate, directory, environmentError, inside, json, message, outputPath } from './storage';
import { BatchJournal, SeparationCheckpoints, batchInput, batchJson, batchLock, batchRead, batchWrite, clearPendingBatchWrites, missing, refuseHeldOutPath, verifyBatchArtifacts, type BatchArtifact } from './batchJournal';
import { writeBatchTriage, type TriageDetail, type TriageOcclusionCrop, type TriageVariant } from './batchTriage';
import type { RoleBatchResult } from './roleProgramBatch';
import { isHardwareAdjustment, planAnchorToneMatch, planSetToneMatch, productToneGroup, type AnchorToneSample, type ImageToneAdjustment, type ProductToneSample } from './toneMatch';
import { hardwareToneReceipt, measureHardwareTone, NO_HARDWARE_EVIDENCE } from './hardwareTone';
import { approvalReason, effectiveComparableView, readComparableViewLabels, recheckComparableView, verifyComparableView, type ComparableViewApproval } from './comparableViews';
import { bindPresentationMark, packedMarkOverlapsSubject, packedMarkProductAt, presentationMarkClearance, presentationMarkOverlapsSubject,
  presentationMarkPlacement, PRESENTATION_MARK_CLEARANCE_PX, relativeMarkClearance, relativeMarkVariant, type PresentationMarkBinding } from './presentationFrameProgram';
import { checkPresentationMarkInkClearance, presentationMarkReference, type ApprovedPresentationMark, type CheckedMarkClearance } from './presentationMarkProgram';
import { LIFESTYLE_SOURCE_ACTION, LIFESTYLE_SOURCE_HOLD } from './lifestyleSource';
import { inProcessQualifier, startQualifyWorker, type OutputQualifier } from './releaseQualifyWorkerPool';
import { inThreadEncoder, releaseEncodePoolSize, startReleaseEncodePool, type ReleaseEncoder } from './releaseEncodePool';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Revisions and Limits                            — Render, separation and mark revisions that invalidate saved candidates, plus the source size cap.
//   2. Resume and Retained Rows                        — JSON inputs, source identity, previous-run rows, retained-row repair and attempt recovery.
//   3. Metadata Parsing and Qualification              — Planned-image metadata parsers and per-output qualification feed the release verdicts.
//   4. Exceptions, Triage Evidence and Relative Marks  — Exception rows, branding-detail crops, triage variants and relative-mark preparation.
//   5. Row Processing                                  — processRow renders, marks, qualifies and records one planned image.
//   6. Batch Entry Point                               — Cohort options, bounded cleanup stages and runCatalogue for every batch mode.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Revisions and Limits ──────────────────────────────────────────────────

const REVISION = 'catalogue-prepare-v1';
// Bump when shared rendering, encoding or QC can change a saved candidate or verdict.
const RENDER_REVISION: number = 2;
const EDITOR_SEPARATION_REVISION = 'editor-cutout-v1';
// Revisit retained variants that may have used an out-of-bounds or overlapping mark.
const ASPECT_MARK_SEPARATION_REVISION = 'editor-cutout-v1-aspect-mark-v1';
const MAX_SOURCE_BYTES = 128 * 1024 ** 2;

// ── 2. Resume and Retained Rows ──────────────────────────────────────────────

async function readJson(path: string, maxBytes = 32 * 1024 ** 2): Promise<unknown> {
  await batchInput(path);
  if ((await stat(path)).size > maxBytes) throw new CatalogueUsageError('JSON input exceeds ' + maxBytes + ' bytes: ' + path);
  try {
    return JSON.parse(await readFile(path, 'utf8')) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new CatalogueUsageError('Invalid JSON in ' + path + ': ' + error.message + '. Fix this file and rerun the same command.');
    }
    throw error;
  }
}

async function sourceFor(assets: string, item: PlannedImage) {
  let source: Buffer | null = null, sourceError: string | null = null;
  try {
    const path = refuseHeldOutPath(await assetPath(assets, refuseHeldOutPath(item.image.path)));
    if ((await stat(path)).size > MAX_SOURCE_BYTES) throw new Error('source-exceeds-128-MiB');
    source = await readFile(path);
  } catch (error) {
    if (environmentError(error)) throw error;
    sourceError = message(error);
  }
  return { source, sourceError, sourceSha256: source ? hash(source) : null };
}

function identityFor(
  item: PlannedImage,
  { sourceSha256, sourceError }: Awaited<ReturnType<typeof sourceFor>>,
  spec: PresentationSpec, specSha256: string, listingRenderSha256: string,
  profile: { toneMode: string; toneLabels: { productGroup: string | null; comparableView?: string | null } | null; markSize: { width: number; height: number } | null; comparableViewApproval?: ComparableViewApproval },
  toneAdjustment: ImageToneAdjustment | null,
  cleanedSourceSha256: string | null = null,
): CatalogueRenderIdentity {
  const separationRevision = spec.stages.separation !== 'editor' ? SEGMENTATION_REVISION
    : spec.mark && spec.mark.mode !== 'relative' && reviewsAspectVariantsSeparately(spec)
      ? ASPECT_MARK_SEPARATION_REVISION : EDITOR_SEPARATION_REVISION;
  const shared = {
    revision: REVISION,
    separationRevision,
    ...(spec.mark?.mode === 'relative' ? { relativeMarkRevision: 'rendered-clearance-v2' } : {}),
    ...(spec.stages.separation === 'editor' && spec.mark ? {
      markQualification: spec.format === 'jpeg' ? 'encoded-product-protection-v1' : 'encoded-footprint-v1',
    } : {}),
    ...(spec.mark && (spec.mark.mode === 'relative'
      || (spec.stages.separation === 'editor' && reviewsAspectVariantsSeparately(spec)))
      ? { markClearance: 'artwork-alpha-v1' } : {}),
    // Absent for uncleaned rows, so their fingerprints and exact resumes stay as they were.
    ...(cleanedSourceSha256 ? { markCleanRevision: PREPARE_MARK_CLEAN_REVISION, cleanedSourceSha256 } : {}),
    sourceSha256,
    sourceError,
    specSha256,
    image: item.image,
    filenames: item.filenames,
  };
  // Exact resumes can still validate the snapshot fingerprint written by older manifests.
  const fingerprintPayload: Record<string, unknown> = { ...shared, listing: item.listing };
  if (profile.comparableViewApproval) fingerprintPayload.comparableViewApproval = profile.comparableViewApproval;
  if (spec.stages.tone === 'match' && toneAdjustment) {
    fingerprintPayload.toneAdjustment = {
      exposureEv: toneAdjustment.exposureEv,
      wbGains: toneAdjustment.wbGains,
      ...(toneAdjustment.regional ? { regional: true, backdrop: toneAdjustment.backdrop ?? null } : {}),
      ...(isHardwareAdjustment(toneAdjustment) ? { hardwareAnchors: 1, toneEvidence: toneAdjustment } : {}),
    };
  }
  return {
    fingerprint: hash(canonical(fingerprintPayload)),
    renderFingerprint: hash(canonical({ ...shared, renderRevision: RENDER_REVISION, listingRenderSha256, profile, toneAdjustment })),
  };
}

async function previousRows(root: string): Promise<{ rows: ImageRow[]; listingSnapshots: Record<string, Listing> }> {
  let saved: unknown;
  try {
    saved = await readJson(join(root, 'manifest.json'), 512 * 1024 ** 2);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return { rows: [], listingSnapshots: {} };
    throw error;
  }
  if (!isRecord(saved) || saved.schema !== 'catalogue-manifest-v1' || !Array.isArray(saved.rows) || !isRecord(saved.listingSnapshots)) {
    throw new CatalogueUsageError('Cannot resume: manifest schema mismatch');
  }
  for (const row of saved.rows) {
    if (
      !isRecord(row)
      || typeof row.imageId !== 'string'
      || typeof row.fingerprint !== 'string'
      || typeof row.complete !== 'boolean'
      || !Array.isArray(row.outputs)
      || !Array.isArray(row.exceptions)
      || !isRecord(row.timingsMs)
      || !isRecord(row.presentationSpec)
      || typeof row.listingSnapshotSha256 !== 'string'
      || !Object.hasOwn(saved.listingSnapshots, row.listingSnapshotSha256)
    ) {
      throw new CatalogueUsageError('Cannot resume: invalid row');
    }
    for (const output of row.outputs) {
      if (!isRecord(output) || typeof output.path !== 'string' || typeof output.sha256 !== 'string' || !inside(root, join(root, output.path))) {
        throw new CatalogueUsageError('Cannot resume: invalid output binding');
      }
    }
  }
  return { rows: saved.rows as ImageRow[], listingSnapshots: saved.listingSnapshots as Record<string, Listing> };
}

async function retainedRows(root: string, repair = true) {
  const saved = await previousRows(root), journal = await BatchJournal.read<ImageRow>(root, repair);
  const rows = new Map(saved.rows.map(row => [row.imageId, row]));
  for (const { result } of journal.rows()) {
    if (!result) continue;
    const { listingSnapshotSha256: digest } = result;
    if (!/^[a-f0-9]{64}$/u.test(digest)) throw new CatalogueUsageError('Invalid listing snapshot digest');
    if (!Object.hasOwn(saved.listingSnapshots, digest)) {
      const listing = await readJson(join(root, 'listing-' + digest + '.json')) as Listing;
      if (hash(canonical(listing)) !== digest) throw new CatalogueUsageError('Listing snapshot hash mismatch');
      saved.listingSnapshots[digest] = listing;
    }
    rows.set(result.imageId, result);
  }
  return { rows: [...rows.values()], listingSnapshots: saved.listingSnapshots, journal };
}

async function recoverAttempt(root: string, imageId: string, accept: (row: ImageRow) => Promise<boolean>): Promise<ImageRow | undefined> {
  const rowRoot = join(root, 'stages', imageId);
  const names = await readdir(rowRoot).catch(error => { if (missing(error)) return []; throw error; });
  const attempt = names.filter(name => /^attempt-\d{6}$/u.test(name)).sort().at(-1);
  if (!attempt) return;
  const work = join(rowRoot, attempt);
  if (await batchInput(work) !== work) throw new CatalogueUsageError('Unsafe stage attempt');
  const intent = await readJson(join(work, 'attempt.json')).catch(error => { if (!missing(error)) throw error; });
  if (!isRecord(intent) || typeof intent.fingerprint !== 'string' || !/^[a-f0-9]{64}$/u.test(intent.fingerprint)) return;
  const completed = await readJson(join(work, 'row.json')).catch(error => { if (!missing(error)) throw error; }) as ImageRow | undefined;
  if (completed) {
    if (completed.imageId === imageId && completed.evidenceDirectory === relative(root, work) && await accept(completed)) return completed;
    return;
  }
  // These two directories are scratch allocated by this runner before publishing row.json.
  const candidates = join(root, 'candidates', intent.fingerprint, attempt);
  const actual = await batchInput(candidates).catch(error => { if (!missing(error)) throw error; });
  if (actual && actual !== candidates) throw new CatalogueUsageError('Unsafe candidate attempt');
  await rm(candidates, { recursive: true, force: true });
  await rm(work, { recursive: true });
}

function rowFor(item: PlannedImage, identity: CatalogueRenderIdentity, sourceSha256: string | null, spec: PresentationSpec): ImageRow {
  return {
    imageId: item.id,
    listingId: item.listing.id,
    sourceImage: item.image.path,
    originalFilename: item.originalFilename,
    imageOrder: item.index + 1,
    url: item.listing.pageUrl ?? item.listing.url ?? null,
    listingSnapshotSha256: hash(canonical(item.listing)),
    image: item.image,
    ...identity,
    sourceSha256,
    presentationSpec: spec,
    status: 'error',
    complete: false,
    outputs: [],
    exceptions: [],
    marketplace: null,
    evidenceDirectory: '',
    timingsMs: {},
    approvedForRelease: false,
    tierVerdicts: { marketplaceCard: 'held', strictNative: 'held' },
    feasibilityStatus: 'review-touchup',
  };
}

// ── 3. Metadata Parsing and Qualification ────────────────────────────────────

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function nonNegativeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function parseRectMetadata(value: unknown): Rect | null {
  if (!isRecord(value)) return null;
  const { x, y, width, height } = value;
  if (
    typeof x === 'number' && Number.isSafeInteger(x) && x >= 0
    && typeof y === 'number' && Number.isSafeInteger(y) && y >= 0
    && typeof width === 'number' && Number.isSafeInteger(width) && width > 0
    && typeof height === 'number' && Number.isSafeInteger(height) && height > 0
  ) {
    return { x, y, width, height };
  }
  return null;
}

function isFeasibilityClass(value: unknown): value is EditFeasibilityClass {
  return value === 'plausible-surface' || value === 'evidence-recoverable' || value === 'needs-clean-source';
}

function parseFeasibilityMetadata(image: PlannedImage['image']): QualificationFeasibilityInput | null {
  const raw = image.feasibility;
  if (!isRecord(raw)) return null;
  const feasibilityClass = isFeasibilityClass(raw.feasibilityClass) ? raw.feasibilityClass : undefined;
  const reasonCode = typeof raw.reasonCode === 'string' && raw.reasonCode.trim() ? raw.reasonCode.trim() : undefined;
  const occlusionBox = parseRectMetadata(raw.occlusionBox);
  if (!feasibilityClass && !reasonCode && !occlusionBox) return null;
  return {
    ...(feasibilityClass ? { feasibilityClass } : {}),
    ...(reasonCode ? { reasonCode } : {}),
    ...(occlusionBox ? { occlusionBox } : {}),
  };
}

function parseHardwareAuditMetadata(image: PlannedImage['image']): QualificationHardwareAuditInput | null {
  const raw = image.hardwareAudit;
  if (!isRecord(raw) || typeof raw.admitted !== 'boolean') return null;
  return {
    admitted: raw.admitted,
    inventedHardwareCount: nonNegativeInt(raw.inventedHardwareCount),
    duplicatedHardwareCount: nonNegativeInt(raw.duplicatedHardwareCount),
    erasedHardwareCount: nonNegativeInt(raw.erasedHardwareCount),
    latticeMissingCount: nonNegativeInt(raw.latticeMissingCount),
    reason: typeof raw.reason === 'string' && raw.reason.trim() ? raw.reason.trim() : null,
  };
}

function parsePatchMetricsMetadata(image: PlannedImage['image']): QualificationPatchMetricsInput | null {
  const raw = image.patchMetrics;
  if (!isRecord(raw)) return null;
  const metrics: QualificationPatchMetricsInput = {
    seamStepP90: finiteNumber(raw.seamStepP90),
    seamStepP95: finiteNumber(raw.seamStepP95),
    oldOnlyDeltaE00P90: finiteNumber(raw.oldOnlyDeltaE00P90),
    oldOnlyDeltaE00P95: finiteNumber(raw.oldOnlyDeltaE00P95),
    footprintCorrelation: finiteNumber(raw.footprintCorrelation),
    grainRatioError: finiteNumber(raw.grainRatioError),
    residualGhostPixels: finiteNumber(raw.residualGhostPixels),
    readableGhostClusters: finiteNumber(raw.readableGhostClusters),
    subjectDeltaE00P95: finiteNumber(raw.subjectDeltaE00P95),
    subjectCornerPxError: finiteNumber(raw.subjectCornerPxError),
    outsideAuthorizedMaxDelta: finiteNumber(raw.outsideAuthorizedMaxDelta),
    protectedMaxDelta: finiteNumber(raw.protectedMaxDelta),
    alphaMaxDelta: finiteNumber(raw.alphaMaxDelta),
  };
  return Object.values(metrics).some(value => value !== undefined) ? metrics : null;
}

function hardwareAuditViolated(audit: QualificationHardwareAuditInput | null): boolean {
  if (!audit) return false;
  return !audit.admitted
    || (audit.inventedHardwareCount ?? 0) > 0
    || (audit.duplicatedHardwareCount ?? 0) > 0
    || (audit.erasedHardwareCount ?? 0) > 0
    || (audit.latticeMissingCount ?? 0) > 0;
}

function isCleanSourceException(entry: ExceptionRow): boolean {
  return (entry.stage === 'feasibility' && entry.reason.startsWith('needs-clean-source'))
    || /\bneeds-clean-source\b|title-photo-mismatch|listing-mismatch/iu.test(entry.reason);
}

function outputQualification(output: OutputRow): ProductQualificationResult | null {
  if (!isRecord(output.evidence) || !isRecord(output.evidence.qualification)) return null;
  const q = output.evidence.qualification;
  if (q.verdict !== 'pass' && q.verdict !== 'held') return null;
  return q as unknown as ProductQualificationResult;
}

function rowOcclusionCrop(assets: string, row: ImageRow): TriageOcclusionCrop | undefined {
  if (!row.sourceSha256) return undefined;
  const feasibility = parseFeasibilityMetadata(row.image);
  const box = feasibility?.occlusionBox ?? parseRectMetadata(row.image.occlusionBox);
  if (!box) return undefined;
  return {
    path: join(assets, row.sourceImage),
    box,
    sha256: row.sourceSha256,
    ...(feasibility?.reasonCode ? { label: feasibility.reasonCode } : {}),
  };
}

/** The cleaned-source digest a row was rendered from, when its corner vendor mark was removed. */
// ── 4. Exceptions, Triage Evidence and Relative Marks ────────────────────────

function cleanedSourceOf(row: ImageRow): string | null {
  const removed = row.exceptions.find(entry => entry.stage === 'mark' && entry.reason === 'vendor-mark-removed' && !entry.blocking);
  return removed && isRecord(removed.evidence) && typeof removed.evidence.cleanedSha256 === 'string' ? removed.evidence.cleanedSha256 : null;
}

const markFindingKey = (findings: readonly { stage: string; reason: string; blocking: boolean; evidence: unknown }[]) =>
  canonical(findings.map(({ stage, reason, blocking, evidence }) => ({ stage, reason, blocking, evidence })));

function exception(row: ImageRow, stage: string, reason: string, evidence: unknown, blocking = true): void {
  row.exceptions.push({ imageId: row.imageId, listingId: row.listingId, sourceImage: row.sourceImage, stage, reason, blocking, evidence });
}

const brandingDetailFile = (size: string) => `branding-detail-${size}.png`;

function triageMarkDetail(root: string, evidenceDirectory: string, output: OutputRow): TriageDetail | undefined {
  if (!isRecord(output.evidence) || !isRecord(output.evidence.mark)) return;
  const marked = output.evidence.mark;
  const receipt = isRecord(marked.mark) ? marked.mark : marked;
  if (receipt.status !== 'delivered' || !isRecord(receipt.inspectionBox) || !isRecord(receipt.outputSize)) return;
  const { x, y, width, height } = receipt.inspectionBox;
  const { width: imageWidth, height: imageHeight } = receipt.outputSize;
  if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number'
    || typeof imageWidth !== 'number' || typeof imageHeight !== 'number') return;
  const detail = { box: { x, y, width, height }, size: { width: imageWidth, height: imageHeight } };
  if (typeof marked.beforeDetailSha256 === 'string' && basename(output.size) === output.size) {
    return {
      ...detail,
      before: { path: join(root, evidenceDirectory, brandingDetailFile(output.size)),
        sha256: marked.beforeDetailSha256, crop: true },
    };
  }
  if (typeof receipt.name !== 'string' || basename(receipt.name) !== receipt.name || typeof receipt.sourceSha256 !== 'string') return detail;
  return {
    ...detail,
    before: { path: join(root, evidenceDirectory, 'mark-input-' + output.size, receipt.name), sha256: receipt.sourceSha256 },
  };
}

function exceptionSize(entry: ExceptionRow): string | undefined {
  if (isRecord(entry.evidence) && typeof entry.evidence.size === 'string') return entry.evidence.size;
  // Older graphics receipts encode the size only in the reason.
  if (entry.stage === 'graphics' && entry.reason.startsWith('size-withheld:')) return entry.reason.slice('size-withheld:'.length);
}

function sizedFailureEvidence(size: string, evidence: unknown) {
  return isRecord(evidence) ? { ...evidence, size } : { size, detail: evidence };
}

function triageVariants(root: string, row: ImageRow): TriageVariant[] {
  const outputs = new Map(row.outputs.map(output => [output.size, output]));
  return row.presentationSpec.sizes.map(({ name, width, height }) => {
    const output = outputs.get(name);
    const issues = row.exceptions.filter(entry => exceptionSize(entry) === name).map(({ stage, reason, blocking, evidence }) => {
      const sizing = isRecord(evidence) && isRecord(evidence.sizing) ? evidence.sizing : evidence;
      const evidenceReason = isRecord(sizing) && typeof sizing.reason === 'string' && sizing.reason !== reason ? sizing.reason : undefined;
      return { stage, reason, blocking, evidenceReason };
    });
    return { size: name, dimensions: { width, height }, issues, candidate: output && {
      path: join(root, output.path), sha256: output.sha256, detail: triageMarkDetail(root, row.evidenceDirectory, output),
    } };
  });
}

function relativeMarkPlan(binding: PresentationMarkBinding | null, size: string) {
  const variant = relativeMarkVariant(binding, size);
  if (!binding?.relative || !variant) throw new Error('Missing relative placement for presentation output.');
  return { ...binding.relative, anchor: binding.options.anchor, opacity: binding.options.opacity,
    artworkSha256: binding.sha256, artwork: binding.artwork, ...variant };
}

async function prepareRelativeMark<T>(
  plan: ReturnType<typeof relativeMarkPlan>,
  clearance: (box: Rect, placement: Rect) => string | null, render: () => Promise<T>,
) {
  const markBox = relativeMarkClearance(plan);
  let reviewReason = markBox && plan.placement ? clearance(markBox, plan.placement) : 'placement-out-of-bounds';
  let output: T | null = null;
  let visibility: unknown = null;
  if (!reviewReason) {
    try {
      output = await render();
      if (plan.minimumApplied) reviewReason = 'minimum-height-applied';
    } catch (error) {
      if (!(error instanceof RelativeMarkHold)) throw error;
      reviewReason = error.reason;
      visibility = error.evidence;
    }
  }
  const evidence = { ...plan, applied: output !== null, reviewReason, ...(visibility ? { visibility } : {}) };
  return { output, evidence };
}

function reportRelativeMarkReview(
  row: ImageRow, evidence: Awaited<ReturnType<typeof prepareRelativeMark>>['evidence'], clearanceReported = false,
) {
  const { name, reviewReason } = evidence;
  if (!reviewReason || (clearanceReported && (reviewReason === 'mark-clearance' || reviewReason === 'placement-out-of-bounds'))) return;
  exception(row, 'mark', reviewReason, { size: name, markPolicy: evidence });
}

/** Why this photo lost the CPU route's cutout process, when it did (pythonChild.ts messages reach the row as text). */
function lostCutoutProcess(row: ImageRow): string | null {
  if (row.status !== 'error') return null;
  return row.exceptions.find(entry => /^marketplace cutout (?:child (?:exited|timed out|failed to start)|timed out)/iu.test(entry.reason))?.reason ?? null;
}

// ── 5. Row Processing ────────────────────────────────────────────────────────

async function processRow(
  item: PlannedImage,
  row: ImageRow,
  source: Buffer | null,
  sourceError: string | null,
  root: string,
  markBytes: Buffer | null,
  approvedMark: ApprovedPresentationMark | null,
  markBinding: PresentationMarkBinding | null,
  editorSession: CatalogueEditorSession | null,
  toneAdjustment: ImageToneAdjustment | null,
  cpuCheckpoint: StageContext['cpuCheckpoint'],
  sourceMarkFindings: readonly PrepareMarkFinding[],
  cleanedSourceSha256: string | null,
  qualifier: OutputQualifier = inProcessQualifier,
  encoder: ReleaseEncoder = inThreadEncoder,
): Promise<void> {
  const itemFeasibility = parseFeasibilityMetadata(item.image);
  const itemHardwareAudit = parseHardwareAuditMetadata(item.image);
  const itemPatchMetrics = parsePatchMetricsMetadata(item.image);
  if (isHardwareAdjustment(toneAdjustment)) {
    const { abstainReason, conflictFlags } = toneAdjustment;
    if (abstainReason || conflictFlags.length) exception(row, 'tone-anchors', abstainReason ?? conflictFlags.join(', '), toneAdjustment, false);
  }
  if (!source || sourceError) {
    exception(row, 'source', sourceError ?? 'source-unavailable', null);
    row.tierVerdicts = { marketplaceCard: 'held', strictNative: 'held' };
    row.feasibilityStatus = itemFeasibility?.feasibilityClass === 'needs-clean-source' ? 'needs-clean-source' : 'review-touchup';
    row.complete = true;
    return;
  }
  const rowRoot = join(root, 'stages', row.imageId);
  await directory(rowRoot);
  const attempts = (await readdir(rowRoot)).filter(name => /^attempt-\d{6}$/u.test(name)).map(name => Number(name.slice(8)));
  const attempt = 'attempt-' + String(Math.max(0, ...attempts) + 1).padStart(6, '0');
  const work = join(rowRoot, attempt);
  await mkdir(work);
  row.evidenceDirectory = relative(root, work);
  const candidateRoot = join(root, 'candidates', row.fingerprint);
  await directory(candidateRoot);
  const candidateAttempt = join(candidateRoot, attempt);
  await batchJson(work, 'attempt.json', { fingerprint: row.fingerprint });
  await mkdir(candidateAttempt);
  // A cleaned source is an in-memory PNG whatever the original format was.
  const sourceFile = join(work, 'source' + (cleanedSourceSha256 ? '.png' : extname(item.image.path).toLowerCase()));
  await writeFile(sourceFile, source, { flag: 'wx' });
  let markFile: string | null = null;
  if (markBytes) {
    markFile = join(work, 'supplied-mark.png');
    await writeFile(markFile, markBytes, { flag: 'wx' });
  }
  const markSize = approvedMark ? { width: approvedMark.raster.width, height: approvedMark.raster.height } : null;
  const reviewVariantsSeparately = reviewsAspectVariantsSeparately(row.presentationSpec);
  const approved = row.presentationSpec.framing.baseline;
  const baseline = approved && item.image.role === approved.role && item.image.view === approved.view ? approved.fraction : undefined;
  const context: StageContext = {
    directory: work,
    source: sourceFile,
    spec: row.presentationSpec,
    markFile,
    sourceSha256: row.sourceSha256,
    cleanedSourceSha256,
    editorSession,
    markSize,
    toneAdjustment,
    skipIntermediateMasterPng: row.presentationSpec.stages.separation === 'editor',
    editorRendered: null,
    markBinding,
    frameContinuation: null,
    cpuCheckpoint,
    ...(baseline !== undefined ? {
      baseline,
      baselineMarkBoxes: Object.fromEntries(row.presentationSpec.sizes.map(size =>
        [size.name, markBinding ? presentationMarkClearance(size, markBinding, markSize, 0) : null])),
    } : {}),
  };
  let stage = 'tone';
  const timed = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const start = performance.now();
    stage = name;
    try {
      return await fn();
    } finally {
      row.timingsMs[name] = (row.timingsMs[name] ?? 0) + performance.now() - start;
    }
  };

  try {
    if (!['.png', '.jpg', '.jpeg'].includes(extname(item.image.path).toLowerCase())) {
      throw new StageFailure('source', 'unsupported-extension', { supported: ['png', 'jpg', 'jpeg'] });
    }
    for (const finding of sourceMarkFindings) exception(row, finding.stage, finding.reason, finding.evidence, finding.blocking);
    const tone = builtinStages.tone.get(row.presentationSpec.stages.tone)!;
    const separation = builtinStages.separation.get(row.presentationSpec.stages.separation)!;
    const toned = await timed('tone', () => tone.run(sourceFile, context));
    const separated = await timed('marketplace', () => separation.run(toned, context));
    row.marketplace = separated.output;

    const hasCropAnchor = context.editorRendered?.sizes.some(size => size.continuation.cropAnchor);
    for (const rule of hasCropAnchor ? [] : separated.output.verdict.rules) {
      if (rule.verdict !== 'pass') {
        exception(
          row,
          'qc',
          rule.rule + ':' + rule.verdict,
          { rule, report: row.evidenceDirectory + '/editor-separation.json', segmentation: separated.evidence.segmentation },
          row.presentationSpec.blockingQc.includes(rule.rule),
        );
      }
    }

    if (context.editorRendered) {
      const rendered = context.editorRendered;
      row.timingsMs.decode = (row.timingsMs.decode ?? 0) + rendered.timingsMs.decodeMs;
      row.timingsMs.cutout = (row.timingsMs.cutout ?? 0) + rendered.timingsMs.cutoutMs;
      row.timingsMs.gpuRefine = (row.timingsMs.gpuRefine ?? 0) + rendered.timingsMs.gpuRefineMs;
      row.timingsMs.composite = (row.timingsMs.composite ?? 0) + rendered.timingsMs.compositeMs;

      const backgroundRgb = parseHexBackgroundColor(row.presentationSpec.background);
      const targetFill = 1 - 2 * row.presentationSpec.framing.margin;

      for (let index = 0; index < rendered.sizes.length; index += 1) {
        const renderedSize = rendered.sizes[index]!;
        const baseline = renderedSize.baseline;
        const cropAnchor = renderedSize.continuation.cropAnchor;
        const baselineMarkBlocked = baseline?.status === 'unavailable' && baseline.reason === 'mark-clearance';
        const relativePlan = markBinding?.relative ? relativeMarkPlan(markBinding, renderedSize.name) : null;
        if (baseline && baseline.status !== 'aligned') {
          exception(row, 'framing', `baseline-${baseline.status}`, { size: renderedSize.name, baseline }, baselineMarkBlocked);
          if (baselineMarkBlocked && !reviewVariantsSeparately && !relativePlan) continue;
        }
        try {
          for (const reason of renderedSize.renderHolds ?? []) exception(row, 'qc', 'render:' + reason, { size: renderedSize.name }, true);
          for (const note of renderedSize.renderNotes ?? []) exception(row, 'qc', 'render:' + note, { size: renderedSize.name }, false);
          if (cropAnchor) {
            for (const rule of renderedSize.marketplaceOutput.verdict.rules) {
              if (rule.verdict === 'pass') continue;
              exception(row, 'qc', rule.rule + ':' + rule.verdict, { size: renderedSize.name, rule },
                row.presentationSpec.blockingQc.includes(rule.rule));
            }
          }
          const cropReportedMarkClearance = cropAnchor?.mode === 'independent' && cropAnchor.reason === 'mark-clearance';
          if (cropAnchor?.mode === 'independent' && !(baselineMarkBlocked && cropReportedMarkClearance)) {
            exception(row, 'qc', 'crop-anchor:' + cropAnchor.reason, { size: renderedSize.name, cropAnchor });
          }
          // Variant review defers mark fit from preflight for every row, even when this photo has no crop approval.
          const reviewFixedMark = reviewVariantsSeparately && markBinding && !markBinding.relative;
          let checkedClearance: CheckedMarkClearance | undefined;
          const inkClears = (placement: Rect) => {
            if (!approvedMark) return false;
            checkedClearance = checkPresentationMarkInkClearance(approvedMark, placement, renderedSize,
              (x, y) => renderedSize.canvasAlpha[y * renderedSize.width + x]! > 0, PRESENTATION_MARK_CLEARANCE_PX) ?? undefined;
            return checkedClearance !== undefined;
          };
          const markBox = reviewFixedMark ? presentationMarkClearance(renderedSize, markBinding, markSize) : null;
          let markBlocked = !relativePlan && baselineMarkBlocked;
          if (reviewFixedMark && !markBlocked) {
            markBlocked = !markBox;
            if (markBox && presentationMarkOverlapsSubject(renderedSize.canvasAlpha, renderedSize, markBox)) {
              const placement = presentationMarkPlacement(renderedSize, markBinding, markSize);
              markBlocked = !placement || !inkClears(placement);
            }
          }
          if (markBlocked && !baselineMarkBlocked && !cropReportedMarkClearance) {
            exception(row, cropAnchor ? 'qc' : 'framing', cropAnchor ? 'crop-anchor:mark-clearance' : 'mark-clearance',
              { size: renderedSize.name, markBox });
          }

          const applyMark = () => timed('mark', () => {
            if (!approvedMark || !markFile) throw new StageFailure('mark', 'missing-presentation-plan', { size: renderedSize.name });
            return markFramedOutput(renderedSize, approvedMark, markFile, context, checkedClearance);
          });
          let marked: Awaited<ReturnType<typeof markFramedOutput>> | null = null;
          let markPolicy: Awaited<ReturnType<typeof prepareRelativeMark>>['evidence'] | undefined;
          if (relativePlan) {
            // Crop and baseline receipts describe rejected geometry. The retained frame has its own product matte.
            const prepared = await prepareRelativeMark(relativePlan, (box, placement) =>
              presentationMarkOverlapsSubject(renderedSize.canvasAlpha, renderedSize, box) && !inkClears(placement)
                ? 'mark-clearance' : null, applyMark);
            marked = prepared.output;
            markPolicy = prepared.evidence;
            reportRelativeMarkReview(row, markPolicy, baselineMarkBlocked || cropReportedMarkClearance);
          } else if (row.presentationSpec.mark && markFile && !markBlocked) {
            marked = await applyMark();
          }
          const encoded = await timed('format', () => encoder.encodeOutput(
            marked?.result.image.data ?? renderedSize.rgba,
            renderedSize.width,
            renderedSize.height,
            row.presentationSpec.format,
            row.presentationSpec.quality,
          ));
          const finalSha256 = hash(encoded.bytes);

          const path = join(candidateAttempt, item.filenames[index]!);
          await candidate(root, path, Buffer.from(encoded.bytes.buffer, encoded.bytes.byteOffset, encoded.bytes.byteLength));

          const { qualification, spillReference } = await timed('qualification', async () => {
            const diskBytes = new Uint8Array(await readFile(path));
            // The re-decode, its checks and the qualifier run in this slot's qualify worker when there is one;
            // the mark reference stays here because a failed mark-product check keeps it for the spill evidence.
            let markReference: ReturnType<typeof presentationMarkReference> | undefined;
            let markReferenceError: { error: unknown } | undefined;
            try { markReference = marked ? presentationMarkReference(marked.result, encoded) : undefined; }
            catch (error) { markReferenceError = { error }; }
            const qualification = await qualifier.qualify({
              size: renderedSize.name,
              encodedFormat: encoded.format,
              marked: marked ? { width: renderedSize.width, height: renderedSize.height,
                pixelSha256: encoded.format === 'png' ? marked.evidence.mark.alpha.pixelSha256 : '' } : null,
              checksOnly: markReferenceError !== undefined,
              input: {
                encodedBytes: diskBytes,
                expectedFormat: row.presentationSpec.format,
                expectedSize: { width: renderedSize.width, height: renderedSize.height },
                backgroundRgb,
                targetFill,
                ...(renderedSize.expectedSubjectCenterY !== undefined ? { expectedSubjectCenterY: renderedSize.expectedSubjectCenterY } : {}),
                canvasAlpha: renderedSize.canvasAlpha,
                shadowFootprint: renderedSize.shadowFootprint,
                markReference,
                expectedFramingBox: cropAnchor?.mode === 'linked' ? cropAnchor.transform.placedBox : renderedSize.expectedFramingBox,
                segmentationStatus: rendered.segmentationStatus,
                segmentationReason: rendered.segmentationReason,
                sourceBorderContact: rendered.sourceBorderContact,
                sourceCutoutCoverage: rendered.sourceCutoutCoverage,
                sourceCutoutNormBbox: rendered.sourceCutoutNormBbox,
                sourceEnvelope: rendered.sourceEnvelope,
                sourceSize: { width: rendered.width, height: rendered.height },
                ...(itemFeasibility ? { feasibility: itemFeasibility } : {}),
                ...(itemHardwareAudit ? { hardwareAudit: itemHardwareAudit } : {}),
                ...(itemPatchMetrics ? { patchMetrics: itemPatchMetrics } : {}),
              },
            });
            if (markReferenceError || !qualification) throw markReferenceError ? markReferenceError.error : new Error('Qualification returned no result.');
            const spillReference = qualification.checks.some(check => check.check === 'mark-product' && !check.passed)
              ? markReference : undefined;
            return { qualification, spillReference };
          });

          if (qualification.verdict !== 'pass') {
            for (const reasonText of qualification.reasons) {
              exception(row, 'qc', 'qualification:' + reasonText, {
                size: renderedSize.name,
                qualification,
              }, true);
            }
          }

          let encodedMarkBefore: (BatchArtifact & { region: Rect }) | undefined;
          if (spillReference) {
            const { region, unmarked } = spillReference;
            const bytes = await encoder.encodePng({ width: region.width, height: region.height, data: unmarked });
            const before = join(work, `branding-no-logo-${renderedSize.name}.png`);
            await batchWrite(root, before, bytes);
            encodedMarkBefore = { region, path: relative(root, before), sha256: hash(bytes) };
          }

          let beforeDetailSha256: string | undefined;
          // Keep a close-up for the fallback overview and each size that needs its own review.
          if (marked && (row.outputs.length === 0
            || row.exceptions.some(entry => entry.blocking && exceptionSize(entry) === renderedSize.name))) {
            const detail = crop({ width: renderedSize.width, height: renderedSize.height, data: marked.result.unmarked },
              marked.evidence.mark.inspectionBox);
            const bytes = await encoder.encodePng(detail);
            await batchWrite(root, join(row.evidenceDirectory, brandingDetailFile(renderedSize.name)), bytes);
            beforeDetailSha256 = hash(bytes);
          }

          row.outputs.push({
            size: renderedSize.name,
            path: relative(root, path),
            sha256: finalSha256,
            encoder: encoded.encoder,
            evidence: {
              ...(marked ? { mark: { ...marked.evidence, ...(beforeDetailSha256 ? { beforeDetailSha256 } : {}) } } : {}),
              ...(markPolicy ? { markPolicy } : {}),
              ...(baseline ? { baseline } : {}),
              ...(cropAnchor ? { cropAnchor } : {}),
              ...(encodedMarkBefore ? { encodedMarkBefore } : {}),
              qualification,
            },
          });
        } catch (error) {
          if (environmentError(error)) throw error;
          exception(
            row,
            error instanceof StageFailure ? error.stage : stage,
            error instanceof StageFailure ? error.reason : message(error),
            relativePlan ? { size: renderedSize.name, markPolicy: relativePlan,
              detail: error instanceof StageFailure ? error.evidence : { directory: row.evidenceDirectory } }
              : sizedFailureEvidence(renderedSize.name, error instanceof StageFailure ? error.evidence : { directory: row.evidenceDirectory }),
          );
        }
      }

      const qualifications = row.outputs.map(outputQualification).filter((q): q is ProductQualificationResult => q !== null);
      const needsCleanSource = itemFeasibility?.feasibilityClass === 'needs-clean-source'
        || qualifications.some(q => q.feasibilityStatus === 'needs-clean-source')
        || row.exceptions.some(isCleanSourceException);
      const hardwareViolated = hardwareAuditViolated(itemHardwareAudit)
        || qualifications.some(q => q.checks.some(check => check.check === 'hardware' && !check.passed));
      if (needsCleanSource && !row.exceptions.some(isCleanSourceException)) {
        exception(row, 'feasibility', 'needs-clean-source:' + (itemFeasibility?.reasonCode ?? 'unrecoverable'),
          { feasibility: itemFeasibility }, true);
      }
      if (hardwareViolated && !row.exceptions.some(entry => entry.stage === 'hardware' || entry.reason.includes('hardware('))) {
        exception(row, 'hardware', 'hardware-inventory:' + (itemHardwareAudit?.reason ?? 'violation'),
          { hardwareAudit: itemHardwareAudit }, true);
      }
      const completeOutputs = row.outputs.length === rendered.sizes.length && row.outputs.length > 0;
      const hasBlocking = row.exceptions.some(e => e.blocking);
      const allCardPass = completeOutputs
        && !hasBlocking
        && !needsCleanSource
        && !hardwareViolated
        && qualifications.length === row.outputs.length
        && qualifications.every(q => q.verdict === 'pass' && q.tierVerdicts.marketplaceCard === 'pass');
      const allStrictPass = allCardPass && qualifications.every(q => q.tierVerdicts.strictNative === 'pass');
      row.status = row.outputs.length === 0 ? 'error' : !completeOutputs || hasBlocking || needsCleanSource || hardwareViolated ? 'held' : 'prepared';
      row.approvedForRelease = row.status === 'prepared' && allCardPass;
      const { maxEnlargement } = row.presentationSpec;
      const enlargement = Math.max(0, ...rendered.sizes.map(size => size.marketplaceOutput.verdict.rules.find(rule => rule.rule === 'enlargement')?.value ?? 0));
      // Asked last, so this reason alone marks a picture that is finished and passed every other check.
      if (row.approvedForRelease && maxEnlargement !== undefined && enlargement > maxEnlargement + 1e-6) {
        exception(row, 'qc', `enlargement(needs=${enlargement.toFixed(2)}x,limit=${maxEnlargement.toFixed(2)}x)`, { needs: enlargement, limit: maxEnlargement });
        row.status = 'held';
        row.approvedForRelease = false;
      }
      if (row.status === 'held' && rendered.holdReason) row.holdReason = rendered.holdReason;
      row.tierVerdicts = {
        marketplaceCard: row.approvedForRelease ? 'pass' : 'held',
        strictNative: row.approvedForRelease && allStrictPass ? 'pass' : 'held',
      };
      row.feasibilityStatus = needsCleanSource
        ? 'needs-clean-source'
        : row.tierVerdicts.marketplaceCard === 'pass'
          ? 'auto-ready'
          : 'review-touchup';
    } else {
      const sized = await timed('graphics', () => sizeOutputs(separated.source, context));
      for (let index = 0; index < sized.length; index++) {
        const itemOutput = sized[index]!;
        const relativePlan = markBinding?.relative ? relativeMarkPlan(markBinding, itemOutput.size) : null;
        if (!itemOutput.source) {
          exception(row, 'graphics', 'size-withheld:' + itemOutput.size,
            relativePlan ? { sizing: itemOutput.evidence, markPolicy: relativePlan } : itemOutput.evidence);
          continue;
        }
        try {
          let checkedClearance: CheckedMarkClearance | undefined;
          const applyMark = () => timed('mark', () => markOutput(itemOutput, context, checkedClearance));
          const markMaster = context.packedMarkMaster;
          const fit = itemOutput.fit;
          const prepared = relativePlan ? await prepareRelativeMark(relativePlan, (box, placement) => {
            if (!markMaster || !fit) return 'mark-clearance-unverified';
            if (!packedMarkOverlapsSubject(markMaster, fit.transform, box)) return null;
            if (approvedMark) {
              checkedClearance = checkPresentationMarkInkClearance(approvedMark, placement, fit.transform.canvas,
                packedMarkProductAt(markMaster, fit.transform, box), PRESENTATION_MARK_CLEARANCE_PX) ?? undefined;
            }
            return checkedClearance ? null : 'mark-clearance';
          }, applyMark) : null;
          if (prepared) reportRelativeMarkReview(row, prepared.evidence);
          const marked = prepared ? prepared.output ?? itemOutput : await applyMark();
          const final = await timed('format', () => encodeFinal(marked.source, row.presentationSpec));
          const path = join(candidateAttempt, item.filenames[index]!);
          await candidate(root, path, final.bytes);
          row.outputs.push({ size: itemOutput.size, path: relative(root, path), sha256: final.sha256, encoder: final.encoder,
            evidence: prepared ? { sizing: itemOutput.evidence, ...(prepared.output ? { mark: prepared.output.evidence } : {}),
              markPolicy: prepared.evidence } : marked.evidence });
        } catch (error) {
          if (environmentError(error)) throw error;
          exception(
            row,
            error instanceof StageFailure ? error.stage : stage,
            error instanceof StageFailure ? error.reason : message(error),
            relativePlan ? { size: itemOutput.size, markPolicy: relativePlan,
              detail: error instanceof StageFailure ? error.evidence : { directory: row.evidenceDirectory } }
              : sizedFailureEvidence(itemOutput.size, error instanceof StageFailure ? error.evidence : { directory: row.evidenceDirectory }),
          );
        }
      }
      const needsCleanSource = itemFeasibility?.feasibilityClass === 'needs-clean-source'
        || row.exceptions.some(isCleanSourceException);
      const hardwareViolated = hardwareAuditViolated(itemHardwareAudit);
      if (needsCleanSource && !row.exceptions.some(isCleanSourceException)) {
        exception(row, 'feasibility', 'needs-clean-source:' + (itemFeasibility?.reasonCode ?? 'unrecoverable'),
          { feasibility: itemFeasibility }, true);
      }
      if (hardwareViolated) {
        exception(row, 'hardware', 'hardware-inventory:' + (itemHardwareAudit?.reason ?? 'violation'),
          { hardwareAudit: itemHardwareAudit }, true);
      }
      row.status = row.outputs.length === 0 ? 'error'
        : row.outputs.length < sized.length || row.exceptions.some(e => e.blocking) || needsCleanSource || hardwareViolated ? 'held' : 'prepared';
      row.approvedForRelease = false;
      row.tierVerdicts = { marketplaceCard: 'held', strictNative: 'held' };
      row.feasibilityStatus = needsCleanSource ? 'needs-clean-source' : 'review-touchup';
    }
  } catch (error) {
    if (environmentError(error)) throw error;
    exception(
      row,
      error instanceof StageFailure ? error.stage : stage,
      error instanceof StageFailure ? error.reason : message(error),
      error instanceof StageFailure ? error.evidence : { directory: row.evidenceDirectory },
    );
    row.tierVerdicts = { marketplaceCard: 'held', strictNative: 'held' };
    row.feasibilityStatus = itemFeasibility?.feasibilityClass === 'needs-clean-source' || row.exceptions.some(isCleanSourceException)
      ? 'needs-clean-source' : 'review-touchup';
  }
  row.complete = true;
}

// ── 6. Batch Entry Point ─────────────────────────────────────────────────────

interface CohortCatalogueOptions {
  readonly cohort: { readonly input: string; readonly out: string; readonly census: string;
    readonly artwork: string; readonly workerImage: string; readonly railExtrusion: boolean;
    readonly ghostSuppression: boolean; readonly toneHarmonisation: boolean };
}

/** How long one cleanup step (a child or decoder close, the batch-lock release) may take before it is reported. */
const CLEANUP_STAGE_MS = 20_000;

/**
 * Runs one named cleanup step under a deadline. A step that does not settle in time is logged by name and rejects, so
 * the caller moves on (and still releases the batch lock) instead of waiting on a promise nothing will resolve.
 */
function cleanupStage(stage: string, run: () => Promise<void>, log: (line: string) => void, timeoutMs = CLEANUP_STAGE_MS): Promise<void> {
  return new Promise<void>((accept, reject) => {
    const timer = setTimeout(() => {
      const error = new Error(`Catalogue cleanup: ${stage} did not settle within ${timeoutMs / 1000} s`);
      log(error.message + '.');
      reject(error);
    }, timeoutMs);
    Promise.resolve().then(run).then(accept, reject).finally(() => clearTimeout(timer));
  });
}

export function runCatalogue(options: CohortCatalogueOptions): Promise<string>;
export function runCatalogue(options: Options, log?: (line: string) => void): Promise<Manifest | null>;
export function runCatalogue(options: RoleCatalogueOptions, log?: (line: string) => void): Promise<RoleBatchResult | null>;
export async function runCatalogue(
  options: Options | RoleCatalogueOptions | CohortCatalogueOptions,
  log: (line: string) => void = console.log,
): Promise<Manifest | RoleBatchResult | string | null> {
  if ('cohort' in options) {
    const { removeCatalogueCohortMask } = await import('./cohortMaskIO');
    const { input, out, census, artwork, workerImage, railExtrusion, ghostSuppression, toneHarmonisation } = options.cohort;
    return removeCatalogueCohortMask(input, out, census, artwork, workerImage, {
      railExtrusion, ghostSuppression, toneHarmonisation, verifyCohortFill: ghostSuppression,
    });
  }
  if ('program' in options) {
    const programPath = await batchInput(options.program);
    const destination = refuseHeldOutPath(await outputPath(refuseHeldOutPath(options.out)));
    if (inside(destination, programPath)) throw new CatalogueUsageError('--out must be separate from the program');
    const { runRoleProgramBatch } = await import('./roleProgramBatch');
    const result = await runRoleProgramBatch({
      program: await readJson(programPath), assets: options.assets, destination, names: options.photos,
      dryRun: options.dryRun, resume: options.resume ?? false, fresh: options.fresh ?? false, continueSame: true, log,
      ...(options.concurrency !== undefined ? { concurrency: options.concurrency } : {}),
    });
    if (result) log(JSON.stringify({
      count: result.photos.length + result.failedInputs.length,
      clean: result.summary.cleanCount,
      needsCheck: result.photos.length - result.summary.cleanCount + result.failedInputs.length,
      tokensUsed: result.tokensUsed,
      providerCalls: result.providerCalls,
      spendMicros: result.spendMicros,
      ...(result.tally ? { thisRun: result.tally } : {}),
    }));
    return result;
  }
  // One machine reading serves the automatic session count and the `Editor sessions` log line, so the line always
  // explains the count. Available bytes are what the OS can hand back; macOS freemem() alone reads far lower.
  const parallelism = availableParallelism(), availableBytes = process.availableMemory?.() ?? freemem();
  const requestedConcurrency = prepareConcurrency(options.concurrency, { parallelism: () => parallelism, availableBytes: () => availableBytes });
  const hero = options.hero ? await readHeroSpec(options.hero) : null;
  const specFile = options.spec ? await batchInput(options.spec) : hero?.source;
  if (!specFile) throw new CatalogueUsageError('--spec or --hero is required');
  const input = await readJson(options.listings);
  const spec = hero ? (options.spec ? mergeHeroSpec(hero.spec, await readJson(specFile)) : hero.spec) : parseSpec(await readJson(specFile));
  const heroReport: HeroSpecReport | null = hero ? { sourceSha256: hero.sourceSha256, facts: hero.facts,
    derivedSpec: hero.spec, warnings: heroSpecWarnings(spec, hero.facts) } : null;
  for (const warning of heroReport?.warnings ?? []) log(warning);
  if (options.hardwareTone && spec.stages.tone !== 'match') throw new CatalogueUsageError('--tone-anchors=hardware requires stages.tone set to match');
  if (options.hardwareTone && options.toneScope === 'whole-set') throw new CatalogueUsageError('Hardware anchors cannot be combined with whole-set tone');
  if (options.comparableViewsPath && (spec.stages.tone !== 'match' || options.toneScope === 'whole-set')) {
    throw new CatalogueUsageError('Comparable views require product-group tone matching');
  }
  const listings = parseListings(input), planned = planImages(listings, spec), selected = selectImages(planned, options);
  for (const item of planned) refuseHeldOutPath(item.image.path);
  const viewFile = options.comparableViewsPath ? await readComparableViewLabels(options.comparableViewsPath,
    new Set(planned.map(({ image }) => image.path))) : null;
  const views = viewFile?.labels;
  const annotatedListings = views && new Set(planned.filter(({ image }) => views.has(image.path)).map(({ listing }) => listing.id));
  const sampleLabels = ({ image, listing }: PlannedImage, approval?: ComparableViewApproval) => {
    if (annotatedListings?.has(listing.id)) {
      return { productGroup: 'listing:' + listing.id, comparableView: effectiveComparableView(views?.get(image.path), approval) };
    }
    return { productGroup: productToneGroup(image.path) };
  };
  const assets = await batchInput(options.assets), root = refuseHeldOutPath(await outputPath(refuseHeldOutPath(options.out)));
  const listingsFile = await realpath(options.listings);
  if (inside(assets, root) || inside(root, assets) || inside(root, specFile) || inside(root, listingsFile)
    || (hero && inside(root, hero.source))) {
    throw new CatalogueUsageError('--out must be separate from assets, listings, spec and hero');
  }
  const ready = await preflight(spec, specFile, log, builtinStages, options.hardwareTone);
  if (ready.markFile && inside(root, ready.markFile)) throw new CatalogueUsageError('--out must be separate from the supplied mark');
  const markBytes = ready.markFile ? await readFile(await batchInput(ready.markFile)) : null;
  const markSha256 = markBytes ? hash(markBytes) : null;
  if ((spec.stages.separation === 'editor' || spec.mark?.mode === 'relative') && markSha256 !== (ready.mark?.sha256 ?? null)) {
    throw new CatalogueUsageError('The supplied mark changed during preflight. Check the mark and rerun.');
  }
  const markSize = ready.mark ? { width: ready.mark.raster.width, height: ready.mark.raster.height } : null;
  const markBinding = spec.mark && markSha256 && markSize
    ? bindPresentationMark(spec.mark, markSha256, markSize, spec.sizes) : null;
  const specSha256 = hash(canonical({ spec, markSha256 }));
  const listingRenderDigests = new Map(listings.map(listing => [listing.id, listingRenderDigest(listing)]));
  const toneMode = spec.stages.tone !== 'match' ? 'none' : options.hardwareTone ? 'hardware' : options.toneScope ?? 'product-groups';
  const legacyExact = RENDER_REVISION === 1 && toneMode === 'none';
  const identify = (item: PlannedImage, loaded: Awaited<ReturnType<typeof sourceFor>>, toneAdjustment: ImageToneAdjustment | null,
    approval?: ComparableViewApproval, cleanedSourceSha256: string | null = null) =>
    identityFor(item, loaded, spec, specSha256, listingRenderDigests.get(item.listing.id)!, {
      toneMode, toneLabels: toneMode === 'none' ? null : sampleLabels(item, approval), markSize,
      ...(approval ? { comparableViewApproval: approval } : {}),
    }, toneAdjustment, cleanedSourceSha256);
  // Which run an output folder holds. Photo files are left out: a changed photo is prepared again, not a different run.
  const settingsSha256 = hash(canonical({ specSha256, toneMode, input,
    comparableViews: options.comparableViewsPath ? hash(await batchRead(options.comparableViewsPath)) : null }));
  let resume = options.resume;
  const canReuse = async (item: PlannedImage, identity: CatalogueRenderIdentity, row: ImageRow | undefined): Promise<boolean> => {
    if (!row || !shouldResume(resume, options.only, item.listing.id, identity, row, legacyExact)) return false;
    if (!Array.isArray(row.outputs) || !row.outputs.length) return false;
    if (row.status === 'prepared' && row.outputs.length !== spec.sizes.length) return false;
    const names = new Map(spec.sizes.map((size, index) => [size.name, item.filenames[index]]));
    const artifacts: BatchArtifact[] = [...row.outputs];
    for (const output of row.outputs) {
      if (!output || typeof output.path !== 'string' || names.get(output.size) !== basename(output.path)) return false;
      names.delete(output.size);
      const before = isRecord(output.evidence) ? output.evidence.encodedMarkBefore : undefined;
      if (before !== undefined) {
        if (!isRecord(before) || typeof before.path !== 'string' || typeof before.sha256 !== 'string') return false;
        artifacts.push({ path: before.path, sha256: before.sha256 });
      }
    }
    return verifyBatchArtifacts(root, artifacts);
  };
  log(`${listings.length} listings; ${planned.length} images; ${selected.length} selected; ${spec.sizes.length} sizes. Provider requests/spend: 0/0.`);

  let existing = false;
  try {
    await stat(root);
    existing = true;
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  if (existing && !options.resume && !options.fresh && !options.only.length) {
    const marker = await checkMarker();
    if (marker && marker.settingsSha256 === undefined) {
      throw new CatalogueUsageError('--out was made before runs recorded their settings; add --resume once to keep its finished photos, '
        + 'or --fresh to prepare every photo again');
    }
    if (marker && marker.settingsSha256 !== settingsSha256) {
      throw new CatalogueUsageError('--out holds a run with different settings or listings; use --resume to continue it with these, '
        + '--fresh to prepare every photo again, --only for some listings, or a new directory');
    }
    if (marker) log('Continuing the run in --out: finished photos are kept. Use --fresh to prepare every photo again.');
    resume = true;
  }
  async function checkMarker(): Promise<Record<string, unknown> | null> {
    const marker = await readJson(join(root, 'catalogue.json')).catch(error => { if (!missing(error)) throw error; });
    if (!marker) {
      if ((await readdir(root)).some(name => name !== '.batch-locks' && name !== 'catalogue.lock' && name !== '.batch-pending')) {
        throw new CatalogueUsageError('Output is not a catalogue for this assets root; use a fresh --out');
      }
      return null;
    }
    if (!isRecord(marker) || marker.schema !== REVISION || marker.assets !== assets) {
      throw new CatalogueUsageError('Output is not a catalogue for this assets root; use a fresh --out');
    }
    return marker;
  }

  if (options.dryRun) {
    const saved = existing && await checkMarker() ? (await retainedRows(root, false)).rows : [];
    log('Dry run: no outputs written. Sources are hashed, not decoded; image quality and codec admission are unchecked.');
    if (toneMode !== 'none') log('Tone targets and reuse are determined after source analysis.');
    log('Presentation: ' + json({
      background: spec.background,
      ...(spec.shadow ? { shadow: spec.shadow } : {}),
      framing: spec.framing,
      sizes: spec.sizes,
      format: spec.format,
      quality: spec.quality,
      stages: spec.stages,
    }).trim());
    for (const item of selected) {
      const source = await sourceFor(assets, item), previous = saved.find(row => row.imageId === item.id);
      const approval = verifyComparableView(views?.get(item.image.path), source.sourceSha256);
      // Dry runs do not decode; a release made from a cleaned copy of this exact file is checked under its recorded key.
      const recordedClean = previous && previous.sourceSha256 === source.sourceSha256 ? cleanedSourceOf(previous) : null;
      const reuse = toneMode === 'none' && previous && await canReuse(item, identify(item, source, null, undefined, recordedClean), previous);
      log(JSON.stringify({
        listingId: item.listing.id,
        imageId: item.id,
        source: item.image.path,
        ...(approval ? { comparableViewApproval: approval } : {}),
        action: reuse ? 'reuse' : source.sourceError ? 'source-error' : previous ? 'retry' : 'prepare',
        reason: source.sourceError ?? (reuse ? 'unchanged render inputs and verified output hashes' : previous?.status === 'error' ? 'previous attempt failed' : 'new, changed, forced or damaged output'),
        filenames: item.filenames,
        outputs: reuse ? previous.outputs.map(output => output.path) : [],
      }));
    }
    return null;
  }

  await mkdir(root, { recursive: true });
  const release = await batchLock(root);
  const sessions: CatalogueEditorSession[] = [];
  const qualifiers: OutputQualifier[] = [];
  let encodePool = null as ReleaseEncoder | null;
  let primaryFailure = false;
  let cleanupFailure: AggregateError | null = null;
  let outcome: Manifest | undefined;
  const losses = new WorkerLosses(log), tally = emptyTally();
  // The guard's resume answers live beside the stage journals and are keyed by content, so a changed file is a miss.
  const markGuard = createPrepareMarkGuard(planned.length, {
    // --fresh takes no earlier answer either.
    read: async name => options.fresh ? null : (await batchRead(join(root, 'mark-guard', name), 4 * 1024 ** 2).catch(error => { if (missing(error)) return null; throw error; }))?.toString('utf8') ?? null,
    write: async (name, text) => { await directory(join(root, 'mark-guard')); await batchWrite(join(root, 'mark-guard'), name, text); },
  });
  try {
    const marker = await checkMarker();
    // A run over some listings (--only) must not relabel a folder whose other photos were made with other settings.
    if (!marker || (marker.settingsSha256 !== settingsSha256 && !options.only.length)) {
      await batchJson(root, 'catalogue.json', { schema: REVISION, assets, settingsSha256 });
    }
    await clearPendingBatchWrites(root);
    await directory(join(root, 'stages'));
    await directory(join(root, 'candidates'));
    const { rows: savedRows, listingSnapshots, journal } = await retainedRows(root);
    const saved = { rows: savedRows, listingSnapshots };
    const snapshots: Record<string, Listing> = { ...saved.listingSnapshots };
    for (const listing of listings) snapshots[hash(canonical(listing))] = listing;
    const rows = new Map(saved.rows.filter(row => planned.some(item => item.id === row.imageId)).map(row => [row.imageId, row]));
    const implementation = spec.stages.separation === 'marketplace-cpu' && !options.only.length
      ? await cpuSeparationImplementation() : undefined;
    const cpuCheckpoint = implementation ? { storage: new SeparationCheckpoints(root), implementation } : undefined;
    let skipped = 0;
    const durableSnapshots = new Set<string>();

    const needsEditor = (selected.length > 0 || spec.stages.tone === 'match')
      && (spec.stages.separation === 'editor' || (spec.stages.tone === 'match' && !options.hardwareTone));
    const concurrency = needsEditor && spec.stages.separation !== 'marketplace-cpu'
      ? Math.max(1, Math.min(requestedConcurrency, spec.stages.tone === 'match' ? planned.length : selected.length)) : 1;
    const affinity = new Map<string, number>();
    if (needsEditor) {
      const startupStart = performance.now();
      const started = await Promise.allSettled(Array.from({ length: concurrency }, async (_, index) => {
        // Parallel slots also qualify their written outputs in their own child, off this thread.
        const qualify = concurrency > 1 ? startQualifyWorker(reason => log(`Qualify worker ${index + 1} unavailable; qualifying in-process: ${reason}`)) : null;
        if (qualify) qualifiers[index] = qualify;
        await Promise.all([qualify?.warm(), (async () => { sessions[index] = await startSupervisedCatalogueEditorSession(losses); })()]);
      }));
      const failed = started.find(result => result.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
      // Parallel slots also encode their candidates and evidence off this thread, which serves every slot.
      if (concurrency > 1) {
        encodePool = startReleaseEncodePool(releaseEncodePoolSize(concurrency, parallelism),
          { onFallback: reason => log(`Release encode: ${reason}; encoding in-process.`) });
      }
      log(`Editor sessions: ${concurrency}; requested ${options.concurrency ?? 'auto'}; available CPUs ${parallelism}; available bytes ${availableBytes}; startup ${((performance.now() - startupStart) / 1000).toFixed(3)} s.`);
    }

    const toneAdjustments = new Map<string, ImageToneAdjustment>();
    const tonePassMs = new Map<string, number>();
    const photoRetries = new Map<string, number>();
    const countRetries = (item: PlannedImage, used: number) => {
      if (used) photoRetries.set(item.id, (photoRetries.get(item.id) ?? 0) + used);
    };
    /** Photos whose worker died on every try during tone planning, with the reason; they are not sent again to render. */
    const setAside = new Map<string, string>();
    const onSession = async <T>(item: PlannedImage, session: CatalogueEditorSession | null | undefined, work: () => Promise<T>): Promise<T> => {
      session?.beginPhoto?.(item.image.path);
      const before = session?.workerRetries?.() ?? 0;
      try { return await work(); }
      finally { countRetries(item, (session?.workerRetries?.() ?? 0) - before); }
    };
    const toneAnalysisFailed = (item: PlannedImage, error: unknown) => {
      if (environmentError(error)) throw error;
      if (error instanceof WorkerLostError) setAside.set(item.id, error.message);
    };

    const toneSourceHashes = new Map<string, string | null>();
    const toneApprovals = new Map<string, ComparableViewApproval>();
    const bindToneSource = (item: PlannedImage, sha256: string | null) => {
      const approval = verifyComparableView(views?.get(item.image.path), sha256);
      if (approval) toneApprovals.set(item.id, approval);
      return approval;
    };
    const recheckToneSources = async () => {
      const changed = new Set<string>();
      if (!toneApprovals.size) return changed;
      // Check the measurement snapshot before it can inform other sources' targets.
      for (const item of planned) {
        const approval = toneApprovals.get(item.id);
        if (approval?.status !== 'verified') continue;
        const current = recheckComparableView(approval, (await sourceFor(assets, item)).sourceSha256);
        if (current === approval) continue;
        toneApprovals.set(item.id, current);
        changed.add(item.id);
      }
      return changed;
    };
    const approvalReport = () => viewFile?.schema
      ? { comparableViewsSchema: viewFile.schema, comparableViewApprovals: Object.fromEntries(planned.flatMap(item => {
        const approval = toneApprovals.get(item.id);
        return approval ? [[item.id, approval]] : [];
      })) } : {};
    const captureIdentities = new Map<string, string>();
    const captureIdentityFor = (bytes: Uint8Array, sourceSha256: string) => {
      const cached = captureIdentities.get(sourceSha256);
      if (cached) return cached;
      const decoded = decodeSource(bytes);
      // The editor can read formats the CPU decoder declines. Equal files still prove identity.
      const identity = decoded.ok ? decodedToneCaptureIdentity(decoded.source) : 'encoded:' + sourceSha256;
      captureIdentities.set(sourceSha256, identity);
      return identity;
    };
    // Learn the set's corner marks before tone planning, so tone samples and analyses read the cleaned sources.
    const markGuardStart = performance.now();
    const supportsMarkGuard = (path: string) => /\.(png|jpe?g)$/iu.test(path);
    await markGuard.learn({
      paths: planned.map(item => item.image.path).filter(supportsMarkGuard),
      assetsRoot: assets,
      maxSourceBytes: MAX_SOURCE_BYTES,
    });
    let markGuardMs = performance.now() - markGuardStart;
    let markGuardChecks = 0;
    const NOT_CLEANED: CleanSourceResult = { bytes: null, cleanedSha256: null, finding: null, findings: [] };
    const cleanMark = async (source: Buffer | null, path: string, slotClean?: CleanSourceOffload): Promise<CleanSourceResult> => {
      if (!source || !supportsMarkGuard(path)) return NOT_CLEANED;
      // A parallel slot cleans in its own child; the guard serializes whatever it must clean in-process.
      const start = performance.now();
      const result = await markGuard.cleanSource(source, slotClean);
      markGuardChecks++;
      markGuardMs += performance.now() - start;
      return result;
    };
    // Tone planning cleans each source once; row processing takes that result back while the file is unchanged.
    const MAX_HELD_CLEANED_BYTES = 256 * 1024 ** 2;
    const plannedCleans = new Map<string, { sourceSha256: string; result: CleanSourceResult; retainedBytes: number }>();
    let heldCleanedBytes = 0;
    const cleanForTone = async (item: PlannedImage, source: Buffer, sourceSha256: string, worker: number) => {
      const result = await cleanMark(source, item.image.path, qualifiers[worker]?.clean);
      const prior = plannedCleans.get(item.id);
      if (prior) { heldCleanedBytes -= prior.retainedBytes; plannedCleans.delete(item.id); }
      const buffers = new Set([result.bytes?.buffer, result.grownMask?.buffer]);
      const size = [...buffers].reduce((total, buffer) => total + (buffer?.byteLength ?? 0), 0);
      if (heldCleanedBytes + size <= MAX_HELD_CLEANED_BYTES) {
        plannedCleans.set(item.id, { sourceSha256, result, retainedBytes: size });
        heldCleanedBytes += size;
      }
      // Tone planning reads pre-fallback pixels so a newly cleaned photo cannot move its group's shared tone target.
      if (result.toneInput === 'original') return { bytes: source, sha256: sourceSha256, fileName: basename(item.image.path) };
      return {
        bytes: result.bytes ?? source,
        sha256: result.cleanedSha256 ?? sourceSha256,
        fileName: result.bytes ? basename(item.image.path).replace(/\.[^.]+$/u, '') + '.png' : basename(item.image.path),
      };
    };
    const cleanForRow = async (item: PlannedImage, source: Buffer | null, sourceSha256: string | null, slotClean?: CleanSourceOffload) => {
      const kept = plannedCleans.get(item.id);
      if (kept) {
        plannedCleans.delete(item.id);
        heldCleanedBytes -= kept.retainedBytes;
        if (kept.sourceSha256 === sourceSha256) return kept.result;
      }
      return cleanMark(source, item.image.path, slotClean);
    };

    let eligiblePairs = 0;
    if (options.hardwareTone) {
      const samples = await superviseBatch(planned, concurrency, async (item, _index, worker) => {
        affinity.set(item.id, worker);
        const editorSession = sessions[worker];
        const start = performance.now();
        const loaded = await sourceFor(assets, item);
        const approval = bindToneSource(item, loaded.sourceSha256);
        toneSourceHashes.set(item.id, loaded.sourceSha256);
        let evidence = NO_HARDWARE_EVIDENCE;
        let captureIdentity: string | undefined;
        if (loaded.source && loaded.sourceSha256 && /\.(png|jpe?g)$/iu.test(item.image.path)) {
          const effective = await cleanForTone(item, loaded.source, loaded.sourceSha256, worker);
          if (editorSession) {
            try {
              const analyzed = await onSession(item, editorSession, () => editorSession.analyzeSource({ bytes: effective.bytes,
                fileName: effective.fileName, cacheKey: effective.sha256, hardwareTone: true }));
              evidence = analyzed.anchorEvidence ?? NO_HARDWARE_EVIDENCE;
              captureIdentity = captureIdentityFor(effective.bytes, effective.sha256);
            } catch (error) {
              toneAnalysisFailed(item, error);
              // Row processing reports undecodable images and failed cutouts.
            }
          } else {
            const decoded = decodeSource(effective.bytes);
            if (decoded.ok) {
              evidence = measureHardwareTone(decoded.source);
              captureIdentity = captureIdentities.get(effective.sha256) ?? decodedToneCaptureIdentity(decoded.source);
              captureIdentities.set(effective.sha256, captureIdentity);
            }
          }
        }
        tonePassMs.set(item.id, performance.now() - start);
        return { ...evidence, id: item.id, ...sampleLabels(item, approval), ...(captureIdentity ? { captureIdentity } : {}) } satisfies AnchorToneSample;
      });
      const changed = await recheckToneSources();
      const plan = planAnchorToneMatch(samples.filter(sample => !changed.has(sample.id)));
      eligiblePairs = plan.eligibleComparablePairs;
      for (const [id, adj] of plan.adjustments) toneAdjustments.set(id, adj);
      await atomic(root, 'tone-references.json', plan.toneReferences);
      await atomic(root, 'tone-plan.json', {
        schema: 'catalogue-tone-plan-v1',
        scope: 'product-groups',
        toneAnchors: hardwareToneReceipt(plan),
        ...approvalReport(),
        ...(views ? { eligibleComparablePairs: eligiblePairs } : {}),
        anchorEvidence: Object.fromEntries(samples.filter(sample => !changed.has(sample.id))
          .map(({ captureIdentity: _captureIdentity, ...sample }) => [sample.id, sample])),
        adjustments: Object.fromEntries(plan.adjustments),
      });
    } else if (spec.stages.tone === 'match' && needsEditor) {
      const analyzedSamples = await superviseBatch(planned, concurrency, async (item, _index, worker): Promise<ProductToneSample | null> => {
        affinity.set(item.id, worker);
        const editorSession = sessions[worker]!;
        const ext = extname(item.image.path).toLowerCase();
        if (!['.png', '.jpg', '.jpeg'].includes(ext)) return null;
        const loaded = await sourceFor(assets, item);
        const approval = bindToneSource(item, loaded.sourceSha256);
        if (views) toneSourceHashes.set(item.id, loaded.sourceSha256);
        if (!loaded.source || loaded.sourceError || !loaded.sourceSha256) return null;
        const tAnalyze0 = performance.now();
        const effective = await cleanForTone(item, loaded.source, loaded.sourceSha256, worker);
        try {
          const analyzed = await onSession(item, editorSession, () => editorSession.analyzeSource({
            bytes: effective.bytes,
            fileName: effective.fileName,
            cacheKey: effective.sha256,
          }));
          toneSourceHashes.set(item.id, loaded.sourceSha256);
          tonePassMs.set(item.id, performance.now() - tAnalyze0);
          return { ...analyzed.toneSample, id: item.id, ...sampleLabels(item, approval),
            captureIdentity: captureIdentityFor(effective.bytes, effective.sha256) };
        } catch (error) {
          toneAnalysisFailed(item, error);
          // Corrupt or unreadable sources fail cleanly in processRow with row-scoped exceptions.
          return null;
        }
      });
      const samples = analyzedSamples.filter((sample): sample is ProductToneSample => sample !== null);
      const changed = await recheckToneSources();
      const measured = samples.filter(sample => !changed.has(sample.id));
      const plan = planSetToneMatch(measured, { scope: options.toneScope });
      if (views) eligiblePairs = [...plan.groups].reduce((pairs, [key, target]) => key.startsWith('view:')
        ? pairs + target.referenceCount * (target.referenceCount - 1) / 2 : pairs, 0);
      for (const [id, adj] of plan.adjustments) toneAdjustments.set(id, adj);
      await atomic(root, 'tone-references.json', {
        ...plan.toneReferences, rowCount: planned.length, captureCount: plan.toneReferences.captureCount + planned.length - measured.length,
      });
      const comparableViews = views && Object.fromEntries(planned.filter(({ listing }) => annotatedListings?.has(listing.id))
        .map(item => [item.image.path, sampleLabels(item, toneApprovals.get(item.id)).comparableView ?? null]));
      await atomic(root, 'tone-plan.json', {
        schema: 'catalogue-tone-plan-v1',
        scope: options.toneScope ?? 'product-groups',
        targetLuminance: plan.targetLuminance,
        targetNeutralPoint: plan.targetNeutralPoint,
        referenceCount: plan.referenceCount,
        backdropTarget: plan.backdropTarget,
        backdropOutput: 'Source backdrop matching applies where retained. Replacement backgrounds use the presentation colour.',
        groups: Object.fromEntries(plan.groups),
        productGroups: Object.fromEntries(measured.map(sample => [sample.id, sample.productGroup])),
        ...approvalReport(),
        ...(views ? { comparableViews, eligibleComparablePairs: eligiblePairs } : {}),
        adjustments: Object.fromEntries([...plan.adjustments.entries()]),
      });
    }

    const currentRows = (): ImageRow[] => planned.flatMap(item => rows.get(item.id) ?? []);
    const manifest = (): Manifest => {
      // The journal and stage receipts carry resume proof. Existing manifest consumers see the same rows on a fresh render.
      const selectedRows = currentRows().map(({ renderFingerprint: _renderFingerprint, ...row }) => row);
      const listingSnapshots = Object.fromEntries([...new Set(selectedRows.map(row => row.listingSnapshotSha256))].map(key => [key, snapshots[key]!]));
      return {
        schema: 'catalogue-manifest-v1',
        localOnly: true,
        providerRequests: 0,
        providerSpend: 0,
        spec,
        specSha256,
        ...(heroReport ? { hero: heroReport } : {}),
        input,
        rows: selectedRows,
        ...prepareHoldGroups(selectedRows),
        listingSnapshots,
      };
    };
    const checkpoint = async (): Promise<void> => {
      const text = json(manifest());
      if (Buffer.byteLength(text) > 512 * 1024 ** 2) {
        throw new CatalogueUsageError('Persisted manifest exceeds 512 MiB; split listings into separate output shards');
      }
      await atomic(root, 'manifest.json', text);
      await atomic(root, 'summary.json', imageSummary(currentRows(), selected.length, skipped));
    };


    type Completion = { item: PlannedImage; row: ImageRow; sourceSha256: string | null; reused: boolean; unchanged: boolean };
    const previousRows = new Map(rows);
    const processItem = async (item: PlannedImage, editorSession: CatalogueEditorSession | null,
      qualifier: OutputQualifier = inProcessQualifier, encoder: ReleaseEncoder = inThreadEncoder): Promise<Completion> => {
      const start = performance.now();
      const loaded = await sourceFor(assets, item);
      const { source, sourceError, sourceSha256 } = loaded;
      const cleaned = await cleanForRow(item, source, sourceSha256, qualifier.clean);
      const markFindings = cleaned.findings;
      const expectedMarkFindings = markFindingKey(markFindings);
      const hasCurrentMarkFindings = (row: ImageRow) => markFindingKey(row.exceptions.filter(isPrepareMarkFinding)) === expectedMarkFindings;
      let approval = toneApprovals.get(item.id) ?? bindToneSource(item, sourceSha256);
      if (toneSourceHashes.has(item.id) && sourceSha256 !== toneSourceHashes.get(item.id)) {
        if (!approval) {
          throw new CatalogueUsageError('Source changed during ' + (options.hardwareTone ? 'hardware tone' : 'tone')
            + ' planning: ' + item.image.path + '. Rerun with --resume.');
        }
        approval = recheckComparableView(approval, sourceSha256);
        toneAdjustments.delete(item.id);
      }
      const itemToneAdj = toneAdjustments.get(item.id) ?? null;
      const identity = identify(item, loaded, itemToneAdj, approval, cleaned.cleanedSha256);
      const previous = previousRows.get(item.id);
      let row = await recoverAttempt(root, item.id, async completed => completed.evidenceDirectory !== previous?.evidenceDirectory
        && completed.fingerprint === identity.fingerprint && hasCurrentMarkFindings(completed) && canReuse(item, identity, completed));
      if (!row && previous && hasCurrentMarkFindings(previous) && await canReuse(item, identity, previous)) {
        if (previous.fingerprint === identity.fingerprint) {
          return { item, row: previous, sourceSha256, reused: true, unchanged: true };
        }
        row = {
          ...previous, ...identity,
          listingSnapshotSha256: hash(canonical(item.listing)),
          renderOrigin: previous.renderOrigin ?? { fingerprint: previous.fingerprint, listingSnapshotSha256: previous.listingSnapshotSha256 },
        };
      }
      const reused = row !== null && row !== undefined;
      if (!row) {
        const preToneMs = tonePassMs.get(item.id) ?? 0;
        const newRow = () => {
          const row = rowFor(item, identity, sourceSha256, spec);
          if (approval) {
            row.comparableViewApproval = approval;
            const reason = approvalReason(approval);
            if (reason) exception(row, 'comparable-view', reason, approval, false);
          }
          if (preToneMs > 0) row.timingsMs.tone = preToneMs;
          return row;
        };
        // The row keeps the original file digest; only the rendered source is the cleaned copy.
        const rendered = cleaned.bytes ? Buffer.from(cleaned.bytes.buffer, cleaned.bytes.byteOffset, cleaned.bytes.byteLength) : source;
        const lost = setAside.get(item.id);
        for (let retry = 0; ; retry++) {
          const attempt = row = newRow();
          if (lost) {
            exception(attempt, 'worker', lost, null);
            attempt.complete = true;
            break;
          }
          await onSession(item, editorSession, () => processRow(item, attempt, rendered, sourceError, root, markBytes, ready.mark, markBinding,
            editorSession, itemToneAdj, cpuCheckpoint, markFindings, cleaned.cleanedSha256, qualifier, encoder));
          // An editor session retries its own worker. The CPU cutout process fails the whole row, so the row runs again, in a new attempt folder.
          const reason = lostCutoutProcess(attempt);
          if (!reason) {
            // An editor session may exist only to plan tone here, so it says nothing about the cutout process.
            if (spec.stages.separation === 'marketplace-cpu') losses.answered();
            break;
          }
          if (retry >= losses.retries) {
            losses.setAside(item.image.path, reason);
            break;
          }
          losses.retrying(item.image.path, reason, retry + 1);
          countRetries(item, 1);
        }
        const retries = photoRetries.get(item.id);
        if (retries) row.workerRetries = retries;
        row.timingsMs.total = performance.now() - start + preToneMs;
        if (row.evidenceDirectory) await batchJson(root, join(row.evidenceDirectory, 'row.json'), row);
      }
      return { item, row, sourceSha256, reused, unchanged: false };
    };
    const publish = async ({ item, row, sourceSha256, reused, unchanged }: Completion): Promise<void> => {
      if (reused) { skipped++; tallyAlreadyDone(tally, row.status === 'held'); }
      if (unchanged) return;
      if (!durableSnapshots.has(row.listingSnapshotSha256)) {
        await batchJson(root, 'listing-' + row.listingSnapshotSha256 + '.json', item.listing);
        durableSnapshots.add(row.listingSnapshotSha256);
      }
      await journal.append({
        key: row.imageId, inputSha256: sourceSha256, configSha256: row.fingerprint,
        stage: row.exceptions[0]?.stage ?? 'prepare', durationMs: row.timingsMs.total ?? 0,
        status: row.status === 'error' ? 'failed' : row.status === 'held' ? 'abstained' : 'completed',
        reason: row.exceptions.map(item => item.reason).join('; ') || null, outputs: row.outputs, result: row,
        ...(row.workerRetries ? { retries: row.workerRetries } : {}),
      });
      rows.set(item.id, row);
      if (!reused) {
        if (row.status === 'error') tallyFailed(tally, item.image.path, row.exceptions.filter(entry => entry.blocking).map(entry => firstLine(entry.reason)).join('; '));
        else tallyFinished(tally, item.image.path, row.workerRetries ?? 0, row.status === 'held');
      }
      const verdictTag = row.approvedForRelease ? ' (PASS)' : row.status === 'held' ? ' (HELD)' : '';
      log(`${item.listing.id} image ${item.index + 1}: ${row.status}${verdictTag}; ${row.outputs.length} outputs; ${row.exceptions.length} exceptions`);
    };

    if (concurrency === 1) {
      // The serial escape and CPU checkpoints publish each row before admitting the next source.
      for (const item of selected) await publish(await processItem(item, sessions[0] ?? null));
    } else {
      // Slots preserve journal order without making a worker wait for an earlier photo on another session.
      type Outcome = { completion: Completion } | { stopped: true };
      const slots = selected.map(() => {
        let resolve!: (outcome: Outcome) => void;
        const promise = new Promise<Outcome>(accept => { resolve = accept; });
        return { promise, resolve };
      });
      let failed = false;
      let failure: unknown;
      const fail = (error: unknown) => { if (!failed) { failed = true; failure = error; } };
      const publication = (async () => {
        for (const slot of slots) {
          const outcome = await slot.promise;
          if ('stopped' in outcome) break;
          await publish(outcome.completion);
        }
      })().catch(fail);
      const queues = Array.from({ length: concurrency }, (_, worker) => ({ worker, items: [] as { item: PlannedImage; index: number }[] }));
      selected.forEach((item, index) => {
        const worker = affinity.get(item.id) ?? index % concurrency;
        queues[worker]!.items.push({ item, index });
      });
      await superviseBatch(queues, concurrency, async queue => {
        for (const { item, index } of queue.items) {
          if (failed) break;
          try { slots[index]!.resolve({ completion: await processItem(item, sessions[queue.worker] ?? null, qualifiers[queue.worker],
            encodePool ?? inThreadEncoder) }); }
          catch (error) { fail(error); slots[index]!.resolve({ stopped: true }); break; }
        }
      });
      for (const slot of slots) slot.resolve({ stopped: true });
      await publication;
      if (failed) throw failure;
    }
    plannedCleans.clear();
    heldCleanedBytes = 0;

    // A partial resume still republishes retained rows in the manifest.
    const selectedIds = new Set(selected.map(item => item.id));
    for (const item of planned) {
      const row = rows.get(item.id);
      if (selectedIds.has(item.id) || !row?.approvedForRelease) continue;
      const { source, sourceSha256 } = await sourceFor(assets, item);
      let findings: readonly PrepareMarkFinding[];
      if (sourceSha256 !== row.sourceSha256) {
        findings = [{ stage: 'qc', reason: 'source-mark-check-unavailable', blocking: true, evidence: 'source-changed-since-release' }];
      } else {
        const cleaned = await cleanMark(source, item.image.path);
        if (!cleaned.findings.length || (cleaned.cleanedSha256 && cleanedSourceOf(row) === cleaned.cleanedSha256)) continue;
        // A release rendered before this clean still shows the mark, so it is held rather than relabelled.
        findings = cleaned.cleanedSha256
          ? [{ ...cleaned.finding!, reason: 'vendor-mark-present', blocking: true,
            evidence: { ...(isRecord(cleaned.finding!.evidence) ? cleaned.finding!.evidence : {}), retained: 'output-predates-clean' } }]
          : cleaned.findings;
      }
      for (const finding of findings) exception(row, finding.stage, finding.reason, finding.evidence, finding.blocking);
      row.status = 'held';
      row.approvedForRelease = false;
      row.tierVerdicts = { marketplaceCard: 'held', strictNative: 'held' };
      row.feasibilityStatus = 'review-touchup';
      await journal.append({
        key: row.imageId, inputSha256: row.sourceSha256, configSha256: row.fingerprint,
        stage: 'qc', durationMs: 0, status: 'abstained',
        reason: findings.map(finding => finding.reason).join('; '), outputs: row.outputs, result: row,
      });
    }
    log(`Source mark guard checked ${markGuardChecks} photos in ${(markGuardMs / 1000).toFixed(3)} s.`);
    await checkpoint();
    const result = manifest(), exceptions: ExceptionRow[] = result.rows.flatMap(row => row.exceptions);
    if (views) {
      const subjectCorrections = result.rows.filter(row => row.outputs.length && views.has(row.sourceImage) && !approvalReason(row.comparableViewApproval)
        && toneAdjustments.get(row.imageId)?.identity === false).length;
      log(JSON.stringify({ comparableViews: { eligiblePairs, subjectCorrections } }));
    }
    await atomic(root, 'summary.json', { ...imageSummary(result.rows, selected.length, skipped), thisRun: tally });
    await atomic(root, 'exceptions.json', {
      schema: 'catalogue-exceptions-v1',
      convention: 'exit 0 with photos held for review; exit 1 when a photo failed; exit 2 for usage/environment errors',
      rows: exceptions,
    });
    await atomic(root, 'manifest.csv', manifestCsv(result.rows));
    await atomic(root, 'consistency.json', { scope: 'marketplace outputs before mark/JPEG; no semantic checks', result: consistency(result.rows) });
    await atomic(root, 'summary.md', summary(result.rows, selected.length, skipped) + '\n## This run\n\n```text\n' + tallyText(tally) + '\n```\n');
    await atomic(root, 'preflight.json', ready.rows);
    await writeBatchTriage(root, 'Catalogue Preparation', result.rows.map(row => {
      const snapshot = result.listingSnapshots[row.listingSnapshotSha256];
      const sku = typeof snapshot?.sku === 'string' && snapshot.sku.trim() ? snapshot.sku.trim() : row.listingId;
      const url = typeof row.url === 'string' && row.url.trim() ? row.url.trim() : null;
      const feasibilityStatus: FeasibilityStatus = row.feasibilityStatus ?? (row.approvedForRelease ? 'auto-ready' : 'review-touchup');
      const tierVerdicts: QualificationTierVerdicts = row.tierVerdicts ?? {
        marketplaceCard: row.approvedForRelease ? 'pass' : 'held',
        strictNative: 'held',
      };
      const needsCleanSource = row.status !== 'error' && feasibilityStatus === 'needs-clean-source';
      return {
        photo: row.sourceImage,
        listingId: row.listingId,
        sku,
        url,
        before: row.sourceSha256 ? join(assets, row.sourceImage) : undefined,
        occlusionCrop: needsCleanSource ? rowOcclusionCrop(assets, row) : undefined,
        tierVerdicts,
        feasibilityStatus,
        variants: triageVariants(root, row),
        status: row.status === 'error' ? 'failed' : needsCleanSource ? 'needs-clean-source'
          : row.approvedForRelease && !row.exceptions.some(entry => entry.reason.startsWith('render:')) ? 'completed' : 'review',
        stage: row.exceptions[0]?.stage ?? 'prepare',
        ...(row.holdReason ? { holdReason: row.holdReason } : {}),
        action: row.holdReason === LIFESTYLE_SOURCE_HOLD ? LIFESTYLE_SOURCE_ACTION
          : needsCleanSource ? 'Request clean original' : row.status === 'held' ? 'Held for review' : row.status === 'prepared' ? 'Prepared' : 'No candidate',
        reasons: [...(row.holdReason ? [row.holdReason] : []), ...row.exceptions.map(entry => entry.reason)],
        rowReasons: [...(row.holdReason ? [row.holdReason] : []),
          ...row.exceptions.filter(entry => !row.presentationSpec.sizes.some(size => exceptionSize(entry) === size.name)).map(entry => entry.reason)],
        severity: [row.exceptions.filter(entry => entry.blocking).length, row.marketplace?.metrics.drift.p99 ?? 0, row.exceptions.length],
        durationMs: row.timingsMs.total, timingsMs: row.timingsMs,
      };
    }));
    log(`Manifest: ${join(root, 'manifest.json')}\nSummary: ${join(root, 'summary.md')}\n${exceptions.length} exceptions.`);
    log(tallyText(tally));
    outcome = result;
  } catch (error) {
    primaryFailure = true;
    if (error instanceof BatchStoppedError) log(tallyText(tally));
    throw error;
  } finally {
    // Each close is time-boxed and named, so one that never settles is reported and the batch lock is still released.
    const closed = await Promise.allSettled([
      ...sessions.map((session, index) => cleanupStage(`editor session ${index + 1} close`, () => session.close(), log)),
      ...qualifiers.map((qualifier, index) => cleanupStage(`qualify worker ${index + 1} close`, () => qualifier.close(), log)),
      ...(encodePool ? [cleanupStage('release encode pool close', () => encodePool!.close(), log)] : []),
      cleanupStage('mark guard close', () => markGuard.close(), log)]);
    const cleanupErrors = closed.flatMap(result => result.status === 'rejected' ? [result.reason as unknown] : []);
    try { await cleanupStage('batch lock release', release, log); } catch (error) { cleanupErrors.push(error); }
    if (cleanupErrors.length) {
      if (primaryFailure) log('Catalogue cleanup failed: ' + cleanupErrors.map(message).join('; '));
      else cleanupFailure = new AggregateError(cleanupErrors, 'Catalogue cleanup failed');
    }
  }
  // Thrown after the finally block (not inside it): a cleanup failure surfaces only when the run itself succeeded.
  if (cleanupFailure) throw cleanupFailure;
  return outcome as Manifest;
}
