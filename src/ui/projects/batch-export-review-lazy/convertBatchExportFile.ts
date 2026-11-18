import {
  decodeBlobToImageData,
  encodePixelsToBlob,
  exportMimeType,
  type PixelBuffer,
} from '@/lib/export/encode';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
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

import { projectEditExportFile } from '@/ui/projects/projectEditExport';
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

export interface DetailedConfiguredExportPhoto {
  readonly file: File;
  readonly width: number;
  readonly height: number;
}

/**
 * Resolves and encodes one project photo according to the reviewed batch export
 * settings, returning the output File alongside its actual pixel dimensions.
 * Straight-alpha PNG snapshots and session readbacks bypass 2D canvas decoding
 * so transparent pixels never premultiply on export.
 */
export async function exportConfiguredProjectPhotoDetailed(
  projectId: string,
  ref: LibraryDocumentRef,
  fileName: string,
  settings: BatchExportSettings,
  actions: CanvasActions,
  resolveOriginalFile: (ref: LibraryDocumentRef) => Promise<File | null>,
): Promise<DetailedConfiguredExportPhoto | null> {
  const targetLongEdge = resolveBatchExportLongEdgePx(settings);
  const tabs = useDocumentTabsStore.getState();
  const hasOpenSession =
    settings.sourceChoice === 'edited'
    && projectEditorSession(projectId, ref.id, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document) !== null;

  let pixels: PixelBuffer | null = null;

  if (!hasOpenSession && settings.sourceChoice === 'edited' && ref.source.kind === 'snapshot') {
    if (targetLongEdge !== null) {
      const fitted = await loadProjectDocumentFittedComposite(ref.source.tileDocumentId, targetLongEdge);
      pixels = fitted?.pixels ?? null;
    } else {
      pixels = await loadProjectDocumentComposite(ref.source.tileDocumentId);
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
    if (
      targetLongEdge === null
      && settings.format === 'png'
      && (sourceFile.type === 'image/png' || /\.png$/i.test(sourceFile.name))
    ) {
      const measured = await probeImageDimensionsFast(sourceFile);
      if (measured) {
        return {
          file: new File([sourceFile], fileName, { type: 'image/png' }),
          width: measured.width,
          height: measured.height,
        };
      }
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
  return {
    file: new File([encoded], fileName, { type: exportMimeType(settings.format) }),
    width: pixels.width,
    height: pixels.height,
  };
}

export async function exportConfiguredProjectPhoto(
  projectId: string,
  ref: LibraryDocumentRef,
  fileName: string,
  settings: BatchExportSettings,
  actions: CanvasActions,
  resolveOriginalFile: (ref: LibraryDocumentRef) => Promise<File | null>,
): Promise<File | null> {
  const detailed = await exportConfiguredProjectPhotoDetailed(
    projectId,
    ref,
    fileName,
    settings,
    actions,
    resolveOriginalFile,
  );
  return detailed?.file ?? null;
}
