import type { Document } from '@/model/Document';
import { estimateDocumentRetainedBytes, type DocumentSaveDestination } from '@/lib/document/documentTabs';
import { selectionRetainedBytes } from '@/model/Selection';
import type { HistoryState } from '@/state/history';
import { byteSizeText } from '@/lib/shell/byteFormat';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { historyRetainedBufferBytes } from '@/lib/history/historyRetainedBuffers';

/**
 * Status-bar Memory figure. The document share is `estimateDocumentRetainedBytes`
 * (the tab-capture estimate: source textures, masks with their colour carrier,
 * the effected-layer cache, selection, ICC profile, LUTs, embedded sources), so
 * the two figures the app shows for one document cannot drift apart again. The
 * selection is lifted from its view length to its retained backing allocation,
 * then history is added with the live selection it shares charged once.
 */
export function estimateDocumentMemoryBytes(document: Document | null, history?: HistoryState): number {
  if (!document) {
    return 0;
  }

  const selection = document.selection;
  const bytes = estimateDocumentRetainedBytes(document)
    + (selection ? Math.max(0, selectionRetainedBytes(selection) - selection.data.byteLength) : 0);

  if (!history) return bytes;
  // History's union already bills the live mask when a command's Redo endpoint holds it.
  const sharedSelectionBytes = document.selection
    ? Math.min(selectionRetainedBytes(document.selection), historyRetainedBufferBytes(history.undoStack, history.redoStack, document.selection.data.buffer))
    : 0;
  return bytes + history.estimatedMemoryBytes - Math.min(sharedSelectionBytes, history.estimatedMemoryBytes);
}

export function documentStructureStatusText(document: Document | null): string {
  if (!document) {
    return 'No document';
  }

  const layerCount = document.layers.length;
  const groupCount = document.layers.filter((layer) => layer.type === 'group').length;
  const collapsedGroupCount = document.layers.filter((layer) => layer.type === 'group' && layer.collapsed).length;
  const visibleCount = document.layers.filter((layer) => layer.visible).length;
  const hiddenCount = layerCount - visibleCount;
  const maskCount = document.layers.filter((layer) => layer.hasMask).length;
  const effectCount = document.layers.reduce((total, layer) => total + layer.effects.length, 0);
  const styleCount = document.layers.reduce((total, layer) => total + layer.styles.length, 0);
  const parts = [countNoun(layerCount, 'layer')];

  if (groupCount > 0) {
    parts.push(countNoun(groupCount, 'group'));
  }

  if (collapsedGroupCount > 0) {
    parts.push(countNoun(collapsedGroupCount, 'collapsed group'));
  }

  if (layerCount > 0) {
    parts.push(hiddenCount === 0 ? 'all visible' : visibleCount.toString() + ' visible');
  }

  if (hiddenCount > 0) {
    parts.push(countNoun(hiddenCount, 'hidden', 'hidden'));
  }

  if (maskCount > 0) {
    parts.push(countNoun(maskCount, 'mask', 'masks'));
  }

  if (effectCount > 0) {
    parts.push(countNoun(effectCount, 'effect'));
  }

  if (styleCount > 0) {
    parts.push(countNoun(styleCount, 'style'));
  }

  return parts.join(' · ');
}

export type ProjectCollectionSaveStatus = {
  readonly projectName: string;
} & ({ readonly state: 'saved' | 'unsaved' | 'saving' } | { readonly state: 'failed' | 'detached'; readonly reason: string });

const DOWNLOAD_REQUESTED = 'Download requested';

export function documentSaveStatusText(
  document: Document | null,
  dirty: boolean,
  savedProjectName: string | null,
  savedProjectDestination: DocumentSaveDestination | null = null,
  projectCollection: ProjectCollectionSaveStatus | null = null,
): string {
  if (!document) {
    return 'No document';
  }

  if (projectCollection) {
    switch (projectCollection.state) {
      case 'saved': return `Saved in ${projectCollection.projectName}`;
      case 'unsaved': return 'Unsaved changes';
      case 'saving': return 'Saving…';
      case 'failed': return 'Could not save';
      case 'detached': break;
    }
  }

  if (dirty) {
    return 'Unsaved changes';
  }

  if (!savedProjectName) return 'Not saved yet';
  if (savedProjectDestination === 'on-disk') return 'Saved to disk';
  if (savedProjectDestination === 'downloaded') return DOWNLOAD_REQUESTED;
  return 'Saved project';
}

export interface DocumentStatusMeta {
  ariaLabel: string;
  label: string;
  tooltip: string;
}

function zoomPercentLabel(zoom: number): string {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return Math.round(safeZoom * 100).toString() + '%';
}

export function documentStatusCopyText(
  document: Document | null,
  dirty: boolean,
  savedProjectName: string | null,
  zoom: number,
  history?: HistoryState,
  savedProjectDestination: DocumentSaveDestination | null = null,
  projectCollection: ProjectCollectionSaveStatus | null = null,
): string {
  if (!document) {
    return 'No document open';
  }

  return [
    'Document: ' + document.name,
    'Status: ' + documentSaveStatusText(document, dirty, savedProjectName, savedProjectDestination, projectCollection),
    'Size: ' + dimensionText(document.width, document.height) + ' @ ' + formatDpi(document.dpi) + ' dpi',
    'Zoom: ' + zoomPercentLabel(zoom),
    'Structure: ' + documentStructureStatusText(document),
    'Memory: ' + byteSizeText(estimateDocumentMemoryBytes(document, history)),
  ].join('\n');
}

function projectCollectionSaveDetail(projectCollection: ProjectCollectionSaveStatus): string {
  const collectionName = `“${projectCollection.projectName}”`;
  switch (projectCollection.state) {
    case 'saved': return `Saved to this photo in ${collectionName} on this device`;
    case 'unsaved': return `Save to ${collectionName} with this button or the Save shortcut`;
    case 'saving': return `Saving to ${collectionName}`;
    case 'failed':
    case 'detached': return projectCollection.reason;
  }
}

export function documentSaveStatusMeta(
  document: Document | null,
  dirty: boolean,
  savedProjectName: string | null,
  savedProjectDestination: DocumentSaveDestination | null = null,
  projectCollection: ProjectCollectionSaveStatus | null = null,
  /** True in the desktop app, which writes to Downloads itself: no browser was asked for anything. */
  savesStraightToDownloads = false,
): DocumentStatusMeta {
  const text = documentSaveStatusText(document, dirty, savedProjectName, savedProjectDestination, projectCollection);
  const label = savesStraightToDownloads && text === DOWNLOAD_REQUESTED ? 'Saved to Downloads' : text;

  if (!document) {
    return {
      ariaLabel: 'Document save state: No document',
      label,
      tooltip: 'No document open · create or open a document before saving',
    };
  }

  const projectDetail = projectCollection
    ? projectCollectionSaveDetail(projectCollection)
    : savedProjectName
      ? savedProjectDestination === 'on-disk'
        ? 'Saved to ' + savedProjectName + ' on disk'
        : savedProjectDestination === 'downloaded'
          ? savesStraightToDownloads
            ? 'Saved ' + savedProjectName + ' to Downloads'
            : 'Asked the browser to download ' + savedProjectName + '; check that it arrived'
          : 'Project file ' + savedProjectName
      : 'No project file saved yet';

  return {
    ariaLabel: 'Document save state: ' + label + '. ' + projectDetail,
    label,
    tooltip: label + ' · ' + projectDetail,
  };
}

export function documentStructureStatusMeta(document: Document | null): DocumentStatusMeta {
  const label = documentStructureStatusText(document);

  if (!document) {
    return {
      ariaLabel: 'Document structure: No document open',
      label,
      tooltip: 'No document open',
    };
  }

  return {
    ariaLabel: 'Document structure: ' + label,
    label,
    tooltip: 'Document structure · ' + label,
  };
}

export function documentMemoryStatusMeta(document: Document | null, history?: HistoryState): DocumentStatusMeta {
  const label = byteSizeText(estimateDocumentMemoryBytes(document, history));

  if (!document) {
    return {
      ariaLabel: 'Document memory: 0 B',
      label,
      tooltip: 'No document memory allocated',
    };
  }

  return {
    ariaLabel: 'Approximate document memory: ' + label,
    label,
    tooltip: 'Approximate document memory ' + label + ' including layer pixels, masks, selections, and undo history',
  };
}

/** Formats a summed pixel count as a megapixel figure, e.g. `1.5 MP` or `12 MP`. */
export function formatMegapixels(totalPixels: number): string {
  const pixels = Number.isFinite(totalPixels) && totalPixels > 0 ? totalPixels : 0;
  const megapixels = pixels / 1_000_000;
  const tenths = Math.round(megapixels * 10) / 10;
  const label = tenths >= 10 || tenths === 0 ? Math.round(megapixels).toString() : tenths.toFixed(1);
  return `${label} MP`;
}

/** Whole number when within 0.05 of one, else one decimal (72.009 -> "72", 72.4 -> "72.4"). */
export function formatDpi(dpi: number): string {
  const rounded = Math.round(dpi);
  return Math.abs(dpi - rounded) < 0.05 ? rounded.toString() : dpi.toFixed(1);
}

/** Stored sizes and memory: 1 KB = 1,024 bytes (`byteFormat.ts`). */
export { byteSizeText as formatBytes };
