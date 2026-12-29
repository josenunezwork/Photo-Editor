import type { ComponentType } from 'react';
import { isRecord } from '@/lib/guards';
import { listIn, storedValue, storeText, unreadableRowTexts } from '@/lib/platform/storedList';
import { normalizeExportMetadata, type ExportMetadata } from './metadata';
import type { ExportFormat } from './exportFormats';
import type { ExportMetadataPolicy } from './exportFlowSettings';
import { photoProject } from './photoProject';
import type { ExportBackground } from './summary';
import { clampExportScale, normalizeImageDpi } from './resolution';

export type QuickExportSize =
  | { kind: 'full' }
  | { kind: 'long-edge' | 'square'; pixels: number }
  | { kind: 'scale'; value: number };
/** What a photo printer is given: enough for a print held in the hand. */
export const PRINT_PPI = 300;
/** Centimeters in an inch. */
export const CM = 2.54;
/** Short side first, in the paper's own unit, of which `perInch` make an inch. 10 × 15 cm and 13 × 18 cm differ slightly from 4 × 6 in and 5 × 7 in. */
export const EXPORT_PAPERS = {
  'photo-10-15': { name: '10 × 15 cm', sides: [10, 15], perInch: CM },
  'photo-13-18': { name: '13 × 18 cm', sides: [13, 18], perInch: CM },
  a5: { name: 'A5', sides: [14.8, 21], perInch: CM },
  a4: { name: 'A4', sides: [21, 29.7], perInch: CM },
  a3: { name: 'A3', sides: [29.7, 42], perInch: CM },
  letter: { name: 'Letter', sides: [8.5, 11], perInch: 1 },
  'photo-4-6': { name: '4 × 6 in', sides: [4, 6], perInch: 1 },
  'photo-5-7': { name: '5 × 7 in', sides: [5, 7], perInch: 1 },
  'photo-8-10': { name: '8 × 10 in', sides: [8, 10], perInch: 1 },
} as const;
export type ExportPaper = keyof typeof EXPORT_PAPERS;
/**
 * Territories that use US Letter paper (CLDR US-Letter set plus US territories and neighbouring Letter markets).
 * Read only from `navigator.language` on this device — never asks a server.
 */
const LETTER_REGIONS = new Set([
  'US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE',
  'BZ', 'BO', 'CR', 'DO', 'GT', 'HN', 'NI', 'PA', 'PR', 'SV',
  'AS', 'GU', 'MP', 'UM', 'VI',
]);
const ALL_EXPORT_PAPERS = Object.keys(EXPORT_PAPERS) as readonly ExportPaper[];
const LETTER_FIRST_PAPERS: readonly ExportPaper[] = [
  ...ALL_EXPORT_PAPERS.filter((paper) => EXPORT_PAPERS[paper].perInch === 1),
  ...ALL_EXPORT_PAPERS.filter((paper) => EXPORT_PAPERS[paper].perInch === CM),
];

/** True when the browser language names a Letter-paper region (US, Canada, Mexico, Philippines, Chile, Colombia, Venezuela and smaller ones). */
export function usesLetterPaper(
  language: string | undefined = typeof navigator !== 'undefined' ? navigator.language : undefined,
): boolean {
  if (!language) return false;
  const normalized = language.trim().replace(/_/g, '-');
  if (!normalized) return false;
  try {
    const region = new Intl.Locale(normalized).region?.toUpperCase();
    if (region) return LETTER_REGIONS.has(region);
  } catch {
    const match = /-([A-Za-z]{2})(?:$|[-])/u.exec(normalized);
    if (match?.[1]) return LETTER_REGIONS.has(match[1].toUpperCase());
  }
  return false;
}

/** First-time default paper for this region: Letter in Letter regions, A4 everywhere else. */
export function defaultExportPaper(language?: string): ExportPaper {
  return usesLetterPaper(language) ? 'letter' : 'a4';
}

/** Paper ids ordered for the region: Letter and inch sizes first in Letter regions, metric sizes first elsewhere. */
export function orderedExportPapers(language?: string): readonly ExportPaper[] {
  return usesLetterPaper(language) ? LETTER_FIRST_PAPERS : ALL_EXPORT_PAPERS;
}

/** The size on paper written into a file: a fixed resolution, or the one that fills `paper`. */
export interface ExportPrint { ppi: number; paper?: ExportPaper }

/** The resolution at which a picture just fits the paper, whichever way round. */
export function paperPpi(width: number, height: number, paper: ExportPaper): number {
  const { perInch, sides: [short, long] } = EXPORT_PAPERS[paper];
  return perInch * Math.max(Math.max(width, height) / long, Math.min(width, height) / short);
}
/** Whether a picture reaches all four edges of the paper, give or take half a millimeter or a rounded pixel. */
export function fillsPaper(width: number, height: number, paper: ExportPaper): boolean {
  const { sides: [short, long] } = EXPORT_PAPERS[paper];
  const across = Math.min(width, height);
  return Math.abs(Math.max(width, height) * short / (across * long) - 1) <= Math.max(1 / 250, 1 / across);
}
/** A photo with more pixels than the paper can show is made smaller; one with fewer keeps them. */
export const paperScale = (width: number, height: number, paper: ExportPaper): number => Math.min(1, PRINT_PPI / paperPpi(width, height, paper));
export const printedPpi = (print: { ppi?: number; paper?: ExportPaper }, width: number, height: number): number | undefined =>
  print.ppi === undefined ? undefined : print.paper ? Math.max(1, Math.round(paperPpi(width, height, print.paper))) : print.ppi;

/** One file of an export that wrote several. */
export interface QuickExportFile {
  background: ExportBackground;
  format: ExportFormat;
  quality: number;
  scopedScale?: number;
  size: QuickExportSize;
  suffix: string;
}
export interface QuickExportPreset extends Partial<ExportPrint> {
  id: string;
  name: string;
  format: ExportFormat;
  quality: number;
  background: ExportBackground;
  metadataPolicy: ExportMetadataPolicy;
  size: QuickExportSize;
  scope?: 'document' | 'selection' | 'active-layer';
  scopedScale?: number;
  bitDepth?: 8 | 16;
  fileName?: string;
  sourceName?: string;
  maxBytes?: number;
  /** The quality before `maxBytes` lowered it for that one photo; `quality` is the lowered one. */
  wantedQuality?: number;
  /** Last used only: every file, the first included, when there were several. Records from before have none. */
  files?: readonly QuickExportFile[];
  /** Last used only: it went out together with the other open sizes of the picture, and Quick Export sends them all again. */
  withSizes?: true;
}
export const QUICK_EXPORT_PRESETS: readonly QuickExportPreset[] = [
  { id: 'web', name: 'Web (JPEG, 2048 px long edge, quality 82)', format: 'jpeg', quality: .82, background: 'white', metadataPolicy: 'strip-location', size: { kind: 'long-edge', pixels: 2048 } },
  { id: 'shop', name: 'Shop square (2000×2000, white fill)', format: 'jpeg', quality: .92, background: 'white', metadataPolicy: 'strip-location', size: { kind: 'square', pixels: 2000 } },
  { id: 'jpeg', name: 'Full size JPEG', format: 'jpeg', quality: .92, background: 'white', metadataPolicy: 'strip-location', size: { kind: 'full' } },
  { id: 'print', name: 'Print (JPEG, full size, 300 ppi, quality 95)', format: 'jpeg', quality: .95, background: 'white', metadataPolicy: 'strip-location', size: { kind: 'full' }, ppi: PRINT_PPI },
  { id: 'png', name: 'PNG with transparency', format: 'png', quality: 1, background: 'transparent', metadataPolicy: 'strip-location', size: { kind: 'full' } },
  { id: 'webp', name: 'WebP', format: 'webp', quality: .82, background: 'transparent', metadataPolicy: 'strip-location', size: { kind: 'full' } },
];
/** As many as one export can write. */
const MAX_FILES = 8;
const PRESETS_KEY = 'gimpshop:export-quick-presets:v1';
const LAST_KEY = 'gimpshop:export-last-used:v1';
/** Last used of the see-through photos and of the others, for the Export window (`lastExportFiles.ts`). */
const LAST_OF_KIND_KEYS = { seeThrough: 'gimpshop:export-last-used-see-through:v1', ordinary: 'gimpshop:export-last-used-ordinary:v1' };
/** The same three for a project's photos: a photo never goes out as one of another project did. `projectLeftovers.ts` deletes them with it. */
const PROJECT_LAST_KEY_PREFIX = 'gimpshop.projectPhotoExport.v1:';
const PROJECT_LAST_OF_KIND_PREFIXES = { seeThrough: 'gimpshop.projectPhotoExportSeeThrough.v1:', ordinary: 'gimpshop.projectPhotoExportOrdinary.v1:' };
const projectOf = (documentId: string | null | undefined): string | undefined => documentId ? photoProject.of(documentId) : undefined;
function lastKeyFor(documentId: string | null | undefined): string {
  const projectId = projectOf(documentId);
  return projectId ? PROJECT_LAST_KEY_PREFIX + projectId : LAST_KEY;
}
function kindKeyFor(seeThrough: boolean, documentId: string | null | undefined): string {
  const projectId = projectOf(documentId), kind = seeThrough ? 'seeThrough' : 'ordinary';
  return projectId ? PROJECT_LAST_OF_KIND_PREFIXES[kind] + projectId : LAST_OF_KIND_KEYS[kind];
}

interface ExportMetadataOwner {
  readonly documentId: string;
  readonly replacementEpoch: number;
}

interface AuthoredExportMetadata extends ExportMetadataOwner {
  readonly values: ExportMetadata;
}

// Last used can repeat authorship within the open document. A filename in storage cannot establish that ownership.
let lastAuthoredMetadata: AuthoredExportMetadata | undefined;
/** How each photo went out since the app was opened: a square exported in between must not send the print poster out as a square. */
const lastOfPhoto = new Map<string, { readonly preset: QuickExportPreset; readonly authored: AuthoredExportMetadata | undefined }>();
/** What the linked sizes of a picture add to Export. The part that knows them loads with them and puts it here. */
export interface SizeExports {
  /** How each went out last, which holds after its file was closed. */
  readonly read: (documentId: string) => unknown;
  readonly write: (documentId: string, preset: QuickExportPreset) => void;
  /** Sends them all again. False when no other one is open. */
  readonly sendAll: () => Promise<boolean>;
  /** Stands beside Export (`ExportAllSizes.tsx`). */
  readonly Button: ComponentType<never>;
}
export const ofSizes: { exports: SizeExports | null } = { exports: null };

function isStoredScale(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 8;
}

function parseQuickExportSize(value: unknown): QuickExportSize | null {
  if (!isRecord(value)) return null;
  if (value.kind === 'full') return { kind: 'full' };
  if (value.kind === 'scale') return isStoredScale(value.value) ? { kind: 'scale', value: value.value } : null;
  if ((value.kind !== 'long-edge' && value.kind !== 'square') || typeof value.pixels !== 'number'
    || !Number.isSafeInteger(value.pixels) || value.pixels < 1 || value.pixels > 32768) return null;
  return { kind: value.kind, pixels: value.pixels };
}

function hasStoredOutput(value: Record<string, unknown>): boolean {
  return ['jpeg', 'png', 'webp', 'avif', 'tiff', 'bmp', 'pdf'].includes(String(value.format))
    && typeof value.quality === 'number' && Number.isFinite(value.quality) && value.quality >= .01 && value.quality <= 1
    && ['white', 'black', 'transparent'].includes(String(value.background))
    && (value.scopedScale === undefined || isStoredScale(value.scopedScale));
}

/** All or none: part of a set would be repeated as if it were the whole. */
function parseFiles(value: unknown): QuickExportFile[] | undefined {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_FILES) return undefined;
  const files: QuickExportFile[] = [];
  for (const file of value as unknown[]) {
    if (!isRecord(file) || !hasStoredOutput(file) || typeof file.suffix !== 'string' || file.suffix.length > 160) return undefined;
    const size = parseQuickExportSize(file.size);
    if (!size) return undefined;
    files.push({ format: file.format as ExportFormat, quality: file.quality as number, background: file.background as ExportBackground,
      size, suffix: file.suffix, ...(file.scopedScale !== undefined ? { scopedScale: file.scopedScale as number } : {}) });
  }
  return files;
}

function parsePreset(value: unknown): QuickExportPreset | null {
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id || value.id.length > 80
    || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 160
    || !hasStoredOutput(value)
    || !['keep', 'strip-location', 'strip-all'].includes(String(value.metadataPolicy))) return null;
  const size = parseQuickExportSize(value.size);
  if (!size) return null;
  if (value.scope !== undefined && !['document', 'selection', 'active-layer'].includes(String(value.scope))) return null;
  if (value.bitDepth !== undefined && value.bitDepth !== 8 && value.bitDepth !== 16) return null;
  if (value.fileName !== undefined && (typeof value.fileName !== 'string' || value.fileName.length > 512)) return null;
  if (value.sourceName !== undefined && (typeof value.sourceName !== 'string' || value.sourceName.length > 512)) return null;
  if (value.maxBytes !== undefined && (typeof value.maxBytes !== 'number' || !Number.isSafeInteger(value.maxBytes) || value.maxBytes < 1)) return null;
  const files = parseFiles(value.files);
  const { wantedQuality } = value, quality = value.quality as number;
  const ppi = normalizeImageDpi(value.ppi);
  const paper = typeof value.paper === 'string' && Object.hasOwn(EXPORT_PAPERS, value.paper) ? value.paper as ExportPaper : undefined;
  return { ...(files ? { files } : {}), ...(ppi !== null ? { ppi, ...(paper ? { paper } : {}) } : {}),
    ...(typeof wantedQuality === 'number' && wantedQuality > quality && wantedQuality <= 1 ? { wantedQuality } : {}), ...(value.fileName ? { fileName: value.fileName as string } : {}),
    ...(value.sourceName ? { sourceName: value.sourceName as string } : {}),
    ...(value.maxBytes !== undefined ? { maxBytes: value.maxBytes as number } : {}),
    ...(value.withSizes === true ? { withSizes: true as const } : {}),
    ...(value.scope ? { scope: value.scope as QuickExportPreset['scope'] } : {}),
    ...(value.scopedScale !== undefined ? { scopedScale: value.scopedScale as number } : {}),
    ...(value.bitDepth ? { bitDepth: value.bitDepth as 8 | 16 } : {}), id: value.id, name: value.name, format: value.format as ExportFormat, quality,
    background: value.background as ExportBackground, metadataPolicy: value.metadataPolicy as ExportMetadataPolicy, size };
}
function read(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; }
}
function write(key: string, value: unknown): boolean {
  return storeText(key, JSON.stringify(value));
}

function parseQuickPreset(value: unknown): QuickExportPreset | null {
  const preset = parsePreset(value);
  if (preset?.background === 'transparent' && (preset.format === 'jpeg' || preset.format === 'bmp')) {
    preset.background = 'white';
  }
  return preset;
}

/** The presets a person changed. The older format holds all four; only the ids below are read. */
const changedPresets = storedValue<readonly QuickExportPreset[]>({
  key: PRESETS_KEY, empty: [], strict: true,
  parse: raw => listIn(raw).map(parseQuickPreset).filter(value => value !== null),
  // Written anew: words about the photo that an older version kept in a preset are not stored again.
  text: (presets, raw) => `[${[...presets.map(value => JSON.stringify(value)), ...unreadableRowTexts(raw, value => parseQuickPreset(value) !== null)].join(',')}]`,
});
export function loadQuickExportPresets(): QuickExportPreset[] {
  const overrides = changedPresets.read();
  return QUICK_EXPORT_PRESETS.map(preset => overrides.find(value => value.id === preset.id) ?? { ...preset, size: { ...preset.size } });
}
export function saveQuickExportPreset(preset: QuickExportPreset): boolean {
  const parsed = parseQuickPreset(preset);
  if (!parsed || !QUICK_EXPORT_PRESETS.some(value => value.id === parsed.id)) return false;
  return changedPresets.change(() => loadQuickExportPresets().map(value => value.id === parsed.id ? parsed : value)).stored;
}

let requestedPreset: { documentId: string; preset: string | QuickExportPreset } | null = null;
/**
 * Export opens on this next time instead of on Last used: `requestExportPreset(document.id, 'shop')`, or settings that
 * are no preset, then open Export.
 */
export function requestExportPreset(documentId: string, preset: string | QuickExportPreset): void { requestedPreset = { documentId, preset }; }
export function requestedExportPreset(documentId: string): string | QuickExportPreset | null {
  return requestedPreset?.documentId === documentId ? requestedPreset.preset : null;
}
export function clearRequestedExportPreset(): void { requestedPreset = null; }

/** How this photo itself went out last. */
export const lastExportOf = (documentId: string): QuickExportPreset | null => parsePreset(lastOfPhoto.get(documentId)?.preset ?? ofSizes.exports?.read(documentId));
/** How the last see-through or ordinary photo of its project went out (or the last one outside projects). */
export const lastExportOfKind = (seeThrough: boolean, documentId: string | null | undefined): QuickExportPreset | null =>
  parsePreset(read(kindKeyFor(seeThrough, documentId)));
/** How this photo went out last, else how the last photo of its project did (or the last one outside projects), by itself. */
export function loadLastExportPreset(documentId?: string | null): QuickExportPreset | null {
  const last = parsePreset(read(lastKeyFor(documentId)));
  if (!documentId) return last;
  const own = lastExportOf(documentId);
  if (own || !last) return own;
  const { withSizes: _withSizes, ...alone } = last;
  return alone;
}
export function loadLastExportMetadata(owner: ExportMetadataOwner): ExportMetadata | undefined {
  const authored = lastOfPhoto.get(owner.documentId)?.authored ?? lastAuthoredMetadata;
  if (authored?.documentId === owner.documentId && authored.replacementEpoch === owner.replacementEpoch) {
    return authored.values;
  }
  return undefined;
}
/** Without `documentId` it counts for every photo outside projects. */
export function saveLastExportPreset(
  preset: QuickExportPreset,
  authored?: AuthoredExportMetadata,
  documentId?: string | null,
  options?: { readonly rememberSize?: boolean; readonly seeThrough?: boolean },
): boolean {
  const settings = parsePreset(preset);
  if (!settings) return false;
  let values: ExportMetadata | null;
  try { values = normalizeExportMetadata(authored?.values); }
  catch { return false; }
  if (!write(lastKeyFor(documentId), settings)) return false;
  if (options?.seeThrough !== undefined) write(kindKeyFor(options.seeThrough, documentId), { ...settings, withSizes: undefined });
  lastAuthoredMetadata = authored && values ? { ...authored, values } : undefined;
  if (documentId) {
    lastOfPhoto.set(documentId, { preset: settings, authored: lastAuthoredMetadata });
    if (options?.rememberSize !== false) ofSizes.exports?.write(documentId, settings);
  } else lastOfPhoto.clear();
  return true;
}
export function quickExportScale(preset: QuickExportPreset, width: number, height: number): number {
  const { size } = preset;
  if (size.kind === 'full') return preset.paper ? paperScale(width, height, preset.paper) : 1;
  if (size.kind === 'scale') return size.value;
  const scale = size.pixels / Math.max(width, height);
  return size.kind === 'long-edge' ? Math.min(1, scale) : scale;
}

/** The resolution for one file of a remembered print; undefined for any other export. */
export function quickExportPpi(preset: QuickExportPreset, width: number, height: number, scale: number): number | undefined {
  const square = preset.size.kind === 'square' ? preset.size.pixels : undefined;
  return printedPpi(preset, square ?? width * scale, square ?? height * scale);
}

export function quickExportSizeForTarget({ scale, squareSize, repeatLongEdge }: {
  scale: number;
  squareSize?: number;
  repeatLongEdge?: number;
}): QuickExportSize {
  if (squareSize !== undefined) return { kind: 'square', pixels: squareSize };
  if (repeatLongEdge !== undefined) return { kind: 'long-edge', pixels: repeatLongEdge };
  return scale === 1 ? { kind: 'full' } : { kind: 'scale', value: scale };
}

export function quickExportSizeMatches(size: QuickExportSize, output: {
  scale: number;
  squareSize?: number;
  repeatLongEdge?: number;
}): boolean {
  if (size.kind === 'square') return output.squareSize === size.pixels;
  if (output.squareSize !== undefined) return false;
  if (size.kind === 'long-edge') return output.repeatLongEdge === size.pixels;
  if (output.repeatLongEdge !== undefined) return false;
  return output.scale === (size.kind === 'scale' ? clampExportScale(size.value) : 1);
}
