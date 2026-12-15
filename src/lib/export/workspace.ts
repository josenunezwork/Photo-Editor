import { checkedRgba8BufferByteLength, MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';
import { errorMessage } from '@/lib/platform/errors';
import { exportExtension, type ExportFormat } from '@/lib/export/encode';
import { exportFileNamePreview, type ExportBackground } from '@/lib/export/summary';
import { parseExportDeliveryPreset, type ExportDeliveryPreset } from './exportDeliveryPreset';
import { clampExportScale, MAX_EXPORT_SCALE, MIN_EXPORT_SCALE } from './resolution';

export type ExportPreviewBackdrop = 'transparent' | 'white' | 'black';

export interface ExportSizeTarget {
  scale: number;
  suffix: string;
}

export interface ExportDownloadTarget extends ExportSizeTarget {
  fileName: string;
  height: number;
  width: number;
}

export interface ExportWorkspacePreset {
  delivery?: ExportDeliveryPreset;
  scope?: 'document' | 'selection' | 'active-layer';
  background: ExportBackground;
  format: ExportFormat;
  name: string;
  previewBackdrop: ExportPreviewBackdrop;
  quality: number;
  sizes: ExportSizeTarget[];
}

export interface ExportWorkspacePresetDraft {
  delivery?: ExportDeliveryPreset;
  background: ExportBackground;
  format: ExportFormat;
  previewBackdrop: ExportPreviewBackdrop;
  quality: number;
  sizes: ExportSizeTarget[];
}

export interface ExportEstimateEligibility {
  eligible: boolean;
  reason: string;
}

export { clampExportScale, MAX_EXPORT_SCALE, MIN_EXPORT_SCALE };

export const EXPORT_WORKSPACE_PRESETS_STORAGE_KEY = 'gimpshop:export-workspace-presets';
export const EXPORT_ESTIMATE_MAX_PIXELS = 64_000_000;
/** The largest square whose pixels fit in memory; a larger one can only fail when it is saved. */
export const MAX_EXPORT_SQUARE_EDGE = Math.floor(Math.sqrt(MAX_RGBA8_BUFFER_BYTES / 4));
export const MAX_EXPORT_QUEUE_ITEMS = 8;
export const MAX_EXPORT_PRESETS = 12;

function finitePositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export function exportTargetDimensions(
  sourceWidth: number | null,
  sourceHeight: number | null,
  scale: number,
): { height: number | null; width: number | null } {
  if (!sourceWidth || !sourceHeight || !finitePositive(sourceWidth) || !finitePositive(sourceHeight)) {
    return { height: null, width: null };
  }

  const safeScale = clampExportScale(scale);

  return {
    height: Math.max(1, Math.round(sourceHeight * safeScale)),
    width: Math.max(1, Math.round(sourceWidth * safeScale)),
  };
}

export function exportScaleFromWidth(sourceWidth: number | null, targetWidth: number): number {
  if (!sourceWidth || !finitePositive(sourceWidth) || !finitePositive(targetWidth)) {
    return 1;
  }

  return clampExportScale(targetWidth / sourceWidth);
}

export function exportScaleFromHeight(sourceHeight: number | null, targetHeight: number): number {
  if (!sourceHeight || !finitePositive(sourceHeight) || !finitePositive(targetHeight)) {
    return 1;
  }

  return clampExportScale(targetHeight / sourceHeight);
}

export function exportScaleLabel(scale: number): string {
  const safeScale = clampExportScale(scale);
  const percent = Math.round(safeScale * 10_000) / 100;

  return (Number.isInteger(percent) ? percent.toFixed(0) : percent.toFixed(2).replace(/0+$/, '')) + '%';
}

export function suggestedExportSuffix(scale: number): string {
  const safeScale = clampExportScale(scale);
  // Four decimals so 0.25 and 0.2525 do not collide on one file name.
  const scaleText = safeScale.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');

  // ASCII: this is a filename suffix (`-2x`), not copy.
  return '-' + scaleText + 'x';
}

/** The two-decimal suffix rows saved before the four-decimal rule; still counts as suggested. */
function legacySuggestedExportSuffix(scale: number): string {
  const scaleText = clampExportScale(scale).toFixed(2).replace(/\.00$/, '').replace(/0$/, '');

  return '-' + scaleText + 'x';
}

export function withExportSizeScale(target: ExportSizeTarget, scale: number, includeSuffix: boolean): ExportSizeTarget {
  const safeScale = clampExportScale(scale);
  const wasSuggested = target.suffix === suggestedExportSuffix(target.scale)
    || target.suffix === legacySuggestedExportSuffix(target.scale);
  const suffix = includeSuffix && (target.suffix.trim().length === 0 || wasSuggested)
    ? suggestedExportSuffix(safeScale)
    : target.suffix;

  return target.scale === safeScale && target.suffix === suffix ? target : { scale: safeScale, suffix };
}

/**
 * The responsive ladder a queue is normally built from, smallest first.
 *
 * The four quick-scale buttons each disable themselves once their scale is
 * queued, so before this existed a queue that advertised eight slots had only
 * four ways to fill them: at four targets every add affordance was disabled and
 * the Scale/Width/Height fields edit the SELECTED target rather than creating
 * one. These rungs cover the usual 320/640/960/1280/1920 delivery set.
 */
const EXPORT_SCALE_LADDER = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4] as const;

function exportScaleIsQueued(targets: readonly ExportSizeTarget[], scale: number): boolean {
  // The same 0.0001 tolerance the export queue and `normalizeExportSizes` refuse
  // duplicates with, so this never proposes a scale the queue would drop.
  return targets.some((target) => Math.abs(target.scale - scale) < 0.0001);
}

/**
 * The next scale an "Add size" control can queue without colliding with one
 * already in the queue. Walks the ladder, then halves the smallest queued scale
 * until the result is free, so the answer is always a usable number.
 */
export function nextFreeExportScale(targets: readonly ExportSizeTarget[]): number {
  for (const scale of EXPORT_SCALE_LADDER) {
    if (!exportScaleIsQueued(targets, scale)) {
      return clampExportScale(scale);
    }
  }

  const smallest = targets.reduce((lowest, target) => Math.min(lowest, target.scale), Number.POSITIVE_INFINITY);
  let candidate = clampExportScale(Number.isFinite(smallest) ? smallest / 2 : 0.5);

  while (exportScaleIsQueued(targets, candidate) && candidate > MIN_EXPORT_SCALE) {
    candidate = clampExportScale(candidate / 2);
  }

  return candidate;
}

export function exportTargetValidationError(
  sourceWidth: number | null,
  sourceHeight: number | null,
  scale: number,
  squareSize?: number,
): string | null {
  const dimensions = exportTargetDimensions(sourceWidth, sourceHeight, scale);

  if (dimensions.width === null || dimensions.height === null) {
    return 'Open a document before configuring export dimensions.';
  }

  try {
    checkedRgba8BufferByteLength(dimensions.width, dimensions.height, 'Export target');
    if (squareSize !== undefined) checkedRgba8BufferByteLength(squareSize, squareSize, 'Export target');
    return null;
  } catch (error) {
    return errorMessage(error, 'The export target is too large.');
  }
}

export function exportEstimateEligibility(
  sourceWidth: number | null,
  sourceHeight: number | null,
  scale: number,
  squareSize = 0,
): ExportEstimateEligibility {
  const validationError = exportTargetValidationError(sourceWidth, sourceHeight, scale, squareSize || undefined);

  if (validationError) {
    return { eligible: false, reason: validationError };
  }

  const target = exportTargetDimensions(sourceWidth, sourceHeight, scale);
  if ((sourceWidth ?? 0) * (sourceHeight ?? 0) > EXPORT_ESTIMATE_MAX_PIXELS
    || Math.max((target.width ?? 0) * (target.height ?? 0), squareSize * squareSize) > EXPORT_ESTIMATE_MAX_PIXELS) {
    return { eligible: false, reason: 'Full-file preview is unavailable above 64 megapixels. Export is still available.' };
  }
  return {
    eligible: true,
    reason: 'Measured from the full-size image with these settings.',
  };
}

export function formatExportBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return 'Unknown';
  }

  // Units and precision are picked from the rounded value, so 1023.7 B reads
  // "1.0 KB" rather than "1024 B".
  const wholeBytes = Math.round(bytes);
  if (wholeBytes < 1024) {
    return wholeBytes.toString() + ' B';
  }

  const kilobytes = roundedExportUnit(bytes / 1024, 1, 0);
  if (Number(kilobytes) < 1024) {
    return kilobytes + ' KB';
  }

  return roundedExportUnit(bytes / (1024 * 1024), 2, 1) + ' MB';
}

/** Fixed text with `smallDigits` below 10 and `largeDigits` once the rounded value reaches 10. */
function roundedExportUnit(value: number, smallDigits: number, largeDigits: number): string {
  const small = value.toFixed(smallDigits);

  return Number(small) < 10 ? small : value.toFixed(largeDigits);
}

/** Resolves one name without normalizing away an editable queue row. */
export function exportTargetFileName(
  fileName: string,
  format: ExportFormat,
  target: ExportSizeTarget,
  targetCount: number,
): string {
  const extension = '.' + exportExtension(format);
  const normalizedName = exportFileNamePreview(fileName, format).downloadName;
  const stem = normalizedName.slice(0, -extension.length);
  const suffix = target.suffix.trim() || (targetCount > 1 ? suggestedExportSuffix(target.scale) : '');

  return exportFileNamePreview(stem + suffix, format).downloadName;
}

export function createExportWorkspacePreset(
  name: string,
  draft: ExportWorkspacePresetDraft,
): ExportWorkspacePreset | null {
  const safeName = name.trim().slice(0, 40);

  if (!safeName) {
    return null;
  }

  const sizes = normalizeExportSizes(draft.sizes);
  const delivery = draft.delivery === undefined ? undefined : parseExportDeliveryPreset(draft.delivery, draft.format, sizes.length);
  if (delivery === null || (delivery !== undefined && sizes.length !== draft.sizes.length)) return null;
  const opaque = draft.format === 'jpeg' || draft.format === 'bmp';
  const background = opaque && draft.background === 'transparent' ? 'white' : draft.background;
  if (delivery !== undefined && background !== (opaque && delivery.authoredBackground === 'transparent'
    ? 'white' : delivery.authoredBackground)) return null;

  return {
    ...(delivery !== undefined ? { delivery } : {}),
    background,
    format: draft.format,
    name: safeName,
    previewBackdrop: draft.previewBackdrop,
    quality: safeQuality(draft.quality),
    sizes,
  };
}

function normalizeExportSizes(value: unknown): ExportSizeTarget[] {
  if (!Array.isArray(value)) {
    return [{ scale: 1, suffix: '' }];
  }

  const sizes: ExportSizeTarget[] = [];

  for (const candidate of value) {
    if (!candidate || typeof candidate !== 'object') {
      continue;
    }

    const record = candidate as { scale?: unknown; suffix?: unknown };

    if (typeof record.scale !== 'number' || !finitePositive(record.scale)) {
      continue;
    }

    const scale = clampExportScale(record.scale);

    if (exportScaleIsQueued(sizes, scale)) {
      continue;
    }

    sizes.push({
      scale,
      suffix: typeof record.suffix === 'string' ? record.suffix.trim().slice(0, 32) : '',
    });

    if (sizes.length >= MAX_EXPORT_QUEUE_ITEMS) {
      break;
    }
  }

  return sizes.length > 0 ? sizes : [{ scale: 1, suffix: '' }];
}

function safeQuality(quality: number): number {
  if (!Number.isFinite(quality)) {
    return 0.92;
  }

  return Math.min(1, Math.max(0.01, Math.round(quality * 100) / 100));
}
