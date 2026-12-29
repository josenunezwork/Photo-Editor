import { largestExportSquare } from '@/lib/export/exportSizeLimits';

import {
  MAX_NAME_TEMPLATE_LENGTH,
  nameTemplateUsesToken,
  parseFolderTemplate,
  parseNameTemplate,
  renderNameTemplate,
  type NameTemplateParse,
  type NameTemplatePart,
  type NameTemplateValues,
} from './batchExportNameTemplate';
import { normalizeBatchExportMaxFileKb } from './batchExportFileSize';
import { localStorageOrNull } from './localRecordList';

export type BatchExportFormat = 'jpeg' | 'png' | 'webp';
export type BatchExportLongEdgePreset = 'full' | '4096' | '2048' | '1600' | '1080' | 'custom' | 'square';
export type BatchExportNamingPattern =
  | 'title'
  | 'sku'
  | 'project-seq'
  | 'title-seq'
  | 'prefix-title'
  | 'prefix-seq'
  | 'template';
export type BatchExportSourceChoice = 'edited' | 'originals';
export type BatchExportBackground = 'auto' | 'white' | 'black';
/** What a folder export does when a planned name already exists. Absent means 'keep-both'. */
export type BatchExportConflictPolicy = 'keep-both' | 'replace' | 'skip';

export type BatchExportDestination =
  | { readonly kind: 'downloads' }
  | {
    readonly kind: 'folder';
    readonly directory: FileSystemDirectoryHandle;
    /** Files without a receipt the person agreed to replace after seeing their names: path key → SHA-256 as seen. */
    readonly agreed?: ReadonlyMap<string, string>;
  }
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
  /**
   * Used when namingPattern is 'template'; stored only when it parses. An older build drops it and
   * reads 'template' as the default pattern, so the key is not bumped.
   */
  readonly nameTemplate?: string;
  /**
   * The export list CSV's optional trailing "Alt Text" column, in the file-name `{token}` grammar without `{position}`.
   * Stored only when it parses; an older build ignores the key, so it is not bumped. A `{look}` template is kept and
   * checked at export time, where only a Look export can fill it (altTextTemplateNeedsLook).
   */
  readonly altTextTemplate?: string;
  /**
   * One subfolder per photo for folder and ZIP exports, in the name `{token}` grammar limited to `{sku}`, `{project}`,
   * `{look}` and `{title}` (parseFolderTemplate). Stored only when it parses; absent means every file at the top, as
   * before. An older build ignores the key, so it is not bumped.
   */
  readonly folderTemplate?: string;
  readonly background?: BatchExportBackground;
  readonly sourceChoice: BatchExportSourceChoice;
  /**
   * Enlarges smaller photos to fill the square when `longEdgePreset === 'square'`; ignored for other sizes and `canvas`.
   * Stored only when `true` for square exports without `canvas`; an older build ignores the key, so it is not bumped.
   */
  readonly enlargeToSquare?: true;
  readonly includeExportListCsv?: boolean;
  readonly includeExportAuditCsv?: boolean;
  /** Stored only when not 'keep-both'; read it through batchExportConflictPolicy. */
  readonly conflictPolicy?: BatchExportConflictPolicy;
  /**
   * "Keep each file under N KB" (1 KB = 1000 bytes) for JPEG and WebP; PNG ignores it. Stored only when valid; an older
   * build ignores the key, so it is not bumped. Absent means no cap.
   */
  readonly maxFileKb?: number;
  /**
   * The Author written into every exported JPEG and PNG (WebP files carry none). Stored only when non-empty after
   * normalizeBatchExportFileText; an older build ignores the key, so it is not bumped. Absent means no metadata, as before.
   */
  readonly fileAuthor?: string;
  /** The Copyright written like fileAuthor; same storage rules. */
  readonly fileCopyright?: string;
  /**
   * A project destination's exact file size: the photo is fitted inside and centred, never enlarged, and
   * `customLongEdgePx` is ignored. The export dialog never sets it. Absent means the long-edge choice, as before.
   */
  readonly canvas?: BatchExportCanvas;
  /**
   * A project destination's width target: the photo scales to `customLongEdgePx` wide (never enlarged), with height
   * keeping its shape. The export dialog never sets it. Absent means the long-edge choice, as before.
   */
  readonly fitBy?: 'width';
  /** `#rrggbb` a project destination fills behind the photo with; wins over `background`. The dialog never sets it. */
  readonly backgroundColor?: string;
}

export interface BatchExportCanvas {
  readonly width: number;
  readonly height: number;
}

export const BATCH_EXPORT_SETTINGS_STORAGE_KEY = 'gimpshop.batchExportSettings.v1';
export const MIN_BATCH_EXPORT_LONG_EDGE_PX = 64;
export const MAX_BATCH_EXPORT_LONG_EDGE_PX = 16_384;
export const MAX_BATCH_EXPORT_SQUARE_EDGE_PX = largestExportSquare(['png', 'jpeg', 'webp']);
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
  'template',
];
const ADMITTED_SOURCE_CHOICES: readonly BatchExportSourceChoice[] = ['edited', 'originals'];
const ADMITTED_CONFLICT_POLICIES: readonly BatchExportConflictPolicy[] = ['keep-both', 'replace', 'skip'];

/** The folder conflict policy of normalized or raw settings; anything unknown or absent is 'keep-both'. */
export function batchExportConflictPolicy(settings: { readonly conflictPolicy?: unknown }): BatchExportConflictPolicy {
  return ADMITTED_CONFLICT_POLICIES.find((item) => item === settings.conflictPolicy) ?? 'keep-both';
}

/** Replacing files is chosen for each export; a remembered or restored export never starts at 'replace'. */
export function withoutRememberedReplace(settings: BatchExportSettings): BatchExportSettings {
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
  const nameTemplate = normalizeNameTemplate(raw.nameTemplate);
  const altTextTemplate = normalizeAltTextTemplate(raw.altTextTemplate);
  const folderTemplate = normalizeFolderTemplate(raw.folderTemplate);
  const admittedPattern = ADMITTED_NAMING_PATTERNS.find((item) => item === raw.namingPattern);
  // A missing or invalid template cannot name files, so the stored choice reads as the default pattern.
  const namingPattern = admittedPattern && (admittedPattern !== 'template' || nameTemplate)
    ? admittedPattern
    : DEFAULT_BATCH_EXPORT_SETTINGS.namingPattern;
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
  const maxFileKb = normalizeBatchExportMaxFileKb(raw.maxFileKb);
  const canvas = normalizeBatchExportCanvas(raw.canvas);
  const fitBy = raw.fitBy === 'width' && !canvas && longEdgePreset !== 'full' && longEdgePreset !== 'square' ? 'width' as const : undefined;
  const enlargeToSquare = raw.enlargeToSquare === true && longEdgePreset === 'square' && !canvas;
  const backgroundColor = typeof raw.backgroundColor === 'string' && /^#[0-9a-f]{6}$/.test(raw.backgroundColor) ? raw.backgroundColor : undefined;
  const fileAuthor = normalizeBatchExportFileText(raw.fileAuthor, MAX_BATCH_EXPORT_FILE_AUTHOR_LENGTH);
  const fileCopyright = normalizeBatchExportFileText(raw.fileCopyright, MAX_BATCH_EXPORT_FILE_COPYRIGHT_LENGTH);

  return Object.freeze({
    format,
    longEdgePreset,
    customLongEdgePx,
    quality,
    namingPattern,
    customPrefix,
    sourceChoice,
    ...(customSuffix ? { customSuffix } : {}),
    ...(nameTemplate ? { nameTemplate } : {}),
    ...(altTextTemplate ? { altTextTemplate } : {}),
    ...(folderTemplate ? { folderTemplate } : {}),
    ...(background ? { background } : {}),
    ...(enlargeToSquare ? { enlargeToSquare: true as const } : {}),
    ...(includeExportListCsv ? { includeExportListCsv: true } : {}),
    ...(includeExportAuditCsv ? { includeExportAuditCsv: true } : {}),
    ...(conflictPolicy !== 'keep-both' ? { conflictPolicy } : {}),
    ...(maxFileKb === undefined ? {} : { maxFileKb }),
    ...(fileAuthor ? { fileAuthor } : {}),
    ...(fileCopyright ? { fileCopyright } : {}),
    ...(canvas ? { canvas } : {}),
    ...(fitBy ? { fitBy } : {}),
    ...(backgroundColor ? { backgroundColor } : {}),
  });
}

/** Both sides whole and within what every export format can hold, or undefined; never throws. */
function normalizeBatchExportCanvas(value: unknown): BatchExportCanvas | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { width, height } = value as Record<string, unknown>;
  const side = (px: unknown): px is number => typeof px === 'number' && Number.isSafeInteger(px)
    && px >= MIN_BATCH_EXPORT_LONG_EDGE_PX && px <= MAX_BATCH_EXPORT_SQUARE_EDGE_PX;
  return side(width) && side(height) ? Object.freeze({ width, height }) : undefined;
}

/** The export metadata writer's character limits (EXPORT_METADATA_CHARACTER_LIMITS), kept here so settings stay import-light. */
export const MAX_BATCH_EXPORT_FILE_AUTHOR_LENGTH = 256;
export const MAX_BATCH_EXPORT_FILE_COPYRIGHT_LENGTH = 512;

/**
 * One line of text the metadata writer accepts, or undefined: NFC, whitespace collapsed and trimmed, control characters
 * and lone surrogates dropped, cut to `limit` characters. Never throws.
 */
export function normalizeBatchExportFileText(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.normalize('NFC')
    .replace(/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const text = Array.from(cleaned).slice(0, limit).join('').trimEnd();
  return text || undefined;
}

/** JPEG and PNG carry the typed Author and Copyright; WebP does not (formatCarriesExportMetadata). */
export function batchExportFormatCarriesFileMetadata(format: BatchExportFormat): boolean {
  return format === 'jpeg' || format === 'png';
}

/** The metadata for each exported file, or undefined when nothing was typed or the format cannot carry it. */
export function batchExportFileMetadata(
  settings: Pick<BatchExportSettings, 'format' | 'fileAuthor' | 'fileCopyright'>,
): { readonly author?: string; readonly copyright?: string } | undefined {
  if (!batchExportFormatCarriesFileMetadata(settings.format)) return undefined;
  const author = normalizeBatchExportFileText(settings.fileAuthor, MAX_BATCH_EXPORT_FILE_AUTHOR_LENGTH);
  const copyright = normalizeBatchExportFileText(settings.fileCopyright, MAX_BATCH_EXPORT_FILE_COPYRIGHT_LENGTH);
  if (!author && !copyright) return undefined;
  return Object.freeze({ ...(author ? { author } : {}), ...(copyright ? { copyright } : {}) });
}

/** A trimmed template that parses, or undefined; never throws. */
export function normalizeNameTemplate(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length > MAX_NAME_TEMPLATE_LENGTH) return undefined;
  return parseNameTemplate(trimmed).ok ? trimmed : undefined;
}

/** A trimmed subfolder template that parses, or undefined; never throws. */
export function normalizeFolderTemplate(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length > MAX_NAME_TEMPLATE_LENGTH) return undefined;
  return parseFolderTemplate(trimmed).ok ? trimmed : undefined;
}

/**
 * The alt-text grammar: the file-name template without `{position}`, which the export list cannot fill yet; it reads
 * as an unknown token, so the dialog gives the same reason as any other unknown name. `{look}` parses: whether this
 * export has a Look to fill it is a separate check (altTextTemplateNeedsLook).
 */
export function parseAltTextTemplate(text: string): NameTemplateParse {
  const parsed = parseNameTemplate(text);
  if (!parsed.ok) return parsed;
  if (nameTemplateUsesToken(parsed.parts, 'position')) return { ok: false, error: { kind: 'unknown-token', token: '{position}' } };
  return parsed;
}

/** True when the parts use `{look}` and this export has no Look name, so the alt text cannot be rendered. */
export function altTextTemplateNeedsLook(parts: readonly NameTemplatePart[], look: string | undefined): boolean {
  return nameTemplateUsesToken(parts, 'look') && !look?.trim();
}

/** A trimmed alt-text template that parses, or undefined; never throws. */
export function normalizeAltTextTemplate(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length > MAX_NAME_TEMPLATE_LENGTH) return undefined;
  return parseAltTextTemplate(trimmed).ok ? trimmed : undefined;
}

export const MAX_BATCH_EXPORT_ALT_TEXT_LENGTH = 250;

/** Plain text, not a file name: no sanitising, whitespace collapsed, at most 250 characters. */
export function renderBatchExportAltText(parts: readonly NameTemplatePart[], values: NameTemplateValues): string {
  const text = renderNameTemplate(parts, values).replace(/\s+/gu, ' ').trim();
  return Array.from(text).slice(0, MAX_BATCH_EXPORT_ALT_TEXT_LENGTH).join('').trimEnd();
}

export function readRememberedBatchExportSettings(
  storage: Pick<Storage, 'getItem'> | null = localStorageOrNull(),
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
  storage: Pick<Storage, 'setItem'> | null = localStorageOrNull(),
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

export { isTransparentLookBackground } from './transparentLookBackground';

export const LOOK_EXPORT_CARRY_FIELDS = Object.freeze([
  'namingPattern', 'customPrefix', 'customSuffix', 'nameTemplate', 'includeExportListCsv', 'includeExportAuditCsv',
  'altTextTemplate', 'fileAuthor', 'fileCopyright',
] as const satisfies readonly (keyof BatchExportSettings)[]);

export function rememberLookExportChoices(
  draft: BatchExportSettings,
  previous: BatchExportSettings,
): BatchExportSettings {
  const {
    namingPattern, customPrefix, customSuffix, nameTemplate, includeExportListCsv, includeExportAuditCsv,
    altTextTemplate, fileAuthor, fileCopyright,
  } = normalizeBatchExportSettings(draft);
  const {
    customSuffix: _suffix, nameTemplate: _template, includeExportListCsv: _csv, includeExportAuditCsv: _audit,
    altTextTemplate: _altText, fileAuthor: _author, fileCopyright: _copyright,
    ...previousWithoutOptionalChoices
  } = previous;
  return {
    ...previousWithoutOptionalChoices,
    namingPattern,
    customPrefix,
    ...(customSuffix ? { customSuffix } : {}),
    ...(nameTemplate ? { nameTemplate } : {}),
    ...(includeExportListCsv ? { includeExportListCsv } : {}),
    ...(includeExportAuditCsv ? { includeExportAuditCsv } : {}),
    ...(altTextTemplate ? { altTextTemplate } : {}),
    ...(fileAuthor ? { fileAuthor } : {}),
    ...(fileCopyright ? { fileCopyright } : {}),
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
  /** Written only when the list has an alt-text column. */
  readonly altText?: string;
}

export function quoteCsvCell(value: string): string {
  const safeText = /^[\s]*[=+@\t\r-]/u.test(value) ? `'${value}` : value;
  return `"${safeText.replaceAll('"', '""')}"`;
}

/**
 * Formats the optional exported-files manifest CSV (`File Name`, `SKU`, `Width`,
 * `Height`, `Pixel Size`, and `Alt Text` last when asked) with RFC 4180 quoting and spreadsheet formula protection.
 */
export function serializeBatchExportListCsv(
  rows: readonly BatchExportListRow[],
  options: { readonly altText?: boolean } = {},
): string {
  const altText = options.altText === true;
  const header = ['File Name', 'SKU', 'Width', 'Height', 'Pixel Size', ...(altText ? ['Alt Text'] : [])]
    .map(quoteCsvCell).join(',');
  const body = rows.map((row) =>
    [
      row.fileName,
      row.sku,
      row.width.toString(),
      row.height.toString(),
      [row.width, row.height].join('x'),
      ...(altText ? [row.altText ?? ''] : []),
    ]
      .map(quoteCsvCell)
      .join(','),
  );
  return [header, ...body].join('\r\n') + '\r\n';
}
