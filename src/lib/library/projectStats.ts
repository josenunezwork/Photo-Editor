/**
 * Honest, local-only analytics derivation for the IMP7 Projects browser. Every
 * figure here is computed from data the app already stores on this device —
 * `LibraryProject.documents[]`, the tile store's `estimatedBytes`, and the
 * `Document.revision` captured at add time. Nothing is aggregated server-side
 * and no counter is ever uploaded; these pure functions have no IndexedDB,
 * canvas, or WebGL dependency so they are fully node-testable.
 */

import { formatBytes } from '@/lib/document/documentStats';

import { projectMetadataBytes } from './libraryDb';
import { formatRecentRelativeTime } from './recentAssetView';
import type { LibraryDocumentRef, LibraryProject } from './types';

/**
 * A device-local rollup of a single project's documents. `totalPixels` is the
 * summed width×height across every ref (megapixels before formatting); the three
 * `*DocumentCount` fields partition `documentCount` by source kind so the UI can
 * flag "On another device" placeholders. `metadataBytes` reuses the exact figure
 * the library budget enforces; `lastOpenedAt`/`openCount` are the project-level
 * open-tracking counters bumped by `touchProjectOpened`.
 */
export interface ProjectRollup {
  documentCount: number;
  totalPixels: number;
  layerCount: number;
  snapshotDocumentCount: number;
  handleDocumentCount: number;
  placeholderDocumentCount: number;
  metadataBytes: number;
  lastOpenedAt: number | null;
  openCount: number;
}

/** Derives the device-local analytics rollup for a project. Pure. */
export function projectRollup(project: LibraryProject): ProjectRollup {
  let totalPixels = 0;
  let layerCount = 0;
  let snapshotDocumentCount = 0;
  let handleDocumentCount = 0;
  let placeholderDocumentCount = 0;

  for (const ref of project.documents) {
    const width = Number.isFinite(ref.width) && ref.width > 0 ? ref.width : 0;
    const height = Number.isFinite(ref.height) && ref.height > 0 ? ref.height : 0;
    totalPixels += width * height;
    layerCount += Number.isFinite(ref.layerCount) && ref.layerCount > 0 ? ref.layerCount : 0;

    switch (ref.source.kind) {
      case 'snapshot':
        snapshotDocumentCount += 1;
        break;
      case 'handle':
        handleDocumentCount += 1;
        break;
      case 'placeholder':
        placeholderDocumentCount += 1;
        break;
    }
  }

  return {
    documentCount: project.documents.length,
    totalPixels,
    layerCount,
    snapshotDocumentCount,
    handleDocumentCount,
    placeholderDocumentCount,
    metadataBytes: projectMetadataBytes(project),
    lastOpenedAt: typeof project.lastOpenedAt === 'number' && Number.isFinite(project.lastOpenedAt)
      ? project.lastOpenedAt
      : null,
    openCount: typeof project.openCount === 'number' && Number.isFinite(project.openCount) && project.openCount > 0
      ? project.openCount
      : 0,
  };
}

/**
 * How many edits landed on a document since it was added to the project:
 * `currentRevision - revisionAtAdd` when both are known finite numbers, else
 * `null` (never-tracked ref, missing current revision, or a decreasing revision
 * — which cannot happen for a live document and is treated as unknown).
 */
export function editsSinceAdded(ref: LibraryDocumentRef, currentRevision?: number): number | null {
  const added = ref.revisionAtAdd;
  if (typeof added !== 'number' || !Number.isFinite(added)) {
    return null;
  }
  if (typeof currentRevision !== 'number' || !Number.isFinite(currentRevision)) {
    return null;
  }

  const delta = currentRevision - added;
  return delta >= 0 ? delta : null;
}

/** Formats a summed pixel count as a megapixel figure, e.g. `1.5 MP` or `12 MP`. */
export function formatMegapixels(totalPixels: number): string {
  const pixels = Number.isFinite(totalPixels) && totalPixels > 0 ? totalPixels : 0;
  const megapixels = pixels / 1_000_000;
  const tenths = Math.round(megapixels * 10) / 10;
  const label = tenths >= 10 || tenths === 0 ? Math.round(megapixels).toString() : tenths.toFixed(1);
  return `${label} MP`;
}

/**
 * Formats a byte count for the analytics strip. Delegates to the shared
 * {@link formatBytes} so the Projects browser matches the HistoryPanel meter and
 * document status readouts exactly (no duplicated formatting policy).
 */
export function formatProjectBytes(bytes: number): string {
  return formatBytes(Number.isFinite(bytes) && bytes > 0 ? bytes : 0);
}

/**
 * Relative "time since" label for a project timestamp (e.g. a saved version's
 * `savedAt`). Delegates to {@link formatRecentRelativeTime} so the Projects hub
 * reuses the single relative-time policy the Home recents grid already owns
 * ("Just now", "5 minutes ago", …); non-finite input renders an em dash.
 */
export function formatProjectRelativeTime(timestamp: number, now: number = Date.now()): string {
  return formatRecentRelativeTime(timestamp, now);
}
