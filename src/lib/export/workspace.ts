import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { errorMessage } from '@/lib/platform/errors';
import { exportExtension, type ExportFormat } from '@/lib/export/encode';
import { exportFileNamePreview, type ExportBackground } from '@/lib/export/summary';
import { parseExportDeliveryPreset, type ExportDeliveryPreset } from './exportDeliveryPreset';
import { isRecord } from '@/lib/guards';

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

export const EXPORT_WORKSPACE_PRESETS_STORAGE_KEY = 'gimpshop:export-workspace-presets';
export const EXPORT_ESTIMATE_MAX_PIXELS = 16_000_000;
export const MAX_EXPORT_QUEUE_ITEMS = 8;
export const MIN_EXPORT_SCALE = 0.01;
export const MAX_EXPORT_SCALE = 8;
export const MAX_EXPORT_PRESETS = 12;

function finitePositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export function clampExportScale(scale: number): number {
  if (!finitePositive(scale)) {
    return 1;
  }

  return Math.min(MAX_EXPORT_SCALE, Math.max(MIN_EXPORT_SCALE, Math.round(scale * 10_000) / 10_000));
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
  const scaleText = safeScale.toFixed(2).replace(/\.00$/, '').replace(/0$/, '');

  // ASCII: this is a filename suffix (`-2x`), not copy.
  return '-' + scaleText + 'x';
}

export function withExportSizeScale(target: ExportSizeTarget, scale: number, includeSuffix: boolean): ExportSizeTarget {
  const safeScale = clampExportScale(scale);
  const previousSuggestedSuffix = suggestedExportSuffix(target.scale);
  const suffix = includeSuffix && (target.suffix.trim().length === 0 || target.suffix === previousSuggestedSuffix)
    ? suggestedExportSuffix(safeScale)
    : target.suffix;

  return target.scale === safeScale && target.suffix === suffix ? target : { scale: safeScale, suffix };
}

export function addExportSizeTarget(targets: ExportSizeTarget[], scale: number): ExportSizeTarget[] {
  const safeTargets = normalizeExportSizes(targets);
  const safeScale = clampExportScale(scale);

  if (safeTargets.some((target) => Math.abs(target.scale - safeScale) < 0.0001) || safeTargets.length >= MAX_EXPORT_QUEUE_ITEMS) {
    return safeTargets;
  }

  const withRequiredSuffixes = safeTargets.map((target) => (
    target.suffix.trim().length > 0 ? target : { ...target, suffix: suggestedExportSuffix(target.scale) }
  ));

  return [...withRequiredSuffixes, { scale: safeScale, suffix: suggestedExportSuffix(safeScale) }];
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
  // The same 0.0001 tolerance `addExportSizeTarget` refuses duplicates with, so
  // this never proposes a scale the queue would silently drop.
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

export function removeExportSizeTarget(targets: ExportSizeTarget[], index: number): ExportSizeTarget[] {
  const safeTargets = normalizeExportSizes(targets);

  if (safeTargets.length <= 1 || index < 0 || index >= safeTargets.length) {
    return safeTargets;
  }

  const next = safeTargets.filter((_, targetIndex) => targetIndex !== index);

  return next.length === 1 ? [{ ...next[0], suffix: '' }] : next;
}

export function exportTargetValidationError(
  sourceWidth: number | null,
  sourceHeight: number | null,
  scale: number,
): string | null {
  const dimensions = exportTargetDimensions(sourceWidth, sourceHeight, scale);

  if (dimensions.width === null || dimensions.height === null) {
    return 'Open a document before configuring export dimensions.';
  }

  try {
    checkedRgba8BufferByteLength(dimensions.width, dimensions.height, 'Export target');
    return null;
  } catch (error) {
    return errorMessage(error, 'The export target is too large.');
  }
}

export function exportEstimateEligibility(
  sourceWidth: number | null,
  sourceHeight: number | null,
  scale: number,
): ExportEstimateEligibility {
  const validationError = exportTargetValidationError(sourceWidth, sourceHeight, scale);

  if (validationError) {
    return { eligible: false, reason: validationError };
  }

  const dimensions = exportTargetDimensions(sourceWidth, sourceHeight, scale);
  const sourcePixels = (sourceWidth ?? 0) * (sourceHeight ?? 0);
  const targetPixels = (dimensions.width ?? 0) * (dimensions.height ?? 0);

  if (sourcePixels > EXPORT_ESTIMATE_MAX_PIXELS || targetPixels > EXPORT_ESTIMATE_MAX_PIXELS) {
    return {
      eligible: false,
      reason: 'Measured size is skipped above 16 megapixels to keep the editor responsive.',
    };
  }

  return {
    eligible: true,
    reason: 'Measured from a full-resolution compositor snapshot using the selected encoder settings.',
  };
}

export function formatExportBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return 'Unknown';
  }

  if (bytes < 1024) {
    return Math.round(bytes).toString() + ' B';
  }

  if (bytes < 1024 * 1024) {
    return (bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0) + ' KB';
  }

  return (bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 2 : 1) + ' MB';
}

export function buildExportDownloadTargets(
  fileName: string,
  format: ExportFormat,
  sizes: ExportSizeTarget[],
  sourceWidth: number,
  sourceHeight: number,
): ExportDownloadTarget[] {
  const safeSizes = normalizeExportSizes(sizes);
  return safeSizes.map((target) => {
    const dimensions = exportTargetDimensions(sourceWidth, sourceHeight, target.scale);

    return {
      ...target,
      fileName: exportTargetFileName(fileName, format, target, safeSizes.length),
      height: dimensions.height ?? 1,
      width: dimensions.width ?? 1,
    };
  });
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

export function upsertExportWorkspacePreset(
  presets: ExportWorkspacePreset[],
  preset: ExportWorkspacePreset,
): ExportWorkspacePreset[] {
  const normalizedName = preset.name.toLocaleLowerCase();
  const others = presets.filter((candidate) => candidate.name.toLocaleLowerCase() !== normalizedName);

  return [preset, ...others].slice(0, MAX_EXPORT_PRESETS);
}

export function removeExportWorkspacePreset(
  presets: ExportWorkspacePreset[],
  name: string,
): ExportWorkspacePreset[] {
  const normalizedName = name.trim().toLocaleLowerCase();

  return presets.filter((preset) => preset.name.toLocaleLowerCase() !== normalizedName);
}

export function parseExportWorkspacePresets(raw: string | null): ExportWorkspacePreset[] {
  if (!raw) {
    return [];
  }

  try {
    const value: unknown = JSON.parse(raw);

    if (!Array.isArray(value)) {
      return [];
    }

    return value
      .map(parseExportWorkspacePreset)
      .filter((preset): preset is ExportWorkspacePreset => preset !== null)
      .slice(0, MAX_EXPORT_PRESETS);
  } catch {
    return [];
  }
}

export function loadExportWorkspacePresets(): ExportWorkspacePreset[] {
  try {
    const raw = typeof localStorage !== 'undefined'
      ? localStorage.getItem(EXPORT_WORKSPACE_PRESETS_STORAGE_KEY)
      : null;

    return parseExportWorkspacePresets(raw);
  } catch {
    return [];
  }
}

export function persistExportWorkspacePresets(presets: ExportWorkspacePreset[]): boolean {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(EXPORT_WORKSPACE_PRESETS_STORAGE_KEY, JSON.stringify(presets.slice(0, MAX_EXPORT_PRESETS)));
      return true;
    }
  } catch {
    // Ignore storage availability and quota failures; export remains usable without saved presets.
  }

  return false;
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

    if (sizes.some((size) => Math.abs(size.scale - scale) < 0.0001)) {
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

function parseExportWorkspacePreset(value: unknown): ExportWorkspacePreset | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  const format = record.format === 'jpeg' || record.format === 'webp' || record.format === 'avif' || record.format === 'tiff' || record.format === 'bmp' || record.format === 'pdf'
    ? record.format
    : record.format === 'png'
      ? 'png'
      : null;
  const background = record.background === 'white' || record.background === 'black'
    ? record.background
    : record.background === 'transparent'
      ? 'transparent'
      : null;
  const previewBackdrop = record.previewBackdrop === 'white' || record.previewBackdrop === 'black'
    ? record.previewBackdrop
    : record.previewBackdrop === 'transparent'
      ? 'transparent'
      : null;

  if (typeof record.name !== 'string' || !record.name.trim() || !format || !background || !previewBackdrop) {
    return null;
  }

  if (Object.prototype.hasOwnProperty.call(record, 'delivery')) {
    if (Object.keys(record).some((key) => !['name', 'format', 'background', 'previewBackdrop', 'quality', 'sizes', 'scope', 'delivery'].includes(key))
      || (record.scope !== undefined && record.scope !== 'document' && record.scope !== 'selection' && record.scope !== 'active-layer')
      || typeof record.quality !== 'number' || !Array.isArray(record.sizes)
      || record.sizes.some((size) => !isRecord(size) || Object.keys(size).some((key) => key !== 'scale' && key !== 'suffix')
        || typeof size.scale !== 'number' || typeof size.suffix !== 'string')) return null;
    const delivery = parseExportDeliveryPreset(record.delivery, format, record.sizes.length);
    if (!delivery) return null;
    const preset = createExportWorkspacePreset(record.name, {
      background, format, previewBackdrop, quality: record.quality,
      sizes: record.sizes as ExportSizeTarget[], delivery,
    });
    if (!preset || preset.name !== record.name || preset.quality !== record.quality || preset.background !== background
      || preset.sizes.some((size, index) => size.scale !== (record.sizes[index] as ExportSizeTarget).scale
        || size.suffix !== (record.sizes[index] as ExportSizeTarget).suffix)) return null;
    return { ...preset, ...(record.scope !== undefined ? { scope: record.scope } : {}) };
  }

  return createExportWorkspacePreset(record.name, {
    background,
    format,
    previewBackdrop,
    quality: typeof record.quality === 'number' ? record.quality : 0.92,
    sizes: normalizeExportSizes(record.sizes),
  });
}

function safeQuality(quality: number): number {
  if (!Number.isFinite(quality)) {
    return 0.92;
  }

  return Math.min(1, Math.max(0.01, Math.round(quality * 100) / 100));
}
