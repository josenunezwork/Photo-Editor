import { exportScaleForSide } from '@/lib/export/exportSizeLimits';
import { exportFileNamePreview } from '@/lib/export/summary';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';
import {
  exportTargetDimensions, MAX_EXPORT_QUEUE_ITEMS, MIN_EXPORT_SCALE, MAX_EXPORT_SCALE, type ExportSizeTarget,
} from '@/lib/export/exportSizePresets';
import { sameExportWidthSetContext, type ExportWidthSetContext } from '@/ui/dialogs/ExportWidthSetOwner';
import { projectExportQueue, type ExportQueueRow } from '@/ui/dialogs/exportWorkspaceModel';
import {
  EXPORT_WIDTH_SET_COPY as COPY, exportWidthSetBadEntry, exportWidthSetTooMany, exportWidthSetUnattainable, exportWidthSetUpscale,
} from './exportWidthSetCopy';

export const EXPORT_WIDTH_SET_TEXT_LIMIT = 256;
export const EXPORT_WIDTH_SET_FILENAME_LIMIT = 320;

export interface ExportWidthSetRow extends ExportQueueRow { requestedWidth: number; note: string | null }
export interface ExportWidthSetPlan {
  readonly context: ExportWidthSetContext;
  readonly text: string;
  readonly before: readonly ExportQueueRow[];
  readonly rows: readonly ExportWidthSetRow[];
  readonly error: string | null;
}

/** Native projection preserves input order and refuses rounding or collisions before queue seeding. */
export function reviewExportWidthSet(text: string, context: ExportWidthSetContext): ExportWidthSetPlan {
  const empty = (error: string): ExportWidthSetPlan => ({ context, text, before: [], rows: [], error });
  if (text.length > EXPORT_WIDTH_SET_TEXT_LIMIT) return empty(COPY.textLimit);
  if (!context.isLive() || context.unavailableReason || !context.width || !context.height) return empty(COPY.stale);
  if (!context.fileName.trim() || sanitizeFileName(context.fileName) !== context.fileName.trim()) return empty(COPY.invalidName);
  if (exportFileNamePreview(context.fileName, context.format).downloadName.length > EXPORT_WIDTH_SET_FILENAME_LIMIT) return empty(COPY.nameLimit);
  const queue = context.queue;
  if (queue.items.length < 1 || queue.items.length > MAX_EXPORT_QUEUE_ITEMS
    || !Number.isSafeInteger(queue.nextId) || queue.nextId < 1
    || queue.nextId > Number.MAX_SAFE_INTEGER - MAX_EXPORT_QUEUE_ITEMS
    || !queue.items.some((item) => item.id === queue.activeId)
    || queue.items.some((item, index) => !Number.isSafeInteger(item.id) || item.id < 1 || item.id >= queue.nextId
      || !Number.isFinite(item.scale) || item.scale < MIN_EXPORT_SCALE || item.scale > MAX_EXPORT_SCALE || item.suffix.length > 32
      || queue.items.some((other, otherIndex) => index !== otherIndex && item.id === other.id))) return empty(COPY.invalidQueue);
  const parts = text.trim().split(/,\s*|\n/).map((part) => part.trim());
  if (!text.trim()) return empty(COPY.parse);
  const bad = parts.find((part) => !/^\d+$/.test(part) || !Number.isSafeInteger(Number(part)) || Number(part) < 1);
  if (bad !== undefined) return empty(exportWidthSetBadEntry(bad));
  if (parts.length < 1 || parts.length > MAX_EXPORT_QUEUE_ITEMS) return empty(exportWidthSetTooMany(parts.length));
  const widths = parts.map(Number);
  const photoWidth = context.width;
  const limits = { minScale: MIN_EXPORT_SCALE, maxScale: context.maxScale };
  const targets = widths.map((requestedWidth, index) => ({
    id: index + 1,
    scale: exportScaleForSide(photoWidth, requestedWidth, limits),
    suffix: '-' + requestedWidth.toString() + 'w',
  }));
  const projected = projectExportQueue(targets, context.fileName, context.format, context.width, context.height);
  const before = projectExportQueue(queue.items, context.fileName, context.format, context.width, context.height);
  if ([...before, ...projected].some((row) => row.fileName.length > EXPORT_WIDTH_SET_FILENAME_LIMIT)) return empty(COPY.nameLimit);
  const rows = projected.map((row, index) => {
    const requestedWidth = widths[index]!;
    const dimensions = exportTargetDimensions(context.width, context.height, row.scale);
    return {
      ...row, requestedWidth,
      note: requestedWidth > photoWidth ? exportWidthSetUpscale(photoWidth, Math.round(requestedWidth / photoWidth * 100)) : null,
      // Past the limit, the size named here is the largest (or smallest) that can be saved.
      error: row.error ?? (dimensions.width !== requestedWidth && dimensions.width !== null && dimensions.height !== null
        ? exportWidthSetUnattainable(dimensions.width, dimensions.height) : null),
    };
  });
  return { context, text, before, rows, error: rows.some((row) => row.error) ? COPY.invalid : null };
}

export function exportWidthSetPlanIsCurrent(
  plan: ExportWidthSetPlan, current: ExportWidthSetContext, targets: readonly ExportSizeTarget[],
): boolean {
  if (plan.error || !current.isLive() || !sameExportWidthSetContext(plan.context, current)) return false;
  const fresh = reviewExportWidthSet(plan.text, current);
  return !fresh.error && fresh.rows.length === plan.rows.length && targets.length === plan.rows.length
    && fresh.rows.every((row, index) => {
      const reviewed = plan.rows[index]!;
      const target = targets[index]!;
      return row.requestedWidth === reviewed.requestedWidth && row.width === reviewed.width && row.height === reviewed.height
        && row.scale === reviewed.scale && row.suffix === reviewed.suffix && row.fileName === reviewed.fileName
        && target.scale === reviewed.scale && target.suffix === reviewed.suffix;
    });
}
