import { exportExtension } from '@/lib/export/encode';

import {
  batchExportBaseName,
  planUniqueExportNames,
  type BatchExportPlanEntry,
  type NamedExportSubject,
} from './batchExport';

export type BatchExportFormat = 'jpeg' | 'png' | 'webp';
export type BatchExportLongEdgePreset = 'full' | '4096' | '2048' | '1600' | '1080' | 'custom';
export type BatchExportNamingPattern =
  | 'title'
  | 'project-seq'
  | 'title-seq'
  | 'prefix-title'
  | 'prefix-seq';
export type BatchExportSourceChoice = 'edited' | 'originals';

export type BatchExportDestination =
  | { readonly kind: 'downloads' }
  | { readonly kind: 'folder'; readonly directory: FileSystemDirectoryHandle }
  | { readonly kind: 'zip' };

export const INDIVIDUAL_BATCH_EXPORT_LIMIT = 2;

export interface BatchExportSettings {
  readonly format: BatchExportFormat;
  readonly longEdgePreset: BatchExportLongEdgePreset;
  readonly customLongEdgePx: number;
  readonly quality: number;
  readonly namingPattern: BatchExportNamingPattern;
  readonly customPrefix: string;
  readonly sourceChoice: BatchExportSourceChoice;
}

export const BATCH_EXPORT_SETTINGS_STORAGE_KEY = 'gimpshop.batchExportSettings.v1';
export const MIN_BATCH_EXPORT_LONG_EDGE_PX = 64;
export const MAX_BATCH_EXPORT_LONG_EDGE_PX = 16_384;
export const MIN_BATCH_EXPORT_QUALITY = 10;
export const MAX_BATCH_EXPORT_QUALITY = 100;

export const DEFAULT_BATCH_EXPORT_SETTINGS: BatchExportSettings = Object.freeze({
  format: 'jpeg',
  longEdgePreset: 'full',
  customLongEdgePx: 2048,
  quality: 90,
  namingPattern: 'title',
  customPrefix: 'catalogue',
  sourceChoice: 'edited',
});

const ADMITTED_FORMATS: readonly BatchExportFormat[] = ['jpeg', 'png', 'webp'];
const ADMITTED_LONG_EDGE_PRESETS: readonly BatchExportLongEdgePreset[] = [
  'full',
  '4096',
  '2048',
  '1600',
  '1080',
  'custom',
];
const ADMITTED_NAMING_PATTERNS: readonly BatchExportNamingPattern[] = [
  'title',
  'project-seq',
  'title-seq',
  'prefix-title',
  'prefix-seq',
];
const ADMITTED_SOURCE_CHOICES: readonly BatchExportSourceChoice[] = ['edited', 'originals'];

export function clampBatchExportLongEdgePx(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_BATCH_EXPORT_SETTINGS.customLongEdgePx;
  return Math.min(
    MAX_BATCH_EXPORT_LONG_EDGE_PX,
    Math.max(MIN_BATCH_EXPORT_LONG_EDGE_PX, Math.round(value)),
  );
}

export function clampBatchExportQuality(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_BATCH_EXPORT_SETTINGS.quality;
  return Math.min(MAX_BATCH_EXPORT_QUALITY, Math.max(MIN_BATCH_EXPORT_QUALITY, Math.round(value)));
}

export function normalizeBatchExportSettings(candidate: unknown): BatchExportSettings {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return DEFAULT_BATCH_EXPORT_SETTINGS;
  }
  const raw = candidate as Record<string, unknown>;
  const format = ADMITTED_FORMATS.find((item) => item === raw.format) ?? DEFAULT_BATCH_EXPORT_SETTINGS.format;
  const longEdgePreset =
    ADMITTED_LONG_EDGE_PRESETS.find((item) => item === raw.longEdgePreset)
    ?? DEFAULT_BATCH_EXPORT_SETTINGS.longEdgePreset;
  const customLongEdgePx =
    typeof raw.customLongEdgePx === 'number'
      ? clampBatchExportLongEdgePx(raw.customLongEdgePx)
      : DEFAULT_BATCH_EXPORT_SETTINGS.customLongEdgePx;
  const quality =
    typeof raw.quality === 'number'
      ? clampBatchExportQuality(raw.quality)
      : DEFAULT_BATCH_EXPORT_SETTINGS.quality;
  const namingPattern =
    ADMITTED_NAMING_PATTERNS.find((item) => item === raw.namingPattern)
    ?? DEFAULT_BATCH_EXPORT_SETTINGS.namingPattern;
  const customPrefix =
    typeof raw.customPrefix === 'string' && raw.customPrefix.trim().length > 0
      ? raw.customPrefix.trim().slice(0, 64)
      : DEFAULT_BATCH_EXPORT_SETTINGS.customPrefix;
  const sourceChoice =
    ADMITTED_SOURCE_CHOICES.find((item) => item === raw.sourceChoice)
    ?? DEFAULT_BATCH_EXPORT_SETTINGS.sourceChoice;

  return Object.freeze({
    format,
    longEdgePreset,
    customLongEdgePx,
    quality,
    namingPattern,
    customPrefix,
    sourceChoice,
  });
}

function defaultStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

export function readRememberedBatchExportSettings(
  storage: Pick<Storage, 'getItem'> | null = defaultStorage(),
): BatchExportSettings {
  if (!storage) return DEFAULT_BATCH_EXPORT_SETTINGS;
  try {
    const stored = storage.getItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
    if (!stored) return DEFAULT_BATCH_EXPORT_SETTINGS;
    return normalizeBatchExportSettings(JSON.parse(stored) as unknown);
  } catch {
    return DEFAULT_BATCH_EXPORT_SETTINGS;
  }
}

export function writeRememberedBatchExportSettings(
  settings: BatchExportSettings,
  storage: Pick<Storage, 'setItem'> | null = defaultStorage(),
): BatchExportSettings {
  const normalized = normalizeBatchExportSettings(settings);
  if (!storage) return normalized;
  try {
    storage.setItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Storage quota or private-mode refusal must not block the requested export.
  }
  return normalized;
}

export function resolveBatchExportLongEdgePx(settings: BatchExportSettings): number | null {
  if (settings.longEdgePreset === 'full') return null;
  if (settings.longEdgePreset === 'custom') return clampBatchExportLongEdgePx(settings.customLongEdgePx);
  return Number(settings.longEdgePreset);
}

export function batchExportUsesPrefix(pattern: BatchExportNamingPattern): boolean {
  return pattern === 'prefix-title' || pattern === 'prefix-seq';
}

export function batchExportFormatSupportsQuality(format: BatchExportFormat): boolean {
  return format === 'jpeg' || format === 'webp';
}

export function isTransparentLookBackground(background: string | null | undefined): boolean {
  if (!background) return false;
  const normalized = background.trim().toLowerCase();
  if (normalized === 'transparent') return true;
  return /^#[0-9a-f]{8}$/.test(normalized) && Number.parseInt(normalized.slice(7, 9), 16) < 255;
}

/** Shop-friendly defaults when exporting photos kept from a look: native size, SKU-preserving names, JPEG on white or PNG for transparency. */
export function lookBatchExportSettings(hasTransparency: boolean): BatchExportSettings {
  return {
    ...DEFAULT_BATCH_EXPORT_SETTINGS,
    format: hasTransparency ? 'png' : 'jpeg',
    longEdgePreset: 'full',
    quality: 90,
    namingPattern: 'title',
    sourceChoice: 'edited',
  };
}

function buildStem(
  title: string,
  projectName: string,
  sequenceLabel: string,
  settings: BatchExportSettings,
): string {
  const safeTitle = batchExportBaseName(title);
  const safeProject = batchExportBaseName(projectName);
  const safePrefix = batchExportBaseName(settings.customPrefix || DEFAULT_BATCH_EXPORT_SETTINGS.customPrefix);

  switch (settings.namingPattern) {
    case 'project-seq':
      return `${safeProject}_${sequenceLabel}`;
    case 'title-seq':
      return `${safeTitle}_${sequenceLabel}`;
    case 'prefix-title':
      return `${safePrefix}_${safeTitle}`;
    case 'prefix-seq':
      return `${safePrefix}_${sequenceLabel}`;
    case 'title':
      return safeTitle;
  }
}

export function planConfiguredBatchExportNames(
  subjects: readonly NamedExportSubject[],
  projectName: string,
  settings: BatchExportSettings,
): BatchExportPlanEntry[] {
  const padWidth = Math.max(3, String(subjects.length).length);
  const extension = `.${exportExtension(settings.format)}`;
  const stemmed = subjects.map((subject, index) => ({
    id: subject.id,
    title: buildStem(subject.title, projectName, String(index + 1).padStart(padWidth, '0'), settings),
  }));
  const decollided = planUniqueExportNames(stemmed, extension);
  return decollided.map((entry, index) => ({
    id: entry.id,
    title: subjects[index]?.title ?? entry.title,
    fileName: entry.fileName,
  }));
}
