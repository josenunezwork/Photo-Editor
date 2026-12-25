import type { ScopedExportPreset, StoredExportPreset } from '@/lib/export/exportPresetInventory';
import type { ExportScope } from '@/ui/canvas/CanvasActionsContext';
import type { ExportFormat } from '@/lib/export/exportFormats';
import type { ExportMetadata } from '@/lib/export/metadata';
import type { ExportBackground } from '@/lib/export/summary';
import type { ExportSourceExpectation, ExportSourceSummary } from '@/lib/export/exportSource';
import type { ExportDeliveryOutcome } from '@/lib/export/exportDeliveryOutcome';
import {
  clampExportScale, exportTargetDimensions, exportTargetFileName, exportTargetValidationError,
  MAX_EXPORT_QUEUE_ITEMS, suggestedExportSuffix, withExportSizeScale,
  type ExportSizeTarget,
} from '@/lib/export/exportSizePresets';
import type { ExportSizeLimits } from '@/lib/export/exportSizeLimits';
import type { ExportFileDescriptor } from './exportFormatSetModel';
import type { ExportRemainingRevisionPlan } from './exportRemainingRevisionModel';
import { EXPORT_WORKSPACE_COPY } from './exportWorkspaceCopy';

export type ScopedExportWorkspacePreset = ScopedExportPreset;
export interface ExportPresetChoice extends StoredExportPreset {
  id: string;
  origin: 'stored' | 'session';
}
export interface ExportQueueItem extends ExportSizeTarget { id: number; included: boolean; repeatLongEdge?: number }
export interface ExportQueueDraft { activeId: number; items: ExportQueueItem[]; nextId: number }
export interface ExportQueueRow extends ExportQueueItem {
  error: string | null;
  fileName: string;
  height: number | null;
  width: number | null;
}
export interface ExportPresetReplacement {
  candidate: ScopedExportWorkspacePreset;
  fingerprint: string;
  stored: StoredExportPreset | null | undefined;
  session: ScopedExportWorkspacePreset | null;
}
export interface ExportRunRecord {
  background: ExportBackground;
  bitDepth: 8 | 16;
  completed: number;
  documentId: string | null;
  documentRevision: number | null;
  fingerprint: string;
  format: ExportFormat;
  maxBytes?: number;
  metadata: ExportMetadata | undefined;
  outcome: 'running' | 'stopped' | 'failed' | 'source-changed' | 'finished';
  files: ExportRunFile[];
  activeIndex: number | null;
  announcement: string;
  quality: number;
  scope: ExportScope;
  targets: ExportFileDescriptor[];
  total: number;
  queuedCount: number;
  source: Readonly<ExportSourceSummary>;
  sourceGeneration: number;
}

export interface ExportRunFile extends ExportDeliveryOutcome {
  decision: 'retry' | 'omit' | null;
  /** Retain earlier uncertain requests even when a later attempt fails before handoff. */
  hadUnconfirmedRequest: boolean;
}

export function exportRemainingIndices(run: ExportRunRecord): number[] {
  return run.files.flatMap((file, index) => file.status !== 'download-requested' && file.decision !== 'omit' ? [index] : []);
}

export function exportNeedsDecision(run: ExportRunRecord): boolean {
  return run.files.some((file) => file.hadUnconfirmedRequest && file.status !== 'download-requested' && file.decision === null);
}

/** A revision clears obsolete pre-handoff failures only for files receiving new settings. */
export function reviseExportRemaining(run: ExportRunRecord, plan: ExportRemainingRevisionPlan): ExportRunRecord | null {
  if (plan.run !== run || plan.blockedByUncertainty || plan.remainingCount === 0 || run.outcome === 'running') return null;
  const targets = run.targets.slice();
  const files = run.files.slice();
  for (const change of plan.changes) {
    const file = files[change.index];
    if (!file || file.status !== 'not-requested' || file.hadUnconfirmedRequest || file.decision === 'omit'
      || targets[change.index] !== change.previous) return null;
    targets[change.index] = change.next;
    files[change.index] = { status: 'not-requested', fileName: change.next.fileName, decision: null, hadUnconfirmedRequest: false };
  }
  const revised = { ...run, fingerprint: plan.fingerprint, quality: plan.quality, targets, files };
  if (plan.maxBytes === undefined) delete revised.maxBytes;
  else revised.maxBytes = plan.maxBytes;
  return revised;
}

/** Replace one compact receipt without losing another file's request or omission. */
export function recordExportDelivery(run: ExportRunRecord, index: number, delivery: ExportDeliveryOutcome): ExportRunRecord {
  const files = run.files.map((file, fileIndex) => fileIndex === index ? {
    ...delivery,
    decision: delivery.status === 'not-requested' ? file.decision : null,
    hadUnconfirmedRequest: file.hadUnconfirmedRequest || delivery.status === 'request-unconfirmed',
  } : file);
  return { ...run, files, completed: files.filter((file) => file.status === 'download-requested').length };
}

export interface ExportSubmission {
  readonly background: ExportBackground;
  readonly bitDepth: 8 | 16;
  readonly format: ExportFormat;
  readonly maxBytes?: number;
  readonly metadata: ExportMetadata | undefined;
  readonly quality: number;
  readonly scope: ExportScope;
  readonly sourceExpectation: ExportSourceExpectation;
  readonly targets: readonly ExportFileDescriptor[];
}

/** IDs belong to the draft; preset application supplies inclusion already validated with its complete delivery record. */
export function seedExportQueue(sizes: readonly Omit<ExportQueueItem, 'id' | 'included'>[] = [{ scale: 1, suffix: '' }], nextId = 1, included?: readonly boolean[]): ExportQueueDraft {
  const items = sizes.map(({ scale, suffix, repeatLongEdge }, index) => ({ scale, suffix, repeatLongEdge, id: nextId + index, included: included?.[index] ?? true }));
  return { activeId: items[0]?.id ?? nextId, items, nextId: nextId + items.length };
}

/** `-1200px`: a name that says the long side, and follows it when the size changes. */
const PIXEL_SUFFIX = /^-\d+px$/u;
export const pixelSuffix = (suffix: string, pixels: number): string => PIXEL_SUFFIX.test(suffix) ? `-${pixels.toString()}px` : suffix;
/** Of the file: a photo smaller than the size asked for stays at its own; a square always has the side it was given. */
const itemPixels = (item: ExportQueueItem, longEdge: number, square: boolean): number =>
  square && item.repeatLongEdge ? item.repeatLongEdge : Math.max(1, Math.round(longEdge * item.scale));
/** The queue with the names its files get. */
export const namedExportSizes = (items: readonly ExportQueueItem[], longEdge: number, square: boolean): ExportQueueItem[] =>
  items.map((item) => ({ ...item, suffix: longEdge > 0 ? pixelSuffix(item.suffix, itemPixels(item, longEdge, square)) : item.suffix }));

/** One more size, smaller than the others and named by its pixels; the ones without a name of their own get theirs that way too. */
export function addSmallerExportSize(draft: ExportQueueDraft, longEdge: number, square: boolean): ExportQueueDraft {
  if (draft.items.length >= MAX_EXPORT_QUEUE_ITEMS || !(longEdge > 0)) return draft;
  const items = draft.items.map((item) => {
    const pixels = itemPixels(item, longEdge, square);
    const unnamed = !item.suffix.trim() || item.suffix === suggestedExportSuffix(item.scale);
    return { ...item, repeatLongEdge: item.repeatLongEdge ?? (item.scale === 1 ? undefined : pixels), suffix: unnamed ? `-${pixels.toString()}px` : item.suffix };
  });
  const smallest = Math.min(...items.map((item) => itemPixels(item, longEdge, square)));
  const pixels = Math.max(1, smallest > 1800 ? 1200 : Math.round(smallest / 2));
  const scale = clampExportScale(pixels / longEdge);
  if (items.some((item) => Math.abs(item.scale - scale) < 0.0001)) return draft;
  return { activeId: draft.nextId, nextId: draft.nextId + 1,
    items: [...items, { id: draft.nextId, scale, suffix: `-${pixels.toString()}px`, repeatLongEdge: pixels, included: true }] };
}

export type ExportQueueAction =
  | { type: 'select'; id: number }
  | { type: 'include'; id: number; included: boolean }
  | { type: 'include-all' }
  | { type: 'scale'; scale: number; repeatLongEdge?: number }
  | { type: 'suffix'; id: number; suffix: string }
  | { type: 'add'; scale: number }
  | { type: 'remove'; id: number };

export function editExportQueue(draft: ExportQueueDraft, action: ExportQueueAction): ExportQueueDraft {
  if (action.type === 'include-all') {
    return draft.items.every((item) => item.included) ? draft
      : { ...draft, items: draft.items.map((item) => item.included ? item : { ...item, included: true }) };
  }
  if (action.type === 'add') {
    const scale = clampExportScale(action.scale);
    const existing = draft.items.find((item) => Math.abs(item.scale - scale) < 0.0001);
    if (existing) return { ...draft, activeId: existing.id };
    if (draft.items.length >= MAX_EXPORT_QUEUE_ITEMS) return draft;
    return {
      activeId: draft.nextId,
      nextId: draft.nextId + 1,
      items: [...draft.items.map((item) => item.suffix.trim() ? item : { ...item, suffix: suggestedExportSuffix(item.scale) }),
        { id: draft.nextId, scale, suffix: suggestedExportSuffix(scale), included: true }],
    };
  }
  if (action.type === 'scale') {
    return { ...draft, items: draft.items.map((item) => item.id === draft.activeId
      ? { ...item, ...withExportSizeScale(item, action.scale, draft.items.length > 1), repeatLongEdge: action.repeatLongEdge } : item) };
  }
  const index = draft.items.findIndex((item) => item.id === action.id);
  if (index < 0) return draft;
  if (action.type === 'select') return { ...draft, activeId: action.id };
  if (action.type === 'include') return draft.items[index]!.included === action.included ? draft
    : { ...draft, items: draft.items.map((item) => item.id === action.id ? { ...item, included: action.included } : item) };
  if (action.type === 'suffix') return { ...draft, activeId: action.id, items: draft.items.map((item) =>
    item.id === action.id ? { ...item, suffix: action.suffix.slice(0, 32) } : item) };
  if (draft.items.length <= 1) return draft;
  const remaining = draft.items.filter((item) => item.id !== action.id);
  const items = remaining.length === 1 ? [{ ...remaining[0]!, suffix: '' }] : remaining;
  return { ...draft, items, activeId: draft.activeId === action.id ? items[Math.min(index, items.length - 1)]!.id : draft.activeId };
}

/**
 * The same draft when every size can be saved. Otherwise the sizes past the limit move to it, sizes that then match
 * become one, and a moved size forgets the long edge it was typed as, so the size that cannot be saved is not kept.
 */
export function fitExportQueue(draft: ExportQueueDraft, { minScale, maxScale }: ExportSizeLimits): ExportQueueDraft {
  if (draft.items.every(({ scale }) => scale >= minScale && scale <= maxScale)) return draft;
  const items: ExportQueueItem[] = [];
  let activeId = draft.activeId;
  for (const item of draft.items) {
    const scale = Math.min(maxScale, Math.max(minScale, item.scale));
    const fitted = scale === item.scale ? item
      : { ...item, ...withExportSizeScale(item, scale, draft.items.length > 1), repeatLongEdge: undefined };
    const at = items.findIndex((other) => Math.abs(other.scale - scale) < 0.0001);
    if (at < 0) { items.push(fitted); continue; }
    items[at] = { ...items[at]!, included: items[at]!.included || item.included };
    if (activeId === item.id) activeId = items[at]!.id;
  }
  if (draft.items.length > 1 && items.length === 1) {
    items[0] = { ...items[0]!, suffix: '' };
  }
  return { ...draft, activeId, items };
}

export function projectExportQueue(
  items: readonly (ExportSizeTarget & { id: number; included?: boolean })[], fileName: string, format: ExportFormat,
  width: number | null, height: number | null,
): ExportQueueRow[] {
  const names = items.map((item) => exportTargetFileName(fileName, format, item, items.length));
  return items.map((item, index) => ({
    ...item,
    included: item.included ?? true,
    ...exportTargetDimensions(width, height, item.scale),
    fileName: names[index]!,
    error: items.some((other) => other.id !== item.id && Math.abs(other.scale - item.scale) < 0.0001)
      ? EXPORT_WORKSPACE_COPY.duplicateScale
      : names.some((name, nameIndex) => nameIndex !== index && name.toLocaleLowerCase() === names[index]!.toLocaleLowerCase())
        ? EXPORT_WORKSPACE_COPY.duplicateName
        : exportTargetValidationError(width, height, item.scale),
  }));
}
