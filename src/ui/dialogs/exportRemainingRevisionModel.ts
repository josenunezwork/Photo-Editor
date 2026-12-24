import { isRecord } from '@/lib/guards';
import { MAX_EXPORT_QUEUE_ITEMS } from '@/lib/export/exportSizePresets';
import { freezeExportFileDescriptor, type ExportFileDescriptor } from './exportFormatSetModel';
import type { ExportRunRecord } from './exportWorkspaceModel';

export interface ExportRemainingRevision {
  readonly index: number;
  readonly previous: ExportFileDescriptor;
  readonly next: ExportFileDescriptor;
}

export interface ExportRemainingRevisionPlan {
  readonly run: ExportRunRecord;
  readonly fingerprint: string;
  readonly quality: number;
  readonly maxBytes: number | undefined;
  readonly blockedByUncertainty: boolean;
  readonly remainingCount: number;
  readonly changes: readonly ExportRemainingRevision[];
}

function withoutRevisionSettings(value: Record<string, unknown>): Record<string, unknown> {
  const fixed = { ...value };
  delete fixed.quality;
  delete fixed.maxBytes;
  return fixed;
}

/** Only the top-level and per-file quality/limit fields may differ in the captured full plan. */
function correspondenceFingerprint(fingerprint: string): string | null {
  try {
    const value: unknown = JSON.parse(fingerprint);
    if (!isRecord(value) || !Array.isArray(value.targets)
      || value.targets.length > MAX_EXPORT_QUEUE_ITEMS * 3 || !value.targets.every(isRecord)) return null;
    return JSON.stringify({ ...withoutRevisionSettings(value), targets: value.targets.map(withoutRevisionSettings) });
  } catch {
    return null;
  }
}

function sameFilePlan(previous: ExportFileDescriptor, next: ExportFileDescriptor): boolean {
  return previous.fileName === next.fileName && previous.format === next.format
    && previous.bitDepth === next.bitDepth && previous.scale === next.scale
    && previous.width === next.width && previous.height === next.height
    && previous.suffix === next.suffix && previous.background === next.background
    && JSON.stringify(previous.metadata) === JSON.stringify(next.metadata);
}

/** Historical requested/omitted descriptors stay authoritative across repeated revisions. */
export function planExportRemainingRevision(
  run: ExportRunRecord | null, fingerprint: string, selected: readonly ExportFileDescriptor[],
  quality: number, maxBytes: number | undefined,
): ExportRemainingRevisionPlan | null {
  if (!run || run.outcome === 'running' || run.fingerprint === fingerprint
    || run.targets.length !== selected.length || run.files.length !== selected.length
    || selected.length === 0 || selected.length > MAX_EXPORT_QUEUE_ITEMS
    || !Number.isFinite(quality) || quality < 0 || quality > 1
    || maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 1)) return null;
  const previousCorrespondence = correspondenceFingerprint(run.fingerprint);
  if (previousCorrespondence === null || previousCorrespondence !== correspondenceFingerprint(fingerprint)) return null;
  const changes: ExportRemainingRevision[] = [];
  let blockedByUncertainty = false;
  let remainingCount = 0;
  for (const [index, next] of selected.entries()) {
    const previous = run.targets[index]!;
    const file = run.files[index]!;
    if (!sameFilePlan(previous, next) || file.fileName !== previous.fileName) return null;
    if (file.status === 'download-requested' || file.decision === 'omit') continue;
    remainingCount += 1;
    if (file.hadUnconfirmedRequest || file.status === 'request-unconfirmed') {
      blockedByUncertainty = true;
      continue;
    }
    if (previous.quality !== next.quality || previous.maxBytes !== next.maxBytes) {
      changes.push({ index, previous, next: freezeExportFileDescriptor(next) });
    }
  }
  return { run, fingerprint, quality, maxBytes, blockedByUncertainty, remainingCount, changes };
}
