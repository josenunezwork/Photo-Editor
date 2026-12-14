import { embeddedSourceBytes } from '@/model/EmbeddedSource';
import type { Document } from '@/model/Document';
import type { DocumentSaveDestination } from '@/lib/document/documentTabs';
import { embeddedColorProfileRetainedBytes } from '@/lib/image/documentColorSettings';
import { layerSourceSize } from '@/model/Layer';
import { selectionRetainedBytes } from '@/model/Selection';
import type { HistoryState } from '@/state/history';
import { documentLutAssetBytes } from '@/model/LutAsset';
import { dimensionText } from '@/lib/shell/copyFormat';
import { historyRetainedBufferBytes } from '@/lib/history/historyRetainedBuffers';

const RGBA16F_BYTES_PER_PIXEL = 8;
/**
 * Layer masks use RGBA8 GPU textures in `ResourceManager.createMaskTexture`
 * and the allocation branch of `ResourceManager.uploadMaskData`: four
 * unsigned-byte channels per texel, matching the engine's RGBA8 accounting.
 * The *selection* is deliberately not counted with this constant: its
 * authoritative copy is a CPU `Float32Array`, and `selectionRetainedBytes`
 * reads its retained backing allocation directly.
 */
const MASK_BYTES_PER_PIXEL = 4;

export function estimateDocumentMemoryBytes(document: Document | null, history?: HistoryState): number {
  if (!document) {
    return 0;
  }

  let bytes = 0;

  for (const layer of document.layers) {
    const sourceSize = layerSourceSize(layer);

    if (layer.type === 'raster') {
      bytes += sourceSize.w * sourceSize.h * RGBA16F_BYTES_PER_PIXEL;
    }

    if (layer.hasMask) {
      bytes += sourceSize.w * sourceSize.h * MASK_BYTES_PER_PIXEL;
    }
  }

  bytes += selectionRetainedBytes(document.selection);
  // The embedded ICC profile is a CPU payload the document owns for its whole
  // life, admitted at up to MAX_EMBEDDED_ICC_PROFILE_BYTES. Charged at its
  // retained backing allocation, not its view length — a Uint8Array pins its
  // whole ArrayBuffer.
  bytes += embeddedColorProfileRetainedBytes(document.embeddedColorProfile);
  bytes += documentLutAssetBytes(document.lutAssets) + embeddedSourceBytes(document.originalEmbeddedSources);

  if (!history) return bytes;
  // History's union already bills the live mask when a command's Redo endpoint holds it.
  const sharedSelectionBytes = document.selection
    ? Math.min(selectionRetainedBytes(document.selection), historyRetainedBufferBytes(history.undoStack, history.redoStack, document.selection.data.buffer))
    : 0;
  return bytes + history.estimatedMemoryBytes - Math.min(sharedSelectionBytes, history.estimatedMemoryBytes);
}

function countLabel(count: number, singular: string, plural = singular + 's'): string {
  return count.toString() + ' ' + (count === 1 ? singular : plural);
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
  const parts = [countLabel(layerCount, 'layer')];

  if (groupCount > 0) {
    parts.push(countLabel(groupCount, 'group'));
  }

  if (collapsedGroupCount > 0) {
    parts.push(countLabel(collapsedGroupCount, 'collapsed group'));
  }

  if (layerCount > 0) {
    parts.push(hiddenCount === 0 ? 'all visible' : visibleCount.toString() + ' visible');
  }

  if (hiddenCount > 0) {
    parts.push(countLabel(hiddenCount, 'hidden'));
  }

  if (maskCount > 0) {
    parts.push(countLabel(maskCount, 'mask', 'masks'));
  }

  if (effectCount > 0) {
    parts.push(countLabel(effectCount, 'effect'));
  }

  if (styleCount > 0) {
    parts.push(countLabel(styleCount, 'style'));
  }

  return parts.join(' · ');
}

export type ProjectCollectionSaveStatus = {
  readonly projectName: string;
} & ({ readonly state: 'saved' | 'unsaved' | 'saving' } | { readonly state: 'failed' | 'detached'; readonly reason: string });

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
    return savedProjectName ? 'Unsaved changes' : 'Unsaved document';
  }

  if (!savedProjectName) return 'No unsaved changes';
  if (savedProjectDestination === 'on-disk') return 'Saved to disk';
  if (savedProjectDestination === 'downloaded') return 'Download requested';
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
    'Memory: ' + formatBytes(estimateDocumentMemoryBytes(document, history)),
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
): DocumentStatusMeta {
  const label = documentSaveStatusText(document, dirty, savedProjectName, savedProjectDestination, projectCollection);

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
          ? 'Asked the browser to download ' + savedProjectName + '; check that it arrived'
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
  const label = formatBytes(estimateDocumentMemoryBytes(document, history));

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

/** Whole number when within 0.05 of one, else one decimal (72.009 -> "72", 72.4 -> "72.4"). */
export function formatDpi(dpi: number): string {
  const rounded = Math.round(dpi);
  return Math.abs(dpi - rounded) < 0.05 ? rounded.toString() : dpi.toFixed(1);
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) {
    return '0 B';
  }

  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unitIndex = 0;

  // Round before choosing the unit so 1,048,500 bytes reads "1.0 MB", never "1024 KB".
  while (Math.round(value) >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return `${value >= 10 || unitIndex === 0 ? Math.round(value).toString() : value.toFixed(1)} ${units[unitIndex]}`;
}
