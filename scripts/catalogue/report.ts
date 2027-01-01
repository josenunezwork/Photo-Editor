import type { HeroSpecReport } from './heroSpec';
import type { MarketplaceReportOutput } from '@/lib/marketplace';
import { summarizeSet } from '@/lib/marketplace';
import type { FeasibilityStatus, QualificationTierVerdicts } from '@/lib/marketplace/qualification';
import { methodExceptionFromReceipt, type MethodException } from '@/lib/automation/generalImage/methodEscalation';
import { GENERAL_IMAGE_METHOD_MARK_LIMITS } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { Size } from '@/lib/marketplace/types';
import { isRecord } from '@/lib/guards';
import type { PlannedImage } from './identity';
import { canonical, hash } from './identity';
import type { MethodRunRow } from './methodRun';
import type { PresentationSpec } from './spec';
import type { ComparableViewApproval } from './comparableViews';
import { LIFESTYLE_SOURCE_ACTION, LIFESTYLE_SOURCE_HOLD, LIFESTYLE_SOURCE_TITLE, lifestyleSourceGroup, type CatalogueHoldReason } from './lifestyleSource';

export type MethodExceptionNextStep = 'smaller-frame' | 'keep-size' | 'engine-overlay-text' | 'manual-crop'
  | 'multi-product' | 'unseparable-scene' | 'review-logo-contrast' | 'review-mark' | 'review-margin-marks' | 'keep-lifestyle-source' | 'take-smaller' | 'take-enlarged';

export interface MethodRunException extends MethodException {
  readonly reason: string;
  readonly failures: readonly string[];
  readonly recommendedNextStep: MethodExceptionNextStep | null;
  readonly advisory?: true;
}

export interface MethodExceptionGroup {
  readonly reason: string;
  readonly recommendedNextStep: MethodExceptionNextStep | null;
  readonly count: number;
  readonly photos: readonly string[];
}

export const METHOD_EXCEPTION_ACTION_TEXT: Readonly<Record<MethodExceptionNextStep, string>> = {
  'smaller-frame': 'Try a smaller frame or use a larger original.',
  'keep-size': `Try --when-too-small keep-size or --max-enlargement up to ${GENERAL_IMAGE_METHOD_MARK_LIMITS.maxEnlargement} when creating the Look.`,
  'engine-overlay-text': 'Review the overlay. Use the image engine to remove it if needed.',
  'manual-crop': 'Review the framing and crop by hand if needed.',
  'multi-product': 'Choose the intended product or use a photo of it on its own.',
  'unseparable-scene': 'Review the product outline or use a clearer photo.',
  'keep-lifestyle-source': LIFESTYLE_SOURCE_ACTION,
  'review-logo-contrast': 'Part of the replacement logo blends into the background. Review it on the finished image.',
  'review-mark': 'A shop logo sits on the product or on a busy background. Review it, or remove it by hand.',
  'take-smaller': 'Finished, and smaller in the frame than the others because the photo has no more pixels. Accept it, or use a larger original.',
  'take-enlarged': 'Finished, and enlarged more than the Look allows. Look at it at full size. Accept it, or use a larger original.',
  'review-margin-marks': 'Text beside the product still needs review. Recurring detached captions are removed by default when the margin checks pass. Run `method margin-marks --in <folder>` to review other captions, or crop by hand.',
};

/** The heading of a group whose reason is not plain words already. */
export const METHOD_SMALL_TITLES: Partial<Record<MethodExceptionNextStep, string>> = { 'take-smaller': 'Stands smaller', 'take-enlarged': 'Enlarged' };
export const METHOD_MARGIN_REVIEW_TITLE = 'Review Margin Marks';
export const METHOD_LOGO_VISIBILITY_REASON = 'replacement-logo-low-contrast';
export const METHOD_LOGO_UNSAFE_REASON = 'logo kept: removal unsafe';
export const METHOD_LOGO_NOT_NATIVE_REASON = 'logo kept: not native (held)';

const STEPS_BY_REASON = new Map<string, MethodExceptionNextStep>([
  ['source-enlargement-required', 'smaller-frame'],
  ['stands-smaller', 'take-smaller'], ['enlarged', 'take-enlarged'],
  ['overlay-text', 'engine-overlay-text'], ['possible-overlay-text', 'engine-overlay-text'],
  ['margin-text', 'review-margin-marks'], ['adjacent-text-or-marks', 'manual-crop'], ['edge-text-or-marks', 'manual-crop'],
  ['cropped-at-source-frame', 'manual-crop'], ['mark-overlap', 'manual-crop'],
  ['subject-fill', 'manual-crop'], ['subject-position', 'manual-crop'],
  ['more-than-one-product', 'multi-product'], ['incomplete-pair', 'multi-product'],
  ['words-and-pictures', 'multi-product'],
  ['not-separated', 'unseparable-scene'], ['low-contrast', 'unseparable-scene'], ['split-subject', 'unseparable-scene'],
  ['empty-subject', 'unseparable-scene'], ['no-subject', 'unseparable-scene'], ['person-or-animal', 'unseparable-scene'],
  ['admitted-matte-required', 'unseparable-scene'], ['subject-evidence-unavailable', 'unseparable-scene'],
  ['subject-prompt-not-found', 'unseparable-scene'], ['matte-confidence-too-low', 'unseparable-scene'],
  ['matte-confidence-unavailable', 'unseparable-scene'], ['implausible-subject-size', 'unseparable-scene'],
  ['edge-disagreement', 'unseparable-scene'], ['contradicts-classical-mask', 'unseparable-scene'],
  ['model-unsure', 'unseparable-scene'], ['background-residual', 'unseparable-scene'],
  ['outline-ragged', 'unseparable-scene'], ['part-torn', 'unseparable-scene'],
]);

function methodFailureReasons(failures: readonly string[]): string[] {
  return failures.flatMap(failure => {
    const [head, ...detail] = failure.split(': ');
    if (head === 'supplied-matte') return detail.join(': ').split('; ');
    if (failure.startsWith('capability-')) return [failure.split(':')[0]!];
    return head!.split('; ').map(token => token.split(':')[0]!);
  });
}

function replacementLogoException(row: MethodRunRow): MethodRunException | null {
  if (!isRecord(row.execution) || !isRecord(row.execution.replacementLogoVisibility)) return null;
  const { lowContrastFraction } = row.execution.replacementLogoVisibility;
  if (typeof lowContrastFraction !== 'number' || !Number.isFinite(lowContrastFraction)
    || lowContrastFraction <= 0 || lowContrastFraction > 1) return null;
  return { photo: row.source, check: METHOD_LOGO_VISIBILITY_REASON, reason: METHOD_LOGO_VISIBILITY_REASON,
    value: lowContrastFraction, failures: [], recommendedNextStep: 'review-logo-contrast', advisory: true };
}

type MethodAdviceVersion = 'current' | 'before-margin-review' | 'before-local-review';

function methodExceptionNextStep(reason: string, execution: unknown, target: Size | undefined,
  adviceVersion: MethodAdviceVersion): MethodExceptionNextStep | null {
  if (reason === 'source-enlargement-required' && target && isRecord(execution) && isRecord(execution.source)) {
    const { width, height } = execution.source;
    if (typeof width === 'number' && typeof height === 'number' && width >= target.width && height >= target.height) return 'keep-size';
  }
  if (adviceVersion !== 'current' && reason === 'margin-text') return 'manual-crop';
  if (adviceVersion !== 'before-local-review') {
    if (reason === 'mark-not-on-plain-background') return 'review-mark';
    if (reason === 'detached-ink-islands' || reason.startsWith('mask covers ')) return 'unseparable-scene';
  }
  return STEPS_BY_REASON.get(reason) ?? null;
}

export function methodExceptionReport(methodDigest: string, rows: readonly MethodRunRow[], target?: Size,
  adviceVersion: MethodAdviceVersion = 'current') {
  const exceptions: MethodRunException[] = [];
  const buckets = new Map<string, { reason: string; recommendedNextStep: MethodExceptionNextStep | null; photos: string[] }>();
  for (const row of rows) {
    let exception: MethodRunException | null;
    if (row.status === 'needs-check') {
      const failed = methodExceptionFromReceipt(row.source, row.execution, row.failures);
      const reasons = methodFailureReasons(row.failures);
      const refusal = reasons.find(token => token && token !== 'source-enlargement-required') ?? reasons[0] ?? failed.check;
      const reason = refusal === 'logo-kept-not-native' ? METHOD_LOGO_NOT_NATIVE_REASON
        : row.holdReason === LIFESTYLE_SOURCE_HOLD && STEPS_BY_REASON.get(refusal) !== 'engine-overlay-text'
          ? row.holdReason : refusal;
      exception = { ...failed, check: failed.value === null ? reason : failed.check, reason,
        failures: row.failures, recommendedNextStep: reason === LIFESTYLE_SOURCE_HOLD ? 'keep-lifestyle-source'
          : methodExceptionNextStep(reason, row.execution, target, adviceVersion) };
    } else {
      exception = isRecord(row.execution) && isRecord(row.execution.catalogueLogo) && row.execution.catalogueLogo.status === 'kept-unsafe'
        ? { photo: row.source, check: METHOD_LOGO_UNSAFE_REASON, reason: METHOD_LOGO_UNSAFE_REASON, value: null,
            failures: [], recommendedNextStep: null, advisory: true }
        : replacementLogoException(row);
    }
    if (!exception) continue;
    exceptions.push(exception);
    const { reason, recommendedNextStep } = exception;
    const key = JSON.stringify([reason, recommendedNextStep]);
    const bucket = buckets.get(key) ?? { reason, recommendedNextStep, photos: [] };
    bucket.photos.push(row.source);
    buckets.set(key, bucket);
  }
  const groups: MethodExceptionGroup[] = [...buckets.values()].sort((a, b) => a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0)
    .map(({ reason, recommendedNextStep, photos }) => ({ reason, recommendedNextStep, count: photos.length, photos }));
  return { schema: 'local-method-exceptions-v1', methodDigest, count: exceptions.length, exceptions, groups };
}

export function legacyMethodExceptionReport(methodDigest: string, rows: readonly MethodRunRow[]) {
  const exceptions = rows.filter(row => row.status === 'needs-check')
    .map(row => methodExceptionFromReceipt(row.source, row.execution, row.failures));
  return { schema: 'local-method-exceptions-v1', methodDigest, count: exceptions.length, exceptions };
}

export interface ExceptionRow {
  imageId: string;
  listingId: string;
  sourceImage: string;
  stage: string;
  reason: string;
  blocking: boolean;
  evidence: unknown;
}

export interface OutputRow {
  size: string;
  path: string;
  sha256: string;
  encoder: unknown;
  evidence: unknown;
}

export interface ImageRow {
  imageId: string;
  listingId: string;
  sourceImage: string;
  originalFilename: string;
  imageOrder: number;
  url: unknown;
  listingSnapshotSha256: string;
  image: PlannedImage['image'];
  fingerprint: string;
  renderFingerprint?: string;
  renderOrigin?: { fingerprint: string; listingSnapshotSha256: string };
  sourceSha256: string | null;
  comparableViewApproval?: ComparableViewApproval;
  presentationSpec: PresentationSpec;
  status: 'prepared' | 'held' | 'error';
  holdReason?: CatalogueHoldReason;
  complete: boolean;
  outputs: OutputRow[];
  exceptions: ExceptionRow[];
  marketplace: MarketplaceReportOutput | null;
  evidenceDirectory: string;
  timingsMs: Record<string, number>;
  /** Fresh workers this photo needed because one died on it; absent when none did. */
  workerRetries?: number;
  approvedForRelease: boolean;
  tierVerdicts: QualificationTierVerdicts;
  feasibilityStatus: FeasibilityStatus;
}

export interface Manifest {
  schema: 'catalogue-manifest-v1';
  localOnly: true;
  providerRequests: 0;
  providerSpend: 0;
  spec: PresentationSpec;
  hero?: HeroSpecReport;
  specSha256: string;
  rows: ImageRow[];
  holdGroups?: readonly ReturnType<typeof lifestyleSourceGroup>[];
  input: unknown;
  listingSnapshots: Record<string, PlannedImage['listing']>;
}

export function consistency(rows: ImageRow[]): ReturnType<typeof summarizeSet> | null {
  const items = rows.flatMap(row => row.marketplace
    ? [{
        stem: row.imageId,
        metrics: row.marketplace.metrics,
        presetHash: row.marketplace.presetHash,
        layoutHash: hash(canonical({ framing: row.presentationSpec.framing, sizes: row.presentationSpec.sizes })),
      }]
    : []);
  return items.length ? summarizeSet(items) : null;
}

const csvCell = (value: unknown): string => {
  const text = String(value ?? '');
  return '"' + (/^[\s]*[=+@-]/u.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
};

export function manifestCsv(rows: ImageRow[]): string {
  const header = [
    'listingId', 'imageId', 'imageOrder', 'sourceImage', 'originalFilename', 'url', 'status',
    'size', 'output', 'sha256', 'approvedForRelease', 'marketplaceCardVerdict', 'strictNativeVerdict', 'feasibilityStatus',
  ];
  return header.join(',') + '\n' + rows.flatMap(row => (row.outputs.length ? row.outputs : [null]).map(output => [
    row.listingId,
    row.imageId,
    row.imageOrder,
    row.sourceImage,
    row.originalFilename,
    row.url,
    row.status,
    output?.size,
    output?.path,
    output?.sha256,
    Boolean(row.approvedForRelease),
    row.tierVerdicts?.marketplaceCard ?? 'held',
    row.tierVerdicts?.strictNative ?? 'held',
    row.feasibilityStatus ?? 'review-touchup',
  ].map(csvCell).join(','))).join('\n') + '\n';
}

export function nextStep(row: ImageRow): string {
  if (isLifestyleHold(row)) return LIFESTYLE_SOURCE_ACTION;
  if (row.status !== 'error' && row.feasibilityStatus === 'needs-clean-source') {
    return 'Request a clean original from the vendor; relink it in listings, then rerun with --resume.';
  }
  if (row.status === 'held' && row.exceptions.some(entry => entry.reason === 'vendor-mark-present' || entry.reason === 'overlay-text')) {
    return 'Review the mark or text evidence, then use npm run method run --method <look> with the source photo.';
  }
  if (row.status === 'prepared' && row.approvedForRelease) {
    return 'PASS: post-encoding qualification passed; released without review.';
  }
  if (row.status === 'prepared') return 'Review the candidate before using it in a shop.';
  if (row.status === 'held') return 'Inspect the candidate and QC evidence; correct the source or policy, then use --only with this listing ID.';
  const reasons = row.exceptions.map(entry => entry.reason).join(' ');
  if (/cmyk|precision-unsupported|16-bit-unsupported/iu.test(reasons)) {
    return 'Convert a copy locally to an 8-bit sRGB PNG/JPEG with a colour-managed tool, relink it in listings, then rerun with --resume. Originals stay unchanged.';
  }
  if (/ENOENT|source-unavailable|source-unreadable/iu.test(reasons)) {
    return 'Check the image path relative to --assets and restore or relink the missing source; rerun with --resume.';
  }
  if (/source-exceeds|too-large|resolution|memory/iu.test(reasons)) {
    return 'Prepare a smaller local copy within the reported codec limits, relink it in listings, then rerun with --resume.';
  }
  if (/decode|unsupported|png-|jpeg-/iu.test(reasons)) {
    return 'Open the source locally and re-export a valid 8-bit sRGB PNG/JPEG, relink it in listings, then rerun with --resume.';
  }
  return 'Inspect the exception evidence directory, fix the reported stage or source, then rerun with --resume; failed rows are retried.';
}

const removedVendorMark = (entry: ExceptionRow) => entry.stage === 'mark' && entry.reason === 'vendor-mark-removed' && !entry.blocking;

function isLifestyleHold(row: ImageRow): boolean {
  return row.status === 'held' && !row.approvedForRelease && row.holdReason === LIFESTYLE_SOURCE_HOLD;
}

export function prepareHoldGroups(rows: readonly ImageRow[]) {
  const photos = rows.filter(isLifestyleHold).map(row => row.sourceImage);
  return photos.length ? { holdGroups: [lifestyleSourceGroup(photos)] } : {};
}

export function imageSummary(rows: ImageRow[], selected: number, reused: number) {
  return {
    schema: 'catalogue-summary-v1',
    selected,
    reused,
    candidates: rows.reduce((count, row) => count + row.outputs.length, 0),
    prepared: rows.filter(row => row.status === 'prepared').length,
    released: rows.filter(row => row.approvedForRelease).length,
    held: rows.filter(row => row.status === 'held').length,
    needsCleanSource: rows.filter(row => row.feasibilityStatus === 'needs-clean-source').length,
    errors: rows.filter(row => row.status === 'error').length,
    vendorMarksRemoved: rows.filter(row => row.exceptions.some(removedVendorMark)).length,
    providerRequests: 0,
    providerSpend: 0,
    ...prepareHoldGroups(rows),
    timeScope: 'Retained per-image wall time, including prior attempts for reused rows; not this invocation throughput.',
    rows: rows.map(row => ({
      listingId: row.listingId,
      imageId: row.imageId,
      sourceImage: row.sourceImage,
      status: row.status,
      verdict: row.approvedForRelease ? 'PASS' : row.status === 'held' ? 'HELD' : row.status === 'error' ? 'ERROR' : 'PREPARED',
      approvedForRelease: row.approvedForRelease,
      ...(isLifestyleHold(row) ? { holdReason: row.holdReason } : {}),
      tierVerdicts: row.tierVerdicts ?? { marketplaceCard: 'held', strictNative: 'held' },
      feasibilityStatus: row.feasibilityStatus ?? 'review-touchup',
      elapsedMs: row.timingsMs.total ?? Object.values(row.timingsMs).reduce((sum, ms) => sum + ms, 0),
      timingsMs: row.timingsMs,
      outputs: row.outputs.map(output => output.path),
      reasons: row.exceptions.map(entry => ({ stage: entry.stage, reason: entry.reason, blocking: entry.blocking })),
      evidenceDirectory: row.evidenceDirectory,
      nextStep: nextStep(row),
    })),
  };
}

export function summary(rows: ImageRow[], selected: number, skipped: number): string {
  const removedMarks = rows.filter(row => row.exceptions.some(removedVendorMark)).length;
  const exceptions = rows.flatMap(row => row.exceptions.filter(entry => !removedVendorMark(entry)));
  const grouped = new Map<string, number>(), times = new Map<string, number>();
  for (const row of exceptions) grouped.set(row.stage + ': ' + row.reason, (grouped.get(row.stage + ': ' + row.reason) ?? 0) + 1);
  for (const row of rows) {
    for (const [stage, ms] of Object.entries(row.timingsMs)) {
      if (stage !== 'total') times.set(stage, (times.get(stage) ?? 0) + ms);
    }
  }
  const set = consistency(rows);
  const report = imageSummary(rows, selected, skipped);
  const released = rows.filter(row => row.approvedForRelease).length;
  const releaseNote = released > 0
    ? `${released} PASS outputs released without review after post-encoding qualification; HELD outputs require review. No document Keep or customer publication occurred. Provider requests: 0; provider spend: 0.`
    : 'Candidates require visual review. No document Keep or customer publication occurred. Provider requests: 0; provider spend: 0.';

  return [
    '# Catalogue preparation', '',
    `${new Set(rows.map(row => row.listingId)).size} listings; ${rows.length} image rows; ${rows.reduce((n, row) => n + row.outputs.length, 0)} candidate outputs.`,
    `${rows.filter(row => row.status === 'prepared').length} prepared (${released} released PASS); ${rows.filter(row => row.status === 'held').length} held; ${rows.filter(row => row.status === 'error').length} errors.`
      + (removedMarks ? ` ${removedMarks} vendor marks removed from plain corners before preparation.` : ''),
    `${selected} images selected this invocation; ${skipped} reused unchanged.`,
    releaseNote, '',
    ...(report.holdGroups ?? []).flatMap(group => [
      '## ' + LIFESTYLE_SOURCE_TITLE, '', group.recommendedNextStep, '',
      ...group.photos.map(photo => '- ' + photo.replaceAll('\n', ' ')), '',
    ]),
    '## Stage time', '', 'Retained row wall time, including earlier work on reused rows; not CPU time or a throughput guarantee.', '',
    '| Stage | Seconds |', '| --- | ---: |', ...[...times].map(([stage, ms]) => `| ${stage} | ${(ms / 1000).toFixed(3)} |`), '',
    '## Per image', '', 'summary.json checkpoints status, wall time, reasons and next steps after each completed image. Reused rows retain their original times.', '',
    '| Listing | Source | Status | Seconds | Reason | Next step |', '| --- | --- | --- | ---: | --- | --- |',
    ...report.rows.map(row => [
      row.listingId,
      row.sourceImage,
      row.status,
      (row.elapsedMs / 1000).toFixed(3),
      row.holdReason ?? (row.reasons.map(reason => reason.stage + ': ' + reason.reason).join('; ') || 'No exceptions'),
      row.nextStep,
    ].map(cell => String(cell).replaceAll('|', '/').replaceAll('\n', ' ')).join(' | ')).map(row => '| ' + row + ' |'), '',
    '## Exceptions', '', ...([...grouped].map(([reason, count]) => `- ${count}: ${reason.replaceAll('\n', ' ')}`)), ...(exceptions.length ? [] : ['None.']), '',
    '## Cross-image consistency', '',
    set ? `Marketplace pre-mark/pre-JPEG measurements on ${set.count} images: background identical by the matte-defined check: ${set.backgroundIdentical}; layout policy identical: ${set.layoutHashIdentical}; ${set.outliers.length} layout/groundline outliers.` : 'No marketplace output measurements available.',
    'See consistency.json for background deviants, fill/centre/groundline medians and median absolute deviations, and image IDs for outliers. A matte that includes clutter can pass its background check.', '',
    '## Not checked', '',
    'Badges, watermarks, title/picture mismatch, missing product parts, product-colour fidelity, and semantic correctness are unchecked.', '',
  ].join('\n');
}
