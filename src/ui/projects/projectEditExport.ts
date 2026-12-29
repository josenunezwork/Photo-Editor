import { aiMarkChoice, pngWithAiMark } from '@/lib/layer/aiMark';
import { photoReplacementEpoch } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentFolderSource, LibraryDocumentHandleSource, LibraryDocumentRef } from '@/lib/library/types';
import type { EncodeOptions, ExportFormat, PixelBuffer } from '@/lib/export/exportFormats';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { projectEditorSession, projectSessionHasUnsavedEdit } from './projectEditorSession';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';

type CleanLinkedFormat = Extract<ExportFormat, 'jpeg' | 'png' | 'webp' | 'tiff' | 'bmp'>;

const CLEAN_EXPORT_QUALITY = 0.92;
const STRIPPABLE_SOURCE_EXTENSION = /\.(?:png|jpe?g|webp|avif|tiff?|bmp|pdf|heic|heif|gif|svg|psd|xcf|gimpshop|dng|cr2|cr3|nef|arw|orf|rw2|raf|pef|srw)$/i;

export interface ProjectEditExportOptions {
  /**
   * Return the untouched linked file bytes without re-encoding from pixels.
   * Only callers whose explicit choice names an untouched original and tells the person
   * that place and camera details stay in the file may pass true.
   */
  readonly includeUntouchedOriginal?: boolean;
}

function isPngSignature(bytes: Uint8Array): boolean {
  return bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
}

function isJpegSignature(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function isWebpSignature(bytes: Uint8Array): boolean {
  return bytes.length >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
}

function isTiffMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && (bytes[2] === 0x2a || bytes[2] === 0x2b) && bytes[3] === 0x00)
    || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && (bytes[3] === 0x2a || bytes[3] === 0x2b))
  );
}

function cleanLinkedFormat(signature: Uint8Array, file: File): CleanLinkedFormat {
  if (isJpegSignature(signature)) return 'jpeg';
  if (isPngSignature(signature)) return 'png';
  if (isWebpSignature(signature)) return 'webp';
  if (signature.length >= 2 && signature[0] === 0x42 && signature[1] === 0x4d) return 'bmp';
  const type = file.type.toLowerCase();
  if (isTiffMagic(signature) && (type === 'image/tiff' || /\.tiff?$/i.test(file.name))) return 'tiff';
  if (type === 'image/jpeg') return 'jpeg';
  if (type === 'image/webp') return 'webp';
  if (type === 'image/tiff') return 'tiff';
  if (type === 'image/bmp') return 'bmp';
  return 'png';
}

function cleanExportFileName(sourceName: string, extension: string): string {
  const stem = sourceName.trim().replace(STRIPPABLE_SOURCE_EXTENSION, '') || 'Untitled';
  return `${stem}.${extension}`;
}

/**
 * Re-encodes a linked project file from pixels so location, camera, owner, date,
 * and every other source metadata block leave under the same rule as every other export.
 * Loaded lazily so single-photo export adds no codec or decoder edges to start-up.
 */
async function stripLinkedExportMetadata(file: File): Promise<File> {
  const signature = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const format = cleanLinkedFormat(signature, file);
  const [{ encodePixelsToBlob, exportExtension, exportMimeType, decodeBlobToImageData }] = await Promise.all([
    import('@/lib/export/exportFormats'),
  ]);
  const outputName = cleanExportFileName(file.name, exportExtension(format));
  const markAi = aiMarkChoice.getState().on;

  let pixels: PixelBuffer | null = null;
  let aiMade: EncodeOptions['aiMade'];
  let sourceBytes: Uint8Array | null = null;

  if (isPngSignature(signature)) {
    const [{ canDecodePngWithoutColorConversion, decodePngPixels }, { readFileAiMark }, { inspectPlainPngBytes }, { MAX_IMAGE_DATA_DIMENSION }] = await Promise.all([
      import('@/lib/image/pngDecoder'),
      import('@/lib/export/fileAiMark'),
      import('@/lib/image/plainPng'),
      import('@/lib/dimensions'),
    ]);
    sourceBytes = new Uint8Array(await file.arrayBuffer());
    if (markAi) aiMade = readFileAiMark(sourceBytes);
    if (canDecodePngWithoutColorConversion(sourceBytes)) {
      // Only a structurally plain PNG (IHDR/PLTE/tRNS/IDAT/IEND) is guaranteed free of EXIF, text, and profiles.
      if (!aiMade && inspectPlainPngBytes(sourceBytes, { maxBytes: file.size, maxDimension: MAX_IMAGE_DATA_DIMENSION })) {
        return new File([file], outputName, { type: 'image/png' });
      }
      pixels = await decodePngPixels(sourceBytes);
    }
  } else if (isJpegSignature(signature)) {
    const [{ readBlobAiMark }, { jpegFileWithXmpOrientation }] = await Promise.all([
      import('@/lib/export/blobAiMark'),
      import('@/lib/image/jpegXmpOrientation'),
    ]);
    if (markAi) aiMade = await readBlobAiMark(file);
    const oriented = await jpegFileWithXmpOrientation(file);
    const { width, height, data } = await decodeBlobToImageData(oriented, { colorSpaceConversion: 'default' });
    pixels = { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  }

  if (!pixels) {
    let bitmap: ImageBitmap | null = null;
    let bitmapError: unknown = null;
    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file, {
          colorSpaceConversion: 'default',
          imageOrientation: 'from-image',
          premultiplyAlpha: 'none',
        });
      } catch (error) {
        bitmapError = error;
      }
    }
    if (bitmap) {
      try {
        const [{ extractColorProfileFromBytes }, { readFileAiMark }] = await Promise.all([
          import('@/lib/image/colorProfile'),
          import('@/lib/export/fileAiMark'),
        ]);
        const bytes = sourceBytes ?? new Uint8Array(await file.arrayBuffer());
        if (markAi && aiMade === undefined) aiMade = readFileAiMark(bytes);
        const { summary } = extractColorProfileFromBytes(bytes);
        if (summary.source !== 'embedded' || /\bsRGB\b/i.test(summary.name)) {
          const { readExportBitmapPixels } = await import('@/engine/readExportBitmapPixels');
          pixels = readExportBitmapPixels(bitmap);
        } else {
          const { readSrgbExportBitmapPixels } = await import('@/lib/image/readSrgbExportBitmapPixels');
          pixels = readSrgbExportBitmapPixels(bitmap);
        }
      } finally {
        bitmap.close();
      }
    } else {
      const [{ readLinkedLayeredFileComposite }, { readProjectFileAiMark }] = await Promise.all([
        import('@/lib/library/bulkIngest'),
        import('@/lib/library/projectFileAiMark'),
      ]);
      const composite = await readLinkedLayeredFileComposite(file);
      if (composite === undefined) throw bitmapError ?? new Error(COPY.changed);
      if (composite === null) throw new Error(COPY.changed);
      pixels = composite;
      if (markAi && aiMade === undefined) aiMade = await readProjectFileAiMark(file);
    }
  }

  const needsMatte = format === 'jpeg' || format === 'bmp';
  const encoded = await encodePixelsToBlob(
    pixels,
    {
      format,
      metadataPolicy: 'strip-all',
      ...(format === 'jpeg' || format === 'webp' ? { quality: CLEAN_EXPORT_QUALITY } : {}),
      ...(needsMatte ? { matte: [255, 255, 255], flattenAlpha: true } : {}),
      ...(aiMade ? { aiMade } : {}),
    },
    true,
  );
  return new File([encoded], outputName, { type: exportMimeType(format) });
}

export async function readProjectExportOriginal(handle: FileSystemFileHandle): Promise<File> {
  const read = await readLinkedFile({ kind: 'handle', handle }, { prompt: true });
  if (read.ok) return read.file;
  if (read.reason === 'denied') throw new Error(COPY.exportReadDenied);
  throw 'error' in read ? read.error : new Error(COPY.exportReadDenied);
}

/** The file Export "Originals" reads: a browser file handle or a desktop folder-grant file. */
export type ProjectExportOriginalSource = LibraryDocumentHandleSource | LibraryDocumentFolderSource;

/**
 * The current linked source (handle or folder file), else the retained `originalHandle` or `originalFolder` while the photo was
 * never replaced (epoch 0). A ref holding both retained links reads the handle, as before.
 */
export function projectExportOriginalSource(ref: LibraryDocumentRef): ProjectExportOriginalSource | undefined {
  if (ref.source.kind === 'handle' || ref.source.kind === 'folder') return ref.source;
  if (photoReplacementEpoch(ref) !== 0) return undefined;
  if (ref.originalHandle) return { kind: 'handle', handle: ref.originalHandle };
  return ref.originalFolder ? { kind: 'folder', grantId: ref.originalFolder.grantId, path: ref.originalFolder.path } : undefined;
}

/**
 * Reads an Export "Originals" source. A handle reads exactly as `readProjectExportOriginal`.
 * A folder file the shell refused or whose grant is gone raises the same copy as a denied
 * handle; a file gone from its folder rejects with the reader's DOMException.
 */
export async function readProjectExportOriginalSource(source: ProjectExportOriginalSource): Promise<File> {
  if (source.kind === 'handle') return readProjectExportOriginal(source.handle);
  const read = await readLinkedFile(source, { prompt: true });
  if (read.ok) return read.file;
  if (read.reason === 'missing') throw read.error;
  throw new Error(COPY.exportReadDenied);
}

/**
 * True when a project photo has both an exportable original and a distinct
 * edited appearance: an active retained original file, or an unsaved edit in an
 * open tab. A replaced photo's retained `originalHandle` or `originalFolder` points
 * at the pre-replace file, so Export "Originals" uses the current head's source
 * instead of that superseded handle.
 */
export function projectDocumentHasEdits(
  ref: LibraryDocumentRef,
  session: ReturnType<typeof projectEditorSession> | null = null,
): boolean {
  const hasActiveOriginal = Boolean(ref.originalHandle || ref.originalFolder) && photoReplacementEpoch(ref) === 0;
  return hasActiveOriginal || (session !== null && projectSessionHasUnsavedEdit(ref, session));
}

export async function projectEditExportFile(
  projectId: string,
  ref: LibraryDocumentRef,
  choice: 'edited' | 'originals',
  actions: CanvasActions,
  original: (ref: LibraryDocumentRef) => Promise<File | null>,
  options?: ProjectEditExportOptions,
): Promise<File | null> {
  if (choice === 'originals') {
    const source = projectExportOriginalSource(ref);
    if (!source) return original(ref);
    const file = await readProjectExportOriginalSource(source);
    return options?.includeUntouchedOriginal === true ? file : stripLinkedExportMetadata(file);
  }
  const tabs = useDocumentTabsStore.getState();
  const session = projectEditorSession(projectId, ref.id, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document);
  if (!session) {
    const file = await original(ref);
    if (!file) return null;
    const isLinked = ref.source.kind === 'handle' || ref.source.kind === 'folder';
    return isLinked ? stripLinkedExportMetadata(file) : file;
  }
  try {
    await actions.switchDocumentTab(session.tabId);
    if (useEditorStore.getState().document !== session.document) throw new Error(COPY.changed);
    const document = session.document;
    const snapshot = await actions.snapshotComposite({ documentId: document.id, expectedDocument: document, expectedRevision: document.revision,
      includeDataUrl: false, maxEdge: Math.max(document.width, document.height) });
    if (!snapshot || snapshot.width !== document.width || snapshot.height !== document.height) throw new Error(COPY.changed);
    return new File([await pngWithAiMark(snapshot.blob, document)], `${ref.title.replace(/\.[^.]+$/, '')}-edited.png`, { type: 'image/png' });
  } finally {
    if (tabs.activeTabId && useDocumentTabsStore.getState().tabs.some(tab => tab.id === tabs.activeTabId)) await actions.switchDocumentTab(tabs.activeTabId);
  }
}
