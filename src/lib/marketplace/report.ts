/**
 * `marketplace-batch-report-v1`: the report the batch CLI writes as
 * `report.json`, and a structural validator for it.
 *
 * The validator checks shape and internal consistency (summary counts against
 * the per-image verdicts, every image carrying the run's preset hash). It does
 * not re-derive metrics.
 */
import { isRecord } from '@/lib/guards';

import type { MarketplaceImageMetrics, ProfileVerdict } from './checker';
import type { CanvasChoiceReason, LayoutMode } from './layout';
import type { MarketplaceSetSummary } from './setSummary';
import type { ShadowPresetId } from './shadowPresets';
import type { Verdict } from './types';

export const MARKETPLACE_REPORT_SCHEMA = 'marketplace-batch-report-v1';

/**
 * `border-flood` and `border-difference` are the model-free routes the batch
 * CLI takes when SAM is off or found nothing: a flood fill from a uniform
 * border colour, and the largest region differing from it.
 */
export type SegmentationRoute = 'white' | 'plain-background' | 'source-retained' | 'sam31-text' | 'sam31-box' | 'alpha-input' | 'mask-dir' | 'border-flood' | 'border-difference';

export interface MarketplaceReportOutput {
  readonly profileId: string;
  /** Relative to the run's output directory. */
  readonly path: string;
  readonly format: 'png' | 'jpeg';
  readonly presetHash: string;
  /**
   * The export canvas `chooseExportCanvas` picked for this image and why, with
   * the layout scale the full canvas would have needed. Absent in reports
   * written before the canvas became adaptive.
   */
  readonly canvasChoice?: {
    readonly width: number;
    readonly height: number;
    readonly reason: CanvasChoiceReason;
    readonly fullScale: number;
    readonly scale: number;
  };
  readonly metrics: MarketplaceImageMetrics;
  readonly verdict: ProfileVerdict;
}

export interface MarketplaceReportImage {
  readonly stem: string;
  readonly source: {
    readonly path: string;
    /** Empty only on an unreadable source error, when no bytes were available to hash. */
    readonly sha256: string;
    readonly width: number;
    readonly height: number;
    /** EXIF orientation applied on decode (1 = none). */
    readonly orientation: number;
  };
  readonly segmentation: {
    readonly route: SegmentationRoute;
    /** `uncertain` when no mask candidate passed the polarity test; the checker then fails the image. */
    readonly status?: 'ok' | 'uncertain';
    readonly reason?: string | null;
    readonly mattePath?: string;
    readonly foregroundPath?: string;
    readonly evidence?: Readonly<Record<string, unknown>>;
  } | null;
  readonly outputs: readonly MarketplaceReportOutput[];
  /** Set when the image could not be processed; `outputs` is then empty. */
  readonly error: string | null;
  readonly timingsMs: Readonly<Record<string, number>>;
}

export interface MarketplaceBatchReportV1 {
  readonly schema: typeof MARKETPLACE_REPORT_SCHEMA;
  readonly createdAt: string;
  readonly run: {
    readonly profiles: readonly string[];
    readonly shadowPreset: ShadowPresetId;
    readonly format: 'png' | 'jpeg';
    readonly walmartMin: number | null;
    readonly layoutMode: LayoutMode;
    readonly sam: 'none' | 'sam31';
    readonly concurrency: number;
    readonly limit: number | null;
  };
  /** The preset definition's canonical JSON and SHA-256 (without a canvas). */
  readonly preset: { readonly canonicalJson: string; readonly sha256: string };
  readonly toolRevisions: Readonly<Record<string, string>>;
  readonly images: readonly MarketplaceReportImage[];
  /** One set summary per profile id. */
  readonly set: Readonly<Record<string, MarketplaceSetSummary>>;
  readonly summary: {
    readonly images: number;
    readonly errors: number;
    /** Image × profile outputs. */
    readonly checked: number;
    readonly passed: number;
    readonly warned: number;
    readonly failed: number;
    readonly driftFailures: number;
  };
}

export type ReportValidation = { readonly ok: true } | { readonly ok: false; readonly errors: readonly string[] };

const VERDICTS: readonly Verdict[] = ['pass', 'warn', 'fail'];
const ROUTES: readonly SegmentationRoute[] = ['white', 'plain-background', 'source-retained', 'sam31-text', 'sam31-box', 'alpha-input', 'mask-dir', 'border-flood', 'border-difference'];
const SHA256 = /^[0-9a-f]{64}$/;

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Summary counts derived from the images, for writers and for the validator. */
export function summarizeReportImages(images: readonly MarketplaceReportImage[]): MarketplaceBatchReportV1['summary'] {
  let checked = 0, passed = 0, warned = 0, failed = 0, driftFailures = 0, errors = 0;
  for (const image of images) {
    if (image.error !== null) errors += 1;
    for (const output of image.outputs) {
      checked += 1;
      if (output.verdict.overall === 'pass') passed += 1;
      else if (output.verdict.overall === 'warn') warned += 1;
      else failed += 1;
      if (output.verdict.driftOverride) driftFailures += 1;
    }
  }
  return { images: images.length, errors, checked, passed, warned, failed, driftFailures };
}

function validateOutput(output: unknown, path: string, errors: string[]): void {
  if (!isRecord(output)) { errors.push(`${path} must be an object`); return; }
  if (typeof output.profileId !== 'string') errors.push(`${path}.profileId must be a string`);
  if (typeof output.path !== 'string' || output.path.length === 0) errors.push(`${path}.path must be a non-empty string`);
  if (output.format !== 'png' && output.format !== 'jpeg') errors.push(`${path}.format must be png or jpeg`);
  if (typeof output.presetHash !== 'string' || !SHA256.test(output.presetHash)) errors.push(`${path}.presetHash must be a SHA-256 hex digest`);
  const choice = output.canvasChoice;
  if (choice !== undefined && !(isRecord(choice) && isCount(choice.width) && isCount(choice.height) && isFiniteNumber(choice.fullScale) && isFiniteNumber(choice.scale)
    && ['fixed', 'full', 'reduced', 'minimum'].includes(choice.reason as string))) errors.push(`${path}.canvasChoice needs width, height, reason, fullScale and scale`);
  const metrics = output.metrics;
  if (!isRecord(metrics)) errors.push(`${path}.metrics must be an object`);
  else {
    for (const key of ['width', 'height', 'bgExact255Fraction', 'fillLongest', 'fillArea', 'components'] as const) {
      if (!isFiniteNumber(metrics[key])) errors.push(`${path}.metrics.${key} must be a finite number`);
    }
    const drift = metrics.drift;
    if (!isRecord(drift) || !isFiniteNumber(drift.p99) || !isFiniteNumber(drift.max)) errors.push(`${path}.metrics.drift needs p99 and max`);
  }
  const verdict = output.verdict;
  if (!isRecord(verdict)) { errors.push(`${path}.verdict must be an object`); return; }
  if (verdict.profileId !== output.profileId) errors.push(`${path}.verdict.profileId must match profileId`);
  if (!VERDICTS.includes(verdict.overall as Verdict)) errors.push(`${path}.verdict.overall must be pass, warn or fail`);
  if (typeof verdict.driftOverride !== 'boolean') errors.push(`${path}.verdict.driftOverride must be a boolean`);
  if (verdict.driftOverride === true && verdict.overall !== 'fail') errors.push(`${path}.verdict: a drift override must fail`);
  if (!Array.isArray(verdict.rules) || verdict.rules.some((entry) => !isRecord(entry) || typeof entry.rule !== 'string' || !VERDICTS.includes(entry.verdict as Verdict))) {
    errors.push(`${path}.verdict.rules must be rule results`);
  }
  if (!Array.isArray(verdict.notChecked) || ['text', 'props', 'packaging-claims'].some((item) => !(verdict.notChecked as unknown[]).includes(item))) {
    errors.push(`${path}.verdict.notChecked must list text, props and packaging-claims`);
  }
}

export function validateMarketplaceReport(value: unknown): ReportValidation {
  const errors: string[] = [];
  if (!isRecord(value)) return { ok: false, errors: ['report must be an object'] };
  if (value.schema !== MARKETPLACE_REPORT_SCHEMA) errors.push(`schema must be ${MARKETPLACE_REPORT_SCHEMA}`);
  if (typeof value.createdAt !== 'string' || Number.isNaN(Date.parse(value.createdAt))) errors.push('createdAt must be an ISO timestamp');
  const run = value.run;
  if (!isRecord(run)) errors.push('run must be an object');
  else {
    if (!Array.isArray(run.profiles) || run.profiles.length === 0 || run.profiles.some((id) => typeof id !== 'string')) errors.push('run.profiles must be a non-empty string array');
    if (typeof run.shadowPreset !== 'string') errors.push('run.shadowPreset must be a string');
    if (run.format !== 'png' && run.format !== 'jpeg') errors.push('run.format must be png or jpeg');
    if (run.walmartMin !== null && !isCount(run.walmartMin)) errors.push('run.walmartMin must be an integer or null');
    if (run.layoutMode !== 'centre' && run.layoutMode !== 'groundline') errors.push('run.layoutMode must be centre or groundline');
    if (run.sam !== 'none' && run.sam !== 'sam31') errors.push('run.sam must be none or sam31');
    if (!isCount(run.concurrency) || run.concurrency < 1) errors.push('run.concurrency must be a positive integer');
    if (run.limit !== null && !isCount(run.limit)) errors.push('run.limit must be an integer or null');
  }
  const preset = value.preset;
  const presetHash = isRecord(preset) && typeof preset.sha256 === 'string' && SHA256.test(preset.sha256) ? preset.sha256 : null;
  if (!isRecord(preset) || typeof preset.canonicalJson !== 'string' || presetHash === null) errors.push('preset needs canonicalJson and a SHA-256 hex digest');
  if (!isRecord(value.toolRevisions) || Object.values(value.toolRevisions).some((revision) => typeof revision !== 'string')) errors.push('toolRevisions must map names to strings');
  if (!Array.isArray(value.images)) errors.push('images must be an array');
  else {
    value.images.forEach((image: unknown, index) => {
      const path = `images[${index.toString()}]`;
      if (!isRecord(image)) { errors.push(`${path} must be an object`); return; }
      if (typeof image.stem !== 'string' || image.stem.length === 0) errors.push(`${path}.stem must be a non-empty string`);
      const source = image.source;
      if (!isRecord(source) || typeof source.path !== 'string' || typeof source.sha256 !== 'string' || !isCount(source.width) || !isCount(source.height) || !isCount(source.orientation)) {
        errors.push(`${path}.source needs path, sha256, width, height and orientation`);
      }
      if (image.segmentation !== null && !(isRecord(image.segmentation) && ROUTES.includes(image.segmentation.route as SegmentationRoute))) errors.push(`${path}.segmentation.route is not a known route`);
      if (isRecord(image.segmentation) && image.segmentation.status !== undefined && image.segmentation.status !== 'ok' && image.segmentation.status !== 'uncertain') errors.push(`${path}.segmentation.status must be ok or uncertain`);
      if (image.error !== null && typeof image.error !== 'string') errors.push(`${path}.error must be a string or null`);
      if (!isRecord(image.timingsMs) || Object.values(image.timingsMs).some((ms) => !isFiniteNumber(ms))) errors.push(`${path}.timingsMs must map steps to numbers`);
      if (!Array.isArray(image.outputs)) { errors.push(`${path}.outputs must be an array`); return; }
      if (typeof image.error === 'string' && image.outputs.length > 0) errors.push(`${path} has an error and outputs`);
      image.outputs.forEach((output: unknown, outputIndex) => {
        validateOutput(output, `${path}.outputs[${outputIndex.toString()}]`, errors);
        if (presetHash && isRecord(output) && output.presetHash !== presetHash) errors.push(`${path}.outputs[${outputIndex.toString()}].presetHash differs from the run preset`);
      });
    });
  }
  if (!isRecord(value.set)) errors.push('set must map profile ids to set summaries');
  const summary = value.summary;
  if (!isRecord(summary)) errors.push('summary must be an object');
  else if (errors.length === 0) {
    const expected = summarizeReportImages(value.images as MarketplaceReportImage[]);
    for (const key of Object.keys(expected) as (keyof typeof expected)[]) {
      if (summary[key] !== expected[key]) errors.push(`summary.${key} is ${String(summary[key])}, but the images give ${expected[key].toString()}`);
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true };
}
