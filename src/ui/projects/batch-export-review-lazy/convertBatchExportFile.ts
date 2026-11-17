import {
  decodeBlobToImageData,
  encodePixelsToBlob,
  exportMimeType,
  type PixelBuffer,
} from '@/lib/export/encode';
import {
  resolveBatchExportLongEdgePx,
  type BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import {
  downsamplePixelBuffer,
  loadProjectDocumentComposite,
  loadProjectDocumentFittedComposite,
} from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { projectEditExportFile, projectOriginalSnapshotTileId } from '@/ui/projects/projectEditExport';
import { projectEditorSession } from '@/ui/projects/projectEditorSession';

async function decodeFileToPixelBuffer(file: File): Promise<PixelBuffer> {
  if (file.type === 'image/png' || /\.png$/i.test(file.name)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // The PNG decoder lives in the first-use image-codecs chunk, never in install precache.
    const { decodeRgba8Png } = await import('@/lib/image/pngDecoder');
    const decoded = await decodeRgba8Png(bytes);
    return { width: decoded.width, height: decoded.height, data: decoded.data };
  }
  const imageData = await decodeBlobToImageData(file);
  return {
    width: imageData.width,
    height: imageData.height,
    data: new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength),
  };
}

/**
 * Resolves and encodes one project photo according to the reviewed batch export
 * settings. Straight-alpha PNG snapshots and session readbacks bypass 2D canvas
 * decoding so transparent pixels never premultiply on export.
 */
export async function exportConfiguredProjectPhoto(
  projectId: string,
  ref: LibraryDocumentRef,
  fileName: string,
  settings: BatchExportSettings,
  actions: CanvasActions,
  resolveOriginalFile: (ref: LibraryDocumentRef) => Promise<File | null>,
): Promise<File | null> {
  const targetLongEdge = resolveBatchExportLongEdgePx(settings);
  const tabs = useDocumentTabsStore.getState();
  const hasOpenSession =
    settings.sourceChoice === 'edited'
    && projectEditorSession(projectId, ref.id, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document) !== null;

  let pixels: PixelBuffer | null = null;

  const snapshotTileId =
    !hasOpenSession && ref.source.kind === 'snapshot'
      ? settings.sourceChoice === 'edited'
        ? ref.source.tileDocumentId
        : ref.originalHandle
          ? null
          : projectOriginalSnapshotTileId(ref)
      : null;

  if (snapshotTileId !== null) {
    if (targetLongEdge !== null) {
      const fitted = await loadProjectDocumentFittedComposite(snapshotTileId, targetLongEdge);
      pixels = fitted?.pixels ?? null;
    } else {
      pixels = await loadProjectDocumentComposite(snapshotTileId);
    }
  } else {
    const sourceFile = await projectEditExportFile(
      projectId,
      ref,
      settings.sourceChoice,
      actions,
      resolveOriginalFile,
    );
    if (!sourceFile) return null;
    if (targetLongEdge === null && settings.format === 'png' && sourceFile.type === 'image/png') {
      return new File([sourceFile], fileName, { type: 'image/png' });
    }
    const decoded = await decodeFileToPixelBuffer(sourceFile);
    pixels =
      targetLongEdge !== null && Math.max(decoded.width, decoded.height) > targetLongEdge
        ? downsamplePixelBuffer(decoded, targetLongEdge)
        : decoded;
  }

  if (!pixels) return null;

  const encoded = await encodePixelsToBlob(
    pixels,
    {
      format: settings.format,
      ...(settings.format === 'png' ? {} : { quality: settings.quality / 100 }),
    },
    true,
  );
  return new File([encoded], fileName, { type: exportMimeType(settings.format) });
}
