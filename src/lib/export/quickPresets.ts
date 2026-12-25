import { isRecord } from '@/lib/guards';
import { normalizeExportMetadata, type ExportMetadata } from './metadata';
import type { ExportFormat } from './exportFormats';
import type { ExportMetadataPolicy } from './exportFlowSettings';
import type { ExportBackground } from './summary';
import { clampExportScale } from './resolution';

export type QuickExportSize =
  | { kind: 'full' }
  | { kind: 'long-edge' | 'square'; pixels: number }
  | { kind: 'scale'; value: number };
/** One file of an export that wrote several. */
export interface QuickExportFile {
  background: ExportBackground;
  format: ExportFormat;
  quality: number;
  scopedScale?: number;
  size: QuickExportSize;
  suffix: string;
}
export interface QuickExportPreset {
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
}
export const QUICK_EXPORT_PRESETS: readonly QuickExportPreset[] = [
  { id: 'web', name: 'Web (JPEG, 2048 px long edge, quality 82)', format: 'jpeg', quality: .82, background: 'white', metadataPolicy: 'strip-location', size: { kind: 'long-edge', pixels: 2048 } },
  { id: 'shop', name: 'Shop square (2000×2000, white fill)', format: 'jpeg', quality: .92, background: 'white', metadataPolicy: 'strip-location', size: { kind: 'square', pixels: 2000 } },
  { id: 'jpeg', name: 'Full size JPEG', format: 'jpeg', quality: .92, background: 'white', metadataPolicy: 'strip-location', size: { kind: 'full' } },
  { id: 'png', name: 'PNG with transparency', format: 'png', quality: 1, background: 'transparent', metadataPolicy: 'strip-location', size: { kind: 'full' } },
  { id: 'webp', name: 'WebP', format: 'webp', quality: .82, background: 'transparent', metadataPolicy: 'strip-location', size: { kind: 'full' } },
];
/** As many as one export can write. */
const MAX_FILES = 8;
const PRESETS_KEY = 'gimpshop:export-quick-presets:v1';
const LAST_KEY = 'gimpshop:export-last-used:v1';

interface ExportMetadataOwner {
  readonly documentId: string;
  readonly replacementEpoch: number;
}

interface AuthoredExportMetadata extends ExportMetadataOwner {
  readonly values: ExportMetadata;
}

// Last used can repeat authorship within the open document. A filename in storage cannot establish that ownership.
let lastAuthoredMetadata: AuthoredExportMetadata | undefined;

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
  return { ...(files ? { files } : {}),
    ...(typeof wantedQuality === 'number' && wantedQuality > quality && wantedQuality <= 1 ? { wantedQuality } : {}), ...(value.fileName ? { fileName: value.fileName as string } : {}),
    ...(value.sourceName ? { sourceName: value.sourceName as string } : {}),
    ...(value.maxBytes !== undefined ? { maxBytes: value.maxBytes as number } : {}),
    ...(value.scope ? { scope: value.scope as QuickExportPreset['scope'] } : {}),
    ...(value.scopedScale !== undefined ? { scopedScale: value.scopedScale as number } : {}),
    ...(value.bitDepth ? { bitDepth: value.bitDepth as 8 | 16 } : {}), id: value.id, name: value.name, format: value.format as ExportFormat, quality,
    background: value.background as ExportBackground, metadataPolicy: value.metadataPolicy as ExportMetadataPolicy, size };
}
function read(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; }
}
function write(key: string, value: unknown): boolean {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

function parseQuickPreset(value: unknown): QuickExportPreset | null {
  const preset = parsePreset(value);
  if (preset?.background === 'transparent' && (preset.format === 'jpeg' || preset.format === 'bmp')) {
    preset.background = 'white';
  }
  return preset;
}

export function loadQuickExportPresets(): QuickExportPreset[] {
  const stored = read(PRESETS_KEY);
  const overrides = Array.isArray(stored) ? stored.map(parseQuickPreset).filter((value): value is QuickExportPreset => value !== null) : [];
  return QUICK_EXPORT_PRESETS.map(preset => overrides.find(value => value.id === preset.id) ?? { ...preset, size: { ...preset.size } });
}
export function saveQuickExportPreset(preset: QuickExportPreset): boolean {
  const parsed = parseQuickPreset(preset);
  if (!parsed || !QUICK_EXPORT_PRESETS.some(value => value.id === parsed.id)) return false;
  return write(PRESETS_KEY, loadQuickExportPresets().map(value => value.id === parsed.id ? parsed : value));
}

let requestedPreset: { documentId: string; id: string } | null = null;
/** Export opens on this preset next time instead of on Last used: `requestExportPreset(document.id, 'shop')`, then open Export. */
export function requestExportPreset(documentId: string, id: string): void { requestedPreset = { documentId, id }; }
export function requestedExportPreset(documentId: string): string | null {
  return requestedPreset?.documentId === documentId ? requestedPreset.id : null;
}
export function clearRequestedExportPreset(): void { requestedPreset = null; }

export function loadLastExportPreset(): QuickExportPreset | null { return parsePreset(read(LAST_KEY)); }
export function loadLastExportMetadata(owner: ExportMetadataOwner): ExportMetadata | undefined {
  const authored = lastAuthoredMetadata;
  if (authored?.documentId === owner.documentId && authored.replacementEpoch === owner.replacementEpoch) {
    return authored.values;
  }
  return undefined;
}
export function saveLastExportPreset(preset: QuickExportPreset, authored?: AuthoredExportMetadata): boolean {
  const settings = parsePreset(preset);
  if (!settings) return false;
  let values: ExportMetadata | null;
  try { values = normalizeExportMetadata(authored?.values); }
  catch { return false; }
  if (!write(LAST_KEY, settings)) return false;
  lastAuthoredMetadata = authored && values ? { ...authored, values } : undefined;
  return true;
}
export function quickExportScale(preset: QuickExportPreset, width: number, height: number): number {
  const { size } = preset;
  if (size.kind === 'full') return 1;
  if (size.kind === 'scale') return size.value;
  const scale = size.pixels / Math.max(width, height);
  return size.kind === 'long-edge' ? Math.min(1, scale) : scale;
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
