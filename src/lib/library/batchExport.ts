/**
 * Project "Export all documents" batch. Snapshots are encoded as PNG; linked
 * files retain their original bytes and an admitted suffix from File.name.
 * Each document has its own download, without a zip dependency. Each file goes
 * through the shared {@link import('@/lib/export/encode').downloadBlob} helper.
 *
 * The parts that are worth getting exactly right — turning titles into safe,
 * de-collided filenames, preserving document order, and aggregating per-document
 * failures into one summary — are pure and node-unit-tested here. The File
 * resolution (tile-snapshot reconstruction / handle re-read) and the download
 * side effect are injected via {@link ProjectExportDeps}, so the orchestrator is
 * testable with fakes and the Project panel stays UI-only.
 */

import { photoReplacementEpoch } from './projectPhotoHead';
import type { LibraryDocumentProductMetadata, LibraryDocumentRef } from './types';
import { batchExportFirstFailureDetail, PROJECT_EXPORT_DELIVERY_COPY as DELIVERY_COPY } from './batchExportCopy';
import { countNoun } from '@/lib/shell/copyFormat';
import { STORAGE_FULL_OPERATION, StorageFullError, storageFullErrorFor } from '@/lib/platform/storageFullCopy';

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

/** Characters a file system cannot hold in a file name (POSIX/Windows reserved and control characters). */
const UNSAFE_FILENAME_CHARS = /[\u0000-\u001f\u007f\\/:*?"<>|]+/g;
const EDGE_UNSAFE_OR_DOT_SPACE = /^[\u0000-\u001f\u007f\\/:*?"<>|.\s]+|[\u0000-\u001f\u007f\\/:*?"<>|.\s]+$/g;
const TRAILING_EXTENSION = /\.[A-Za-z0-9]{1,16}$/;
const WINDOWS_RESERVED_STEM = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\s*\..*)?$/i;

/**
 * Sanitize a document title into a safe base filename (no extension). Strips a
 * trailing extension, keeps valid filename characters (including hyphens,
 * underscores, and internal spaces) intact, replaces only characters a file
 * system cannot hold with `_`, and falls back to `document` when empty.
 */
export function batchExportBaseName(title: string): string {
  const withoutExtension = title
    .replace(EDGE_UNSAFE_OR_DOT_SPACE, '')
    .replace(TRAILING_EXTENSION, '');
  const sanitized = sanitizeBatchExportStem(withoutExtension);
  if (sanitized.length === 0) return 'document';
  return WINDOWS_RESERVED_STEM.test(sanitized) ? `_${sanitized}` : sanitized;
}

export function sanitizeBatchExportStem(value: string): string {
  return value.replace(EDGE_UNSAFE_OR_DOT_SPACE, '').replace(UNSAFE_FILENAME_CHARS, '_');
}

/** A planned per-document export: its source ref id, title, and unique filename. */
export interface BatchExportPlanEntry {
  id: string;
  title: string;
  fileName: string;
}

/** The minimum a queue entry needs to be named: an id to key it, a title, and optional matched product details. */
export interface NamedExportSubject {
  id: string;
  title: string;
  product?: LibraryDocumentProductMetadata;
}

/**
 * Assigns each subject a unique filename under one extension, preserving input
 * order. Names that would collide (compared case-insensitively, matching how a
 * download folder would silently clobber) receive ` (2)`, ` (3)`… suffixes before
 * the extension. Pure: no IndexedDB, canvas, or DOM contact.
 *
 * Extracted from {@link planProjectExport} rather than copied so the Designer
 * Team's delivery queue (which writes `.pdf` and `.svg` beside `.png`) shares one
 * collision rule with the project batch. Two implementations of "de-collide a
 * filename" is how one of them ends up silently clobbering.
 */
export function decollideExportStems(
  entries: readonly { id: string; title: string; stem: string }[],
  extension: string,
): BatchExportPlanEntry[] {
  const usedLower = new Set<string>();
  const plan: BatchExportPlanEntry[] = [];

  for (const entry of entries) {
    const base = entry.stem || 'document';
    let fileName = `${base}${extension}`;
    let suffix = 2;

    while (usedLower.has(fileName.normalize('NFC').toLowerCase())) {
      fileName = `${base} (${suffix.toString()})${extension}`;
      suffix += 1;
    }

    usedLower.add(fileName.normalize('NFC').toLowerCase());
    plan.push({ id: entry.id, title: entry.title, fileName });
  }

  return plan;
}

export function planUniqueExportNames(
  subjects: readonly NamedExportSubject[],
  extension: string,
): BatchExportPlanEntry[] {
  return decollideExportStems(
    subjects.map((subject) => ({
      id: subject.id,
      title: subject.title,
      stem: batchExportBaseName(subject.title),
    })),
    extension,
  );
}

/**
 * Assigns each document a unique `.png` filename, preserving input order.
 * Behaviour is unchanged: this is {@link planUniqueExportNames} bound to PNG.
 */
export function planProjectExport(documents: readonly LibraryDocumentRef[]): BatchExportPlanEntry[] {
  return planUniqueExportNames(documents, PNG_EXTENSION);
}

/** A single document that could not be exported, with a short reason. */
export interface BatchExportFailure {
  id: string;
  title: string;
  reason: string;
  storageFull?: true;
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
    ? ' ' + batchExportFirstFailureDetail(firstFailure.title, firstFailure.reason, firstFailure.storageFull)
    : '';

  if (summary.succeeded === 0) {
    const message = summary.total === 1
      ? 'Could not export the document.'
      : `Could not export any of the ${countNoun(summary.total, 'document')}.`;
    return message + failureDetail;
  }

  return `Exported ${summary.succeeded.toString()} of ${countNoun(summary.total, 'document')}. `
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
  | { download: (file: File, fileName: string) => void; delivery?: never }
  | { delivery: { kind: ProjectExportDeliveryKind; open: () => Promise<ProjectExportWriter> }; download?: never }
);

/**
 * Export every document in order, collecting per-document failures instead of
 * aborting the whole batch on the first error. Returns an aggregate summary.
 * Ordering + filenames come from {@link planProjectExport}; the pure control
 * flow (skip-on-null, collect-on-throw, tally) is unit-tested with fake deps.
 */
export async function runProjectExport(
  documents: readonly LibraryDocumentRef[],
  deps: ProjectExportDeps,
): Promise<BatchExportSummary> {
  return (await executeProjectExport(documents, deps)).summary;
}

export interface ControlledProjectExportProgress {
  total: number;
  processed: number;
  requested: number;
  failed: number;
  current: { id: string; title: string } | null;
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

/** Human callers revoke future handoffs; an already-started download is irreversible. */
export function runControlledProjectExport(
  documents: readonly LibraryDocumentRef[],
  deps: ProjectExportDeps,
  control: ProjectExportControl,
): Promise<ControlledProjectExportResult> {
  return executeProjectExport(documents, deps, control);
}

const PREPARED_EXPORT_WINDOW = 3;
type PreparedExport = { file: File | null } | { error: unknown };

async function executeProjectExport(
  documents: readonly LibraryDocumentRef[],
  deps: ProjectExportDeps,
  control?: ProjectExportControl,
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
  const current = () => !control || control.current();
  const sourceCurrent = (ref: LibraryDocumentRef): boolean | Promise<boolean> => {
    if (!current()) return false;
    if (!control) return true;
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
  const publish = (entry: BatchExportPlanEntry | null) => control?.progress({
    total: documents.length, processed, requested: succeeded, failed: failed.length,
    current: entry ? { id: entry.id, title: entry.title } : null,
  });

  const skipped: BatchExportFailure[] = [];
  const written: BatchExportPlanEntry[] = [];
  let writer: ProjectExportWriter | undefined;
  const failureDetail = (error: unknown) => ({
    reason: error instanceof Error ? error.message : DELIVERY_COPY.failed,
    ...(error instanceof StorageFullError ? { storageFull: true as const } : {}),
  });
  const skip = (entry: BatchExportPlanEntry, reason: string) => {
    skipped.push({ id: entry.id, title: entry.title, reason });
  };

  try {
    if (deps.delivery && current()) writer = await deps.delivery.open();
    for (const [index, entry] of plan.entries()) {
      if (!current()) { stopped = true; break; }
      publish(entry);
      if (!current()) { stopped = true; break; }
      const ref = byId.get(entry.id);
      if (!ref) continue;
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
          const hasLinkedOriginal = ref.source.kind === 'handle'
            || (Boolean(ref.originalHandle) && photoReplacementEpoch(ref) === 0);
          const fileName = !deps.extension && !deps.planFileNames && hasLinkedOriginal
            ? entry.fileName.slice(0, -PNG_EXTENSION.length) + linkedFileExportExtension(file.name)
            : entry.fileName;
          if (!await canHandoff()) { stopped = true; break; }
          handoffStarted = true;
          if (writer) {
            if (!await writer.write(file, fileName, canHandoff)) { stopped = true; break; }
            written.push(entry);
          } else {
            deps.download?.(file, fileName);
          }
          if (!writer?.finish || deps.delivery?.kind === 'folder') succeeded += 1;
        }
      } catch (error) {
        // A preparation rejected after revocation has no handoff outcome to report.
        if (!handoffStarted && !current()) { stopped = true; break; }
        const quota = error instanceof StorageFullError ? error : storageFullErrorFor(error, STORAGE_FULL_OPERATION.exportFile, fileBytes);
        const detail = failureDetail(quota ?? error);
        failed.push({ id: ref.id, title: ref.title, ...detail });
        if (quota && deps.delivery?.kind === 'zip') {
          for (const previous of written) failed.push({ id: previous.id, title: previous.title, ...detail });
          written.length = 0;
          processed += 1;
          for (const remaining of plan.slice(processed)) skip(remaining, detail.reason);
          publish(null);
          break;
        }
      }
      processed += 1;
      publish(null);
    }

    if (deps.delivery?.kind === 'folder' && writer?.finish && written.length) {
      // The folder already contains these photos. Only the optional CSV is still pending.
      try {
        if (!current() || !await writer.finish(current)) {
          manifestIssue = 'stopped';
          stopped = true;
        }
      } catch (error) {
        const quota = storageFullErrorFor(error, STORAGE_FULL_OPERATION.exportFile, undefined, 'drive');
        manifestIssue = quota ? { storageFull: quota.message } : 'failed';
      }
    } else if (writer?.finish && written.length) {
      const canPublish = async () => {
        if (!control) return current();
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
    for (const entry of plan.slice(processed)) failed.push({ id: entry.id, title: entry.title, ...failureDetail(error) });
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
