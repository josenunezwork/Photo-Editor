/**
 * Project "Export all photos" batch. Snapshots are encoded as PNG; linked
 * files retain their original bytes and an admitted suffix from File.name.
 * Each document has its own download, without a zip dependency. Each file goes
 * through the shared {@link import('@/lib/export/exportFormats').downloadBlob} helper.
 *
 * Turning titles into safe, de-collided filenames lives in `batchExportNames.ts`
 * (re-exported here). Preserving document order and aggregating per-document
 * failures into one summary are pure and node-unit-tested here. The File
 * resolution (tile-snapshot reconstruction / handle re-read) and the download
 * side effect are injected via {@link ProjectExportDeps}, so the orchestrator is
 * testable with fakes and the Project panel stays UI-only.
 */

import { DownloadNotSavedError } from '@/lib/export/saveToDownloads';
import { planProjectExport, planUniqueExportNames, type BatchExportPlanEntry } from './batchExportNames';
import { photoReplacementEpoch } from './projectPhotoHead';
import type { LibraryDocumentRef } from './types';
import {
  BATCH_EXPORT_FAILURE_COPY,
  BatchExportRefusal,
  batchExportFirstFailureDetail,
  PROJECT_EXPORT_DELIVERY_COPY as DELIVERY_COPY,
} from './batchExportCopy';
import { isWebpRefusal } from '@/lib/export/exportDeliveryCopy';
import { countNoun, countText } from '@/lib/shell/copyFormat';
import { STORAGE_FULL_OPERATION, StorageFullError, storageFullErrorFor } from '@/lib/platform/storageFullCopy';

export {
  batchExportBaseName,
  decollideExportStems,
  planProjectExport,
  planUniqueExportNames,
  reserveExportFileName,
  sanitizeBatchExportStem,
  type BatchExportPlanEntry,
  type NamedExportSubject,
} from './batchExportNames';

const PNG_EXTENSION = '.png';

function linkedFileExportExtension(fileName: string): string {
  const lastDot = fileName.lastIndexOf('.');

  if (lastDot < 0) {
    return '.bin';
  }

  const suffix = fileName.slice(lastDot + 1);

  if (suffix.length === 0 || suffix.length > 16 || /[^A-Za-z0-9]/.test(suffix)) {
    return '.bin';
  }

  return '.' + suffix;
}

/** A single document that could not be exported, with a short reason. */
export interface BatchExportFailure {
  id: string;
  title: string;
  reason: string;
  storageFull?: true;
  /** True when `reason` came from a closed authored export refusal safe to display verbatim. */
  authored?: true;
  /** True when the photo was left alone by the person's own "Skip it" choice, not a failure. */
  skippedExisting?: true;
}

/** Aggregate outcome of a project export run. */
export interface BatchExportSummary {
  total: number;
  succeeded: number;
  failed: BatchExportFailure[];
}

/**
 * One-line, user-facing summary of a batch export outcome. Pure so the exact
 * copy is pinned by unit tests.
 */
export function summarizeProjectExport(summary: BatchExportSummary): string {
  if (summary.total === 0) {
    return 'This project has no documents to export.';
  }

  if (summary.failed.length === 0) {
    return summary.total === 1
      ? 'Exported 1 document.'
      : `Exported all ${countNoun(summary.total, 'document')}.`;
  }

  const firstFailure = summary.failed[0];
  const failureDetail = firstFailure
    ? ' ' + batchExportFirstFailureDetail(firstFailure.title, firstFailure.reason, firstFailure.storageFull, undefined, firstFailure.authored)
    : '';

  if (summary.succeeded === 0) {
    const message = summary.total === 1
      ? 'Could not export the document.'
      : `Could not export any of the ${countNoun(summary.total, 'document')}.`;
    return message + failureDetail;
  }

  return `Exported ${countText(summary.succeeded)} of ${countNoun(summary.total, 'document')}. `
    + `${summary.failed.length.toString()} could not be exported.` + failureDetail;
}

/** Tone the panel should use for a completed export, derived from the summary. */
export function projectExportTone(summary: BatchExportSummary): 'success' | 'error' | 'info' {
  if (summary.total === 0) {
    return 'info';
  }

  if (summary.failed.length === 0) {
    return 'success';
  }

  return summary.succeeded === 0 ? 'error' : 'info';
}

/** Injected side effects so the orchestrator stays free of IndexedDB / DOM. */
interface ProjectExportPreparation {
  /** A converted batch uses one explicit output suffix, independent of its source containers. */
  extension?: string;
  /** Let independent photo preparation overlap the ordered writes. */
  prepareAhead?: boolean;
  /** How many photos may be prepared at once ahead of the writes (default 3). */
  prepareWindow?: number;
  /** Optional custom filename planner (e.g. sequence/prefix patterns with format extension). */
  planFileNames?: (documents: readonly LibraryDocumentRef[]) => BatchExportPlanEntry[];
  /**
   * Reconstruct a document ref into a downloadable {@link File}, or `null` when
   * the source pixels/handle are unavailable. Snapshot refs go through
   * `projectDocumentToFile`; handle refs re-request read permission then
   * `getFile()`.
   */
  resolveFile: (ref: LibraryDocumentRef, current: ProjectExportFence) => Promise<File | null>;
}

export type ProjectExportDeliveryKind = 'folder' | 'zip';
export type ProjectExportManifestIssue = 'stopped' | 'failed' | { readonly storageFull: string };
export type ProjectExportFence = () => boolean | Promise<boolean>;

export interface ProjectExportWriter {
  write: (file: File, fileName: string, current: ProjectExportFence) => Promise<boolean>;
  finish?: (current: ProjectExportFence) => Promise<boolean>;
  dispose?: () => Promise<void>;
}

export type ProjectExportDeps = ProjectExportPreparation & (
  | { download: (file: File, fileName: string) => void | Promise<void>; delivery?: never }
  | { delivery: {
    kind: ProjectExportDeliveryKind;
    open: () => Promise<ProjectExportWriter>;
    /** The picked folder's own name, for the words on screen only: no receipt or record may carry it. */
    folderName?: string;
  }; download?: never }
);

export interface ControlledProjectExportProgress {
  total: number;
  processed: number;
  requested: number;
  failed: number;
  skippedExisting?: number;
  current: { id: string; title: string } | null;
  /** Set once every photo is handled and the archive or the export list is still being saved. */
  finishing?: 'zip' | 'folder';
}

export interface ControlledProjectExportResult {
  summary: BatchExportSummary;
  processed: number;
  termination: 'completed' | 'stopped';
  unrequested: number;
  manifestIssue?: ProjectExportManifestIssue;
  delivery?: {
    kind: ProjectExportDeliveryKind;
    written: readonly string[];
    skipped: readonly BatchExportFailure[];
  };
}

export interface ProjectExportControl {
  current: () => boolean;
  sourceCurrent: (ref: LibraryDocumentRef) => boolean;
  /** An identity check that is still pending for this source, if any. */
  pendingSourceCheck?: (ref: LibraryDocumentRef) => Promise<void> | undefined;
  sourceChangedReason: string;
  progress: (value: ControlledProjectExportProgress) => void;
}

const PREPARED_EXPORT_WINDOW = 3;
type PreparedExport = { file: File | null } | { error: unknown };

/**
 * Export every document in order, collecting per-document failures instead of aborting on the
 * first error. Names come from `planFileNames`, else {@link planProjectExport}. Human callers
 * revoke future handoffs through `control`; an already-started download is irreversible.
 */
export async function runControlledProjectExport(
  documents: readonly LibraryDocumentRef[],
  deps: ProjectExportDeps,
  control: ProjectExportControl,
): Promise<ControlledProjectExportResult> {
  const plan = deps.planFileNames
    ? deps.planFileNames(documents)
    : deps.extension ? planUniqueExportNames(documents, deps.extension) : planProjectExport(documents);
  const byId = new Map(documents.map((document) => [document.id, document]));
  const failed: BatchExportFailure[] = [];
  let succeeded = 0;
  let processed = 0;
  let stopped = false;
  let manifestIssue: ProjectExportManifestIssue | undefined;
  const current = () => control.current();
  const sourceCurrent = (ref: LibraryDocumentRef): boolean | Promise<boolean> => {
    if (!current()) return false;
    const pending = control.pendingSourceCheck?.(ref);
    if (pending) return pending.then(() => sourceCurrent(ref));
    if (!control.sourceCurrent(ref)) throw new Error(control.sourceChangedReason);
    return true;
  };
  const prepare = async (ref: LibraryDocumentRef): Promise<PreparedExport> => {
    try {
      const canPrepare = () => sourceCurrent(ref);
      return { file: await canPrepare() ? await deps.resolveFile(ref, canPrepare) : null };
    } catch (error) {
      return { error };
    }
  };
  const prepared = new Map<BatchExportPlanEntry, Promise<PreparedExport>>();
  const fillWindow = (start: number) => {
    for (const entry of plan.slice(start, start + Math.max(1, deps.prepareWindow ?? PREPARED_EXPORT_WINDOW))) {
      const ref = byId.get(entry.id);
      if (ref && !prepared.has(entry)) prepared.set(entry, prepare(ref));
    }
  };
  const publish = (entry: BatchExportPlanEntry | null, finishing?: 'zip' | 'folder') => {
    const skippedExisting = failed.filter(item => item.skippedExisting).length;
    control.progress({
      total: documents.length, processed, requested: succeeded, failed: failed.length - skippedExisting,
      ...(skippedExisting > 0 ? { skippedExisting } : {}),
      current: entry ? { id: entry.id, title: entry.title } : null,
      ...(finishing ? { finishing } : {}),
    });
  };

  const skipped: BatchExportFailure[] = [];
  const written: BatchExportPlanEntry[] = [];
  let writer: ProjectExportWriter | undefined;
  let fatalFolderQuota: StorageFullError | null = null;
  let fatalFolderDestination = false;
  const mapFolderWriterError = (error: unknown): unknown => {
    if (error instanceof BatchExportRefusal) return error;
    if (error instanceof DOMException) {
      if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
        return new BatchExportRefusal(BATCH_EXPORT_FAILURE_COPY.folderPermissionDenied, { cause: error, fatalDestination: true });
      }
      if (error.name === 'NotFoundError') {
        return new BatchExportRefusal(BATCH_EXPORT_FAILURE_COPY.folderNotFound, { cause: error, fatalDestination: true });
      }
    }
    return error;
  };
  const failureDetail = (error: unknown) => ({
    reason: error instanceof Error ? error.message : DELIVERY_COPY.failed,
    ...(error instanceof StorageFullError ? { storageFull: true as const } : {}),
    ...(error instanceof BatchExportRefusal || error instanceof DownloadNotSavedError || isWebpRefusal(error) ? { authored: true as const } : {}),
    ...(error instanceof BatchExportRefusal && error.skippedExisting ? { skippedExisting: true as const } : {}),
  });
  const skip = (entry: BatchExportPlanEntry, reason: string, extra?: { storageFull?: true; authored?: true }) => {
    skipped.push({ id: entry.id, title: entry.title, reason, ...extra });
  };

  try {
    if (deps.delivery && current()) writer = await deps.delivery.open();
    for (const [index, entry] of plan.entries()) {
      if (!current()) { stopped = true; break; }
      publish(entry);
      if (!current()) { stopped = true; break; }
      const ref = byId.get(entry.id);
      if (!ref) { processed += 1; continue; }
      const canHandoff = () => sourceCurrent(ref);

      let handoffStarted = false;
      let fileBytes: number | undefined;
      try {
        let file: File | null;
        if (deps.prepareAhead) {
          fillWindow(index);
          const ready = await prepared.get(entry)!;
          prepared.delete(entry);
          if ('error' in ready) throw ready.error;
          file = ready.file;
        } else {
          if (!await canHandoff()) { stopped = true; break; }
          file = await deps.resolveFile(ref, canHandoff);
        }
        if (!await canHandoff()) { stopped = true; break; }
        if (!file) {
          if (writer) skip(entry, DELIVERY_COPY.unreadable);
          else failed.push({ id: ref.id, title: ref.title, reason: DELIVERY_COPY.unreadable });
        } else {
          fileBytes = file.size;
          const hasLinkedOriginal = ref.source.kind === 'handle' || ref.source.kind === 'folder'
            || (Boolean(ref.originalHandle || ref.originalFolder) && photoReplacementEpoch(ref) === 0);
          const fileName = !deps.extension && !deps.planFileNames && hasLinkedOriginal
            ? entry.fileName.slice(0, -PNG_EXTENSION.length) + linkedFileExportExtension(file.name)
            : entry.fileName;
          if (!await canHandoff()) { stopped = true; break; }
          handoffStarted = true;
          if (writer) {
            if (!await writer.write(file, fileName, canHandoff)) { stopped = true; break; }
            written.push(entry);
          } else {
            await deps.download?.(file, fileName);
          }
          if (!writer?.finish || deps.delivery?.kind === 'folder') succeeded += 1;
        }
      } catch (error) {
        // A preparation rejected after revocation has no handoff outcome to report.
        if (!handoffStarted && !current()) { stopped = true; break; }
        const mapped = handoffStarted && deps.delivery?.kind === 'folder' ? mapFolderWriterError(error) : error;
        const quota = mapped instanceof StorageFullError
          ? mapped
          : storageFullErrorFor(mapped, STORAGE_FULL_OPERATION.exportFile, fileBytes, handoffStarted && deps.delivery?.kind === 'folder' ? 'drive' : undefined);
        const effective = quota ?? mapped;
        const detail = failureDetail(effective);
        failed.push({ id: ref.id, title: ref.title, ...detail });
        if (quota && deps.delivery?.kind === 'zip') {
          for (const previous of written) failed.push({ id: previous.id, title: previous.title, ...detail });
          written.length = 0;
          processed += 1;
          for (const remaining of plan.slice(processed)) skip(remaining, detail.reason, { ...(detail.storageFull ? { storageFull: true } : {}), ...(detail.authored ? { authored: true } : {}) });
          publish(null);
          break;
        }
        // A destination-wide folder failure (drive full, permission revoked, folder gone) dooms every remaining photo.
        if (handoffStarted && deps.delivery?.kind === 'folder'
          && (quota !== null || (effective instanceof BatchExportRefusal && effective.fatalDestination === true))) {
          fatalFolderDestination = true;
          fatalFolderQuota = quota;
          processed += 1;
          for (const remaining of plan.slice(processed)) skip(remaining, detail.reason, { ...(detail.storageFull ? { storageFull: true } : {}), ...(detail.authored ? { authored: true } : {}) });
          publish(null);
          break;
        }
      }
      processed += 1;
      publish(null);
    }

    if (deps.delivery?.kind === 'folder' && writer?.finish && written.length) {
      if (fatalFolderDestination) {
        manifestIssue = fatalFolderQuota ? { storageFull: fatalFolderQuota.message } : 'failed';
      } else {
        // The folder already contains these photos. Only the optional CSV is still pending.
        try {
          publish(null, 'folder');
          if (!current() || !await writer.finish(current)) {
            manifestIssue = 'stopped';
            stopped = true;
          }
        } catch (error) {
          const quota = storageFullErrorFor(error, STORAGE_FULL_OPERATION.exportFile, undefined, 'drive');
          manifestIssue = quota ? { storageFull: quota.message } : 'failed';
        }
      }
    } else if (writer?.finish && written.length) {
      const canPublish = async () => {
        while (current()) {
          const pending = written.flatMap(entry => {
            const check = control.pendingSourceCheck?.(byId.get(entry.id)!);
            return check ? [check] : [];
          });
          if (pending.length > 0) {
            // A different staged source can change while a native identity check is pending.
            await Promise.all(pending);
            continue;
          }
          if (written.some(entry => !control.sourceCurrent(byId.get(entry.id)!))) throw new Error(control.sourceChangedReason);
          return true;
        }
        return false;
      };
      try {
        publish(null, 'zip');
        if (await writer.finish(canPublish)) succeeded = written.length;
        else {
          stopped = true;
          for (const entry of written) skip(entry, DELIVERY_COPY.zipStopped);
          written.length = 0;
        }
      } catch (error) {
        for (const entry of written) failed.push({ id: entry.id, title: entry.title, ...failureDetail(error) });
        written.length = 0;
      }
    }
  } catch (error) {
    if (!deps.delivery) throw error;
    const mapped = deps.delivery.kind === 'folder' ? mapFolderWriterError(error) : error;
    const quota = mapped instanceof StorageFullError
      ? mapped
      : storageFullErrorFor(mapped, STORAGE_FULL_OPERATION.exportFile, undefined, deps.delivery.kind === 'folder' ? 'drive' : undefined);
    const detail = failureDetail(quota ?? mapped);
    // A ZIP that was never published delivered nothing; a folder keeps the photos it already holds.
    const unpublished = deps.delivery.kind === 'zip' && writer?.finish ? written.splice(0) : [];
    for (const entry of [...unpublished, ...plan.slice(processed)]) failed.push({ id: entry.id, title: entry.title, ...detail });
    processed = plan.length;
  } finally {
    // Keep the reservation until already-started reads settle, even when Stop discards them.
    await Promise.all([writer?.dispose?.(), ...prepared.values()]);
  }

  if (deps.delivery && stopped) {
    for (const entry of plan.slice(processed)) skip(entry, DELIVERY_COPY.stopped);
  }
  return {
    summary: { total: documents.length, succeeded, failed }, processed,
    termination: stopped ? 'stopped' : 'completed',
    unrequested: documents.length - succeeded - failed.length,
    ...(manifestIssue ? { manifestIssue } : {}),
    ...(deps.delivery ? { delivery: {
      kind: deps.delivery.kind,
      written: written.map(entry => entry.id),
      skipped,
    } } : {}),
  };
}
