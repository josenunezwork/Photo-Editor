import { exportExtension } from '@/lib/export/encode';
import { MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';

import {
  batchExportBaseName,
  decollideExportStems,
  sanitizeBatchExportStem,
  type BatchExportPlanEntry,
  type NamedExportSubject,
} from './batchExport';

export type BatchExportFormat = 'jpeg' | 'png' | 'webp';
export type BatchExportLongEdgePreset = 'full' | '4096' | '2048' | '1600' | '1080' | 'custom' | 'square';
export type BatchExportNamingPattern =
  | 'title'
  | 'sku'
  | 'project-seq'
  | 'title-seq'
  | 'prefix-title'
  | 'prefix-seq';
export type BatchExportSourceChoice = 'edited' | 'originals';
export type BatchExportBackground = 'auto' | 'white' | 'black';
/** What a folder export does when a planned name already exists. Absent means 'keep-both'. */
export type BatchExportConflictPolicy = 'keep-both' | 'replace' | 'skip';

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
  readonly customSuffix?: string;
  readonly background?: BatchExportBackground;
  readonly sourceChoice: BatchExportSourceChoice;
  readonly includeExportListCsv?: boolean;
  readonly includeExportAuditCsv?: boolean;
  /** Stored only when not 'keep-both'; read it through batchExportConflictPolicy. */
  readonly conflictPolicy?: BatchExportConflictPolicy;
}

export const BATCH_EXPORT_SETTINGS_STORAGE_KEY = 'gimpshop.batchExportSettings.v1';
export const MIN_BATCH_EXPORT_LONG_EDGE_PX = 64;
export const MAX_BATCH_EXPORT_LONG_EDGE_PX = 16_384;
export const MAX_BATCH_EXPORT_SQUARE_EDGE_PX = Math.floor(Math.sqrt(MAX_RGBA8_BUFFER_BYTES / 4));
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
  'square',
];
const ADMITTED_NAMING_PATTERNS: readonly BatchExportNamingPattern[] = [
  'title',
  'sku',
  'project-seq',
  'title-seq',
  'prefix-title',
  'prefix-seq',
];
const ADMITTED_SOURCE_CHOICES: readonly BatchExportSourceChoice[] = ['edited', 'originals'];
const ADMITTED_CONFLICT_POLICIES: readonly BatchExportConflictPolicy[] = ['keep-both', 'replace', 'skip'];

/** The folder conflict policy of normalized or raw settings; anything unknown or absent is 'keep-both'. */
export function batchExportConflictPolicy(settings: { readonly conflictPolicy?: unknown }): BatchExportConflictPolicy {
  return ADMITTED_CONFLICT_POLICIES.find((item) => item === settings.conflictPolicy) ?? 'keep-both';
}

/** Replacing files is chosen for each export; a remembered or restored export never starts at 'replace'. */
function withoutRememberedReplace(settings: BatchExportSettings): BatchExportSettings {
  if (settings.conflictPolicy !== 'replace') return settings;
  const { conflictPolicy: _replace, ...rest } = settings;
  return Object.freeze(rest);
}

export function clampBatchExportLongEdgePx(value: number, square = false): number {
  if (!Number.isFinite(value)) return DEFAULT_BATCH_EXPORT_SETTINGS.customLongEdgePx;
  return Math.min(
    square ? MAX_BATCH_EXPORT_SQUARE_EDGE_PX : MAX_BATCH_EXPORT_LONG_EDGE_PX,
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
      ? clampBatchExportLongEdgePx(raw.customLongEdgePx, longEdgePreset === 'square')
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
  const includeExportListCsv = raw.includeExportListCsv === true;
  const includeExportAuditCsv = raw.includeExportAuditCsv === true;
  const customSuffix = typeof raw.customSuffix === 'string' ? raw.customSuffix.trim().slice(0, 64) : '';
  const background = raw.background === 'white' || raw.background === 'black' ? raw.background : undefined;
  const conflictPolicy = batchExportConflictPolicy(raw);

  return Object.freeze({
    format,
    longEdgePreset,
    customLongEdgePx,
    quality,
    namingPattern,
    customPrefix,
    sourceChoice,
    ...(customSuffix ? { customSuffix } : {}),
    ...(background ? { background } : {}),
    ...(includeExportListCsv ? { includeExportListCsv: true } : {}),
    ...(includeExportAuditCsv ? { includeExportAuditCsv: true } : {}),
    ...(conflictPolicy !== 'keep-both' ? { conflictPolicy } : {}),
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
    return withoutRememberedReplace(normalizeBatchExportSettings(JSON.parse(stored) as unknown));
  } catch {
    return DEFAULT_BATCH_EXPORT_SETTINGS;
  }
}

/** Persists the choices for next time, except 'replace'; returns the full normalized settings for this export. */
export function writeRememberedBatchExportSettings(
  settings: BatchExportSettings,
  storage: Pick<Storage, 'setItem'> | null = defaultStorage(),
): BatchExportSettings {
  const normalized = normalizeBatchExportSettings(settings);
  if (!storage) return normalized;
  try {
    storage.setItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY, JSON.stringify(withoutRememberedReplace(normalized)));
  } catch {
    // Storage quota or private-mode refusal must not block the requested export.
  }
  return normalized;
}

export function resolveBatchExportLongEdgePx(settings: BatchExportSettings): number | null {
  if (settings.longEdgePreset === 'full') return null;
  if (settings.longEdgePreset === 'custom' || settings.longEdgePreset === 'square') {
    return clampBatchExportLongEdgePx(settings.customLongEdgePx, settings.longEdgePreset === 'square');
  }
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

export const LOOK_EXPORT_CARRY_FIELDS = Object.freeze([
  'namingPattern', 'customPrefix', 'customSuffix', 'includeExportListCsv', 'includeExportAuditCsv',
] as const satisfies readonly (keyof BatchExportSettings)[]);

export function rememberLookExportChoices(
  draft: BatchExportSettings,
  previous: BatchExportSettings,
): BatchExportSettings {
  const {
    namingPattern, customPrefix, customSuffix, includeExportListCsv, includeExportAuditCsv,
  } = normalizeBatchExportSettings(draft);
  const {
    customSuffix: _suffix, includeExportListCsv: _csv, includeExportAuditCsv: _audit, ...previousWithoutOptionalChoices
  } = previous;
  return {
    ...previousWithoutOptionalChoices,
    namingPattern,
    customPrefix,
    ...(customSuffix ? { customSuffix } : {}),
    ...(includeExportListCsv ? { includeExportListCsv } : {}),
    ...(includeExportAuditCsv ? { includeExportAuditCsv } : {}),
  };
}

/** Kept photos start at native size with remembered naming and JPEG or transparent PNG. */
export function lookBatchExportSettings(
  hasTransparency: boolean,
  remembered = readRememberedBatchExportSettings(),
): BatchExportSettings {
  return rememberLookExportChoices(remembered, {
    ...DEFAULT_BATCH_EXPORT_SETTINGS,
    format: hasTransparency ? 'png' : 'jpeg',
    longEdgePreset: 'full',
    quality: 90,
    sourceChoice: 'edited',
  });
}

export const BATCH_EXPORT_LIST_FILE_NAME = 'export-list.csv';

export interface BatchExportListRow {
  readonly fileName: string;
  readonly sku: string;
  readonly width: number;
  readonly height: number;
}

const WINDOWS_RESERVED_STEM = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/iu;

function normalizedNameKey(name: string): string {
  return name.normalize('NFC').toLowerCase();
}

function escapeWindowsReservedStem(stem: string): string {
  const dot = stem.indexOf('.');
  const rawHead = dot >= 0 ? stem.slice(0, dot) : stem;
  const trimmedHead = rawHead.trimEnd();
  if (!WINDOWS_RESERVED_STEM.test(trimmedHead)) return stem;
  return dot >= 0 ? `${trimmedHead}_${stem.slice(dot)}` : `${trimmedHead}_`;
}

/**
 * Preserves shop SKU hyphens and underscores while stripping path separators,
 * control bytes, and reserved filename characters, and suffixes Windows device stems.
 */
export function batchExportSkuStem(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f\s]+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^[._-]+|[._-]+$/gu, '')
    .slice(0, 120);
  return cleaned.length > 0 ? escapeWindowsReservedStem(cleaned) : '';
}

function reserveUnderscoreSuffixedName(
  stem: string,
  extension: string,
  preferredPosition: number | undefined,
  allowPrimary: boolean,
  usedKeys: Set<string>,
  minimumSuffix = 2,
): string {
  if (allowPrimary) {
    const primary = `${stem}${extension}`;
    const key = normalizedNameKey(primary);
    if (!usedKeys.has(key)) {
      usedKeys.add(key);
      return primary;
    }
  }
  if (preferredPosition !== undefined && preferredPosition >= 2) {
    const positioned = `${stem}_${preferredPosition.toString()}${extension}`;
    const key = normalizedNameKey(positioned);
    if (!usedKeys.has(key)) {
      usedKeys.add(key);
      return positioned;
    }
  }
  for (let suffix = minimumSuffix; ; suffix += 1) {
    const candidate = `${stem}_${suffix.toString()}${extension}`;
    const key = normalizedNameKey(candidate);
    if (!usedKeys.has(key)) {
      usedKeys.add(key);
      return candidate;
    }
  }
}

interface SkuExportMember {
  readonly index: number;
  readonly stem: string;
  readonly position?: number;
}

function groupSkuExportSubjects(subjects: readonly NamedExportSubject[]) {
  const groups = new Map<string, SkuExportMember[]>();
  const fallbacks: { index: number; stem: string }[] = [];

  subjects.forEach((subject, index) => {
    const rawCode = subject.product?.sku ?? subject.product?.handle;
    const skuStem = rawCode ? batchExportSkuStem(rawCode) : '';
    if (skuStem.length > 0) {
      const key = normalizedNameKey(skuStem);
      const bucket = groups.get(key) ?? [];
      bucket.push({
        index,
        stem: skuStem,
        position: subject.product?.imagePosition,
      });
      groups.set(key, bucket);
    } else {
      fallbacks.push({ index, stem: batchExportBaseName(subject.title) });
    }
  });

  for (const members of groups.values()) {
    members.sort((left, right) => {
      if (left.position !== undefined && right.position !== undefined && left.position !== right.position) {
        return left.position - right.position;
      }
      if (left.position !== undefined && right.position === undefined) return -1;
      if (left.position === undefined && right.position !== undefined) return 1;
      return left.index - right.index;
    });
  }
  return { groups, fallbacks };
}

interface SkuPositionRange {
  readonly first: number;
  readonly last: number;
}

function skuPositionCoverage(members: readonly SkuExportMember[]) {
  let nextPosition = 1;
  const gaps: SkuPositionRange[] = [];
  for (const { position } of members) {
    if (position === undefined) break;
    if (position < nextPosition) continue;
    if (position > nextPosition) gaps.push({ first: nextPosition, last: position - 1 });
    nextPosition = position + 1;
  }
  return { gaps, nextPosition };
}

function planSkuBatchExportNames(
  subjects: readonly NamedExportSubject[],
  extension: string,
): BatchExportPlanEntry[] {
  const fileNames = new Array<string>(subjects.length);
  const usedKeys = new Set<string>();
  const minimumSuffixes = new Map<string, number>();
  const { groups, fallbacks } = groupSkuExportSubjects(subjects);

  // Reserve every SKU's primary name before a numbered photo or title fallback can take it.
  for (const [key, members] of groups) {
    const first = members[0]!;
    const primary = `${first.stem}${extension}`;
    usedKeys.add(normalizedNameKey(primary));
    if (first.position === 1 || first.position === undefined) fileNames[first.index] = primary;
    const { gaps, nextPosition } = skuPositionCoverage(members);
    if (gaps.length > 0) minimumSuffixes.set(key, nextPosition);
  }

  // Sparse groups keep their gaps. Complete groups retain their existing collision suffixes.
  for (const [key, members] of groups) {
    for (const member of members) {
      if (fileNames[member.index] !== undefined) continue;
      fileNames[member.index] = reserveUnderscoreSuffixedName(
        member.stem,
        extension,
        member.position,
        false,
        usedKeys,
        minimumSuffixes.get(key),
      );
    }
  }

  for (const item of fallbacks) {
    fileNames[item.index] = reserveUnderscoreSuffixedName(
      item.stem, extension, undefined, true, usedKeys, minimumSuffixes.get(normalizedNameKey(item.stem)),
    );
  }

  return subjects.map((subject, index) => ({
    id: subject.id,
    title: subject.title,
    fileName: fileNames[index] ?? `${batchExportBaseName(subject.title)}${extension}`,
  }));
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
    case 'sku':
    case 'title':
      return safeTitle;
  }
}

export interface BatchExportNamingPlan {
  readonly settings: BatchExportSettings;
  readonly names: readonly BatchExportPlanEntry[];
}

export type BatchExportResume = BatchExportNamingPlan & { readonly destination: BatchExportDestination['kind'] };

function catalogueNamingSubjects(
  subjects: readonly NamedExportSubject[],
  namingContext: readonly NamedExportSubject[],
): NamedExportSubject[] {
  const catalogue = [...namingContext];
  const catalogueIds = new Set(catalogue.map(subject => subject.id));
  for (const subject of subjects) {
    if (catalogueIds.has(subject.id)) continue;
    catalogueIds.add(subject.id);
    catalogue.push(subject);
  }
  return catalogue;
}

export function findBatchExportSkuPositionGaps(
  subjects: readonly NamedExportSubject[],
  namingContext?: readonly NamedExportSubject[],
): readonly { sku: string; gaps: readonly SkuPositionRange[] }[] {
  const catalogue = namingContext ? catalogueNamingSubjects(subjects, namingContext) : subjects;
  const includedIds = new Set(subjects.map(subject => subject.id));
  const { groups } = groupSkuExportSubjects(catalogue);
  return [...groups.values()].flatMap(members => {
    if (!members.some(member => includedIds.has(catalogue[member.index]!.id))) return [];
    const { gaps } = skuPositionCoverage(members);
    return gaps.length > 0 ? [{ sku: members[0]!.stem, gaps }] : [];
  });
}

export function planConfiguredBatchExportNames(
  subjects: readonly NamedExportSubject[],
  projectName: string,
  settings: BatchExportSettings,
  previous?: BatchExportNamingPlan,
  namingContext?: readonly NamedExportSubject[],
): BatchExportPlanEntry[] {
  const suffix = sanitizeBatchExportStem(settings.customSuffix ?? '');
  if (previous
    && previous.settings.format === settings.format
    && previous.settings.namingPattern === settings.namingPattern
    && (!batchExportUsesPrefix(settings.namingPattern) || previous.settings.customPrefix === settings.customPrefix)
    && sanitizeBatchExportStem(previous.settings.customSuffix ?? '') === suffix) {
    const namesById = new Map(previous.names.map(entry => [entry.id, entry.fileName]));
    const remaining = subjects.flatMap(({ id, title }) => {
      const fileName = namesById.get(id);
      return fileName ? [{ id, title, fileName }] : [];
    });
    if (remaining.length === subjects.length) return remaining;
  }
  const { namingPattern } = settings;
  if (namingContext && (namingPattern === 'sku' || namingPattern === 'title' || namingPattern === 'prefix-title')) {
    const catalogue = catalogueNamingSubjects(subjects, namingContext);
    const catalogueNames = planConfiguredBatchExportNames(catalogue, projectName, settings);
    const namesById = new Map(catalogueNames.map(entry => [entry.id, entry.fileName]));
    return subjects.map(({ id, title }) => ({ id, title, fileName: namesById.get(id)! }));
  }
  const extension = `.${exportExtension(settings.format)}`;
  const suffixPart = suffix ? `_${suffix}` : '';
  if (settings.namingPattern === 'sku') {
    return planSkuBatchExportNames(subjects, suffixPart + extension);
  }
  const padWidth = Math.max(3, String(subjects.length).length);
  return decollideExportStems(
    subjects.map((subject, index) => ({
      id: subject.id,
      title: subject.title,
      stem: buildStem(subject.title, projectName, String(index + 1).padStart(padWidth, '0'), settings) + suffixPart,
    })),
    extension,
  );
}

export function quoteCsvCell(value: string): string {
  const safeText = /^[\s]*[=+@\t\r-]/u.test(value) ? `'${value}` : value;
  return `"${safeText.replaceAll('"', '""')}"`;
}

/**
 * Formats the optional exported-files manifest CSV (`File Name`, `SKU`, `Width`,
 * `Height`, `Pixel Size`) with RFC 4180 quoting and spreadsheet formula protection.
 */
export function serializeBatchExportListCsv(rows: readonly BatchExportListRow[]): string {
  const header = ['File Name', 'SKU', 'Width', 'Height', 'Pixel Size'].map(quoteCsvCell).join(',');
  const body = rows.map((row) =>
    [
      row.fileName,
      row.sku,
      row.width.toString(),
      row.height.toString(),
      [row.width, row.height].join('x'),
    ]
      .map(quoteCsvCell)
      .join(','),
  );
  return [header, ...body].join('\r\n') + '\r\n';
}
