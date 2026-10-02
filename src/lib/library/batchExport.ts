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

import type { LibraryDocumentRef } from './types';
import { batchExportFirstFailureDetail } from './batchExportCopy';
import { countNoun } from '@/lib/shell/copyFormat';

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

/** Path/reserved characters, whitespace runs, and hyphens collapse to `_`. */
const UNSAFE_FILENAME_CHARS = /[\\/:*?"<>|\s-]+/g;
const EDGE_UNDERSCORES = /^_+|_+$/g;
const TRAILING_EXTENSION = /\.[^./\\]+$/;

/**
 * Sanitize a document title into a safe base filename (no extension). Strips a
 * trailing extension, collapses path/reserved characters, whitespace, and
 * hyphens to `_`, drops leading/trailing `_`, and falls back to `document` for
 * an empty result — in the spirit of `snapshotFileName` in `projectDocuments.ts`.
 */
export function batchExportBaseName(title: string): string {
  const sanitized = title
    .trim()
    .replace(TRAILING_EXTENSION, '')
    .replace(UNSAFE_FILENAME_CHARS, '_')
    .replace(EDGE_UNDERSCORES, '');

  return sanitized.length > 0 ? sanitized : 'document';
}

/** A planned per-document export: its source ref id, title, and unique filename. */
export interface BatchExportPlanEntry {
  id: string;
  title: string;
  fileName: string;
}

/** The minimum a queue entry needs to be named: an id to key it and a title. */
export interface NamedExportSubject {
  id: string;
  title: string;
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
export function planUniqueExportNames(
  subjects: readonly NamedExportSubject[],
  extension: string,
): BatchExportPlanEntry[] {
  const usedLower = new Set<string>();
  const plan: BatchExportPlanEntry[] = [];

  for (const subject of subjects) {
    const base = batchExportBaseName(subject.title);
    let fileName = `${base}${extension}`;
    let suffix = 2;

    while (usedLower.has(fileName.toLowerCase())) {
      fileName = `${base} (${suffix.toString()})${extension}`;
      suffix += 1;
    }

    usedLower.add(fileName.toLowerCase());
    plan.push({ id: subject.id, title: subject.title, fileName });
  }

  return plan;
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
    ? ' ' + batchExportFirstFailureDetail(firstFailure.title, firstFailure.reason)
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
export interface ProjectExportDeps {
  /**
   * Reconstruct a document ref into a downloadable {@link File}, or `null` when
   * the source pixels/handle are unavailable. Snapshot refs go through
   * `projectDocumentToFile`; handle refs re-request read permission then
   * `getFile()`.
   */
  resolveFile: (ref: LibraryDocumentRef) => Promise<File | null>;
  /** Trigger a browser download of one resolved file under its planned name. */
  download: (file: File, fileName: string) => void;
}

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
  const plan = planProjectExport(documents);
  const byId = new Map(documents.map((document) => [document.id, document]));
  const failed: BatchExportFailure[] = [];
  let succeeded = 0;

  for (const entry of plan) {
    const ref = byId.get(entry.id);

    if (!ref) {
      continue;
    }

    try {
      const file = await deps.resolveFile(ref);

      if (!file) {
        failed.push({ id: ref.id, title: ref.title, reason: 'The document’s pixels could not be read.' });
        continue;
      }

      const fileName = ref.source.kind === 'handle'
        ? entry.fileName.slice(0, -PNG_EXTENSION.length) + linkedFileExportExtension(file.name)
        : entry.fileName;

      deps.download(file, fileName);
      succeeded += 1;
    } catch (error) {
      failed.push({
        id: ref.id,
        title: ref.title,
        reason: error instanceof Error ? error.message : 'Export failed.',
      });
    }
  }

  return { total: documents.length, succeeded, failed };
}
