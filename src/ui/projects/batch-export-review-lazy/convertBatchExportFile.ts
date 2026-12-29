import { decodeBlobToImageData, encodePixelsToBlob, exportMimeType, type EncodeOptions, type PixelBuffer } from '@/lib/export/exportFormats';
import { encodeExactPngInWorker } from '@/lib/export/encoderWorker';
import { MAX_IMAGE_DATA_DIMENSION } from '@/lib/dimensions';
import { exportResizeDimensions } from '@/lib/export/exportOptions';
import { readBlobAiMark } from '@/lib/export/blobAiMark';
import { readFileAiMark } from '@/lib/export/fileAiMark';
import { PNG_SIGNATURE } from '@/lib/image/encodedDimensions';
import { sniffForeignImageFile } from '@/lib/image/foreignImageFormat';
import { jpegFileWithXmpOrientation } from '@/lib/image/jpegXmpOrientation';
import { inspectPlainPngBytes } from '@/lib/image/plainPng';
import { aiMarkChoice } from '@/lib/layer/aiMark';
import type { ProjectExportFence } from '@/lib/library/batchExport';
import { BatchExportRefusal } from '@/lib/library/batchExportCopy';
import { StorageFullError } from '@/lib/platform/storageFullCopy';
import {
  BATCH_EXPORT_FILE_KB_BYTES,
  normalizeBatchExportMaxFileKb,
  planBatchExportFileSize,
} from '@/lib/library/batchExportFileSize';
import {
  batchExportFileMetadata,
  batchExportFormatCarriesFileMetadata,
  normalizeBatchExportFileText,
  resolveBatchExportLongEdgePx,
  type BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import { REPLACED_FILE_ERROR } from '@/lib/library/linkedSource';
import { loadProjectDocumentComposite, projectDocumentAiMark } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { projectExportOriginalSource, readProjectExportOriginalSource } from '@/ui/projects/projectEditExport';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { plannedBatchExportOutput } from './batchExportDimensions';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';

async function decodeProjectPhoto(
  file: File, signature: Uint8Array, png: boolean, allowPngCopy: boolean,
): Promise<{ pixels: PixelBuffer; copyOriginal?: true; aiMade?: EncodeOptions['aiMade'] }> {
  let sourceBytes = null as Uint8Array | null;
  if (png) {
    const { canDecodePngWithoutColorConversion, decodePngPixels } = await import('@/lib/image/pngDecoder');
    sourceBytes = new Uint8Array(await file.arrayBuffer());
    const aiMade = readFileAiMark(sourceBytes);
    if (canDecodePngWithoutColorConversion(sourceBytes)) {
      const pixels = await decodePngPixels(sourceBytes);
      // Only the structurally plain PNG allowlist rules out source text,
      // profiles, and unknown ancillary chunks in the copied file.
      if (allowPngCopy && inspectPlainPngBytes(sourceBytes, { maxBytes: file.size, maxDimension: MAX_IMAGE_DATA_DIMENSION })) {
        return { pixels, copyOriginal: true, ...(aiMade ? { aiMade } : {}) };
      }
      return { pixels, ...(aiMade ? { aiMade } : {}) };
    }
  }
  if (signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff) {
    // JPEG is opaque, so an sRGB canvas can normalize its profile without losing straight alpha.
    // Browsers apply only Exif orientation; an XMP-only one is carried over as Exif first.
    const aiMade = await readBlobAiMark(file);
    const oriented = await jpegFileWithXmpOrientation(file);
    const { width, height, data } = await decodeBlobToImageData(oriented, { colorSpaceConversion: 'default' });
    return { pixels: { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }, ...(aiMade ? { aiMade } : {}) };
  }
  // The browser handles profiles, higher sample depths and EXIF. Sources without a wide-gamut
  // profile keep the WebGL2 readback so RGB beneath alpha 0 stays intact; a non-sRGB profile
  // normalizes through an explicit sRGB surface before sRGB-tagged encoding.
  let bitmap: ImageBitmap;
  try {
    // The browser would read this one, but sideways.
    if (await sniffForeignImageFile(file) === 'turned-webp') throw new Error('This WebP is stored turned.');
    bitmap = await createImageBitmap(file, {
      colorSpaceConversion: 'default',
      imageOrientation: 'from-image',
      premultiplyAlpha: 'none',
    });
  } catch (error) {
    const [{ readLinkedLayeredFileComposite }, { readProjectFileAiMark }] = await Promise.all([
      import('@/lib/library/bulkIngest'),
      import('@/lib/library/projectFileAiMark'),
    ]);
    const pixels = await readLinkedLayeredFileComposite(file);
    if (pixels === undefined) throw error;
    if (pixels === null) throw new BatchExportRefusal(COPY.linkedCompositeMissing);
    const aiMade = await readProjectFileAiMark(file);
    return { pixels, ...(aiMade ? { aiMade } : {}) };
  }
  try {
    const { extractColorProfileFromBytes } = await import('@/lib/image/colorProfile');
    const bytes = sourceBytes ?? new Uint8Array(await file.arrayBuffer());
    const aiMade = readFileAiMark(bytes);
    const { summary } = extractColorProfileFromBytes(bytes);
    // Only an embedded non-sRGB profile (Display P3, Adobe RGB, ...) needs the sRGB surface. Every other
    // source, including the sRGB-tagged PNGs the editor exports, keeps the exact straight-alpha readback.
    if (summary.source !== 'embedded' || /\bsRGB\b/i.test(summary.name)) {
      const { readExportBitmapPixels } = await import('@/engine/readExportBitmapPixels');
      return { pixels: readExportBitmapPixels(bitmap), ...(aiMade ? { aiMade } : {}) };
    }
    const { readSrgbExportBitmapPixels } = await import('@/lib/image/readSrgbExportBitmapPixels');
    return { pixels: readSrgbExportBitmapPixels(bitmap), ...(aiMade ? { aiMade } : {}) };
  } finally {
    bitmap.close();
  }
}

const FENCE_POLL_MS = 100;

/** The batch fence is polled, so an encode learns of Stop within one poll and frees its worker. */
function watchFence(current: ProjectExportFence): { readonly signal: AbortSignal; readonly stop: () => void } {
  const controller = new AbortController();
  let timer = null as ReturnType<typeof setTimeout> | null;
  let stopped = false;
  const check = async () => {
    timer = null;
    let live = false;
    try { live = await current(); } catch { live = false; }
    if (stopped) return;
    if (!live) controller.abort();
    else timer = setTimeout(() => { void check(); }, FENCE_POLL_MS);
  };
  timer = setTimeout(() => { void check(); }, FENCE_POLL_MS);
  return {
    signal: controller.signal,
    stop: () => {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}

/** A "keep each file under" cap this photo could not meet; the smallest file tried was exported. */
export interface OverFileSizeCap {
  readonly bytes: number;
  readonly capKb: number;
}

export interface DetailedConfiguredExportPhoto {
  readonly file: File;
  readonly width: number;
  readonly height: number;
  /** Set only when a file-size cap was asked for and missed. */
  readonly overFileSizeCap?: OverFileSizeCap;
}

/** The metadata writer's Description limit (EXPORT_METADATA_CHARACTER_LIMITS.description); a longer text is cut to it. */
export const MAX_BATCH_EXPORT_FILE_DESCRIPTION_LENGTH = 2_048;

/** A photo's Description for an output of this size, or undefined for none. */
export type BatchExportFileDescriber = (size: { readonly width: number; readonly height: number }) => string | undefined;

/**
 * Resolves and encodes one project photo according to the reviewed batch export
 * settings, returning the output File alongside its actual pixel dimensions.
 * Straight-alpha PNG snapshots bypass 2D canvas decoding
 * so transparent pixels never premultiply on export.
 */
export async function exportConfiguredProjectPhotoDetailed(
  ref: LibraryDocumentRef,
  fileName: string,
  settings: BatchExportSettings,
  resolveSavedFile: (ref: LibraryDocumentRef) => Promise<File | null>,
  current: ProjectExportFence = () => true,
  describe?: BatchExportFileDescriber,
  /** The picture a look's run drew, when this photo is still exactly that kept result. */
  readKeptPicture?: (ref: LibraryDocumentRef, current: ProjectExportFence) => Promise<PixelBuffer | null>,
): Promise<DetailedConfiguredExportPhoto | null> {
  if (!await current()) return null;
  const original = settings.sourceChoice === 'originals' ? projectExportOriginalSource(ref) : undefined;
  const fill = settings.backgroundColor;
  const matte: EncodeOptions['matte'] = fill !== undefined
    ? [Number.parseInt(fill.slice(1, 3), 16), Number.parseInt(fill.slice(3, 5), 16), Number.parseInt(fill.slice(5, 7), 16)]
    : settings.background === 'black' ? [0, 0, 0]
    : settings.background === 'white' ? [255, 255, 255] : undefined;
  // Only what the person typed: source metadata is never carried, and an empty field adds no option at all.
  const metadata = batchExportFileMetadata(settings);
  // The Description is rendered for each encode's own output size, so it matches the size the export list records.
  // WebP carries no metadata; without a describer every option is main's.
  const describeFor = describe && batchExportFormatCarriesFileMetadata(settings.format)
    ? (size: { readonly width: number; readonly height: number }) => {
      const raw = describe(size);
      return raw === undefined ? undefined : normalizeBatchExportFileText(raw, MAX_BATCH_EXPORT_FILE_DESCRIPTION_LENGTH);
    }
    : undefined;
  const metadataFor = (size: { readonly width: number; readonly height: number }) => {
    const description = describeFor?.(size);
    return description ? { ...metadata, description } : metadata;
  };

  let pixels: PixelBuffer | null = null;
  let aiMade: EncodeOptions['aiMade'];
  let keptPicture = null as PixelBuffer | null;

  // The reviewed project ref is the source witness. An open editor can contain edits or drafts outside that saved head.
  if (!original && ref.source.kind === 'snapshot') {
    keptPicture = await readKeptPicture?.(ref, current) ?? null;
    if (!await current()) return null;
    pixels = keptPicture ?? await loadProjectDocumentComposite(ref.source.tileDocumentId);
    aiMade = await projectDocumentAiMark(ref.source.tileDocumentId);
  } else {
    const sourceFile = await (original ? readProjectExportOriginalSource(original, ref) : resolveSavedFile(ref)).catch((error: unknown) => {
      if (error instanceof Error && ((original && error.message === PROJECT_LINKED_COPY.exportReadDenied) || error.name === REPLACED_FILE_ERROR)) {
        throw new BatchExportRefusal(error.message, { cause: error });
      }
      throw error;
    });
    if (!sourceFile || !await current()) return null;
    const signature = new Uint8Array(await sourceFile.slice(0, PNG_SIGNATURE.length).arrayBuffer());
    if (!await current()) return null;
    const png = PNG_SIGNATURE.every((byte, index) => signature[index] === byte);
    const allowPngCopy = resolveBatchExportLongEdgePx(settings) === null && settings.format === 'png' && !matte && !metadata && !settings.canvas;
    // Decoder text (IDAT, WASM traps) is not for the person; it stays on `cause` for logs.
    const decoded = await decodeProjectPhoto(sourceFile, signature, png, allowPngCopy).catch((error: unknown) => {
      if (error instanceof BatchExportRefusal || error instanceof StorageFullError) throw error;
      throw new BatchExportRefusal(COPY.couldNotDecode, { cause: error });
    });
    if (!await current()) return null;
    // A copied file carries no text, so a photo with a Description is encoded instead (its size is unchanged).
    if (decoded.copyOriginal && !describeFor?.(decoded.pixels)) {
      return {
        file: new File([sourceFile], fileName, { type: 'image/png' }),
        width: decoded.pixels.width,
        height: decoded.pixels.height,
      };
    }
    pixels = decoded.pixels;
    if (aiMarkChoice.getState().on && decoded.aiMade) aiMade = decoded.aiMade;
  }

  if (!pixels || !await current()) return null;

  // Nothing to add to the file: the command line's encoder and settings, so both write the same bytes.
  if (keptPicture && !matte && !aiMade && !metadataFor(keptPicture)) {
    const bytes = await encodeExactPngInWorker(keptPicture);
    if (!await current()) return null;
    return {
      file: new File([bytes as Uint8Array<ArrayBuffer>], fileName, { type: 'image/png' }), width: keptPicture.width, height: keptPicture.height,
    };
  }

  const planned = plannedBatchExportOutput(pixels.width, pixels.height, settings);
  const source = pixels;
  const capKb = settings.format === 'png' ? undefined : normalizeBatchExportMaxFileKb(settings.maxFileKb);
  const watch = watchFence(current);
  const encodeAt = (
    options: Pick<EncodeOptions, 'resize' | 'padToSquare' | 'padToCanvas'>, quality: number, size: { readonly width: number; readonly height: number },
  ) => {
    const fileMetadata = metadataFor(size);
    return encodePixelsToBlob(
      source,
      {
        format: settings.format,
        ...(options.resize ? { resize: options.resize } : {}),
        ...(options.padToSquare === undefined ? {} : { padToSquare: options.padToSquare }),
        ...(options.padToCanvas ? { padToCanvas: options.padToCanvas } : {}),
        ...(settings.format === 'png' ? {} : { quality: quality / 100 }),
        ...(matte ? { matte, flattenAlpha: true } : {}),
        ...(fileMetadata ? { metadata: fileMetadata } : {}),
        ...(aiMade ? { aiMade } : {}),
      },
      // A file-size cap may encode `source` several times; transferring its buffer on the first try detaches it.
      capKb === undefined,
      watch.signal,
    );
  };
  let encoded: Blob;
  let width = planned.width;
  let height = planned.height;
  let overFileSizeCap = null as OverFileSizeCap | null;
  try {
    if (capKb === undefined) {
      // No cap: main's one encode, with the same arguments.
      encoded = await encodeAt(planned, settings.quality, planned);
    } else {
      const plannedLong = Math.max(planned.width, planned.height);
      const exactSize = planned.padToCanvas !== undefined;
      const found = await planBatchExportFileSize({
        capBytes: capKb * BATCH_EXPORT_FILE_KB_BYTES,
        quality: settings.quality,
        // An exact size stays exact: a 1 px plan has no smaller size to try, so only the quality is lowered.
        width: exactSize ? 1 : planned.width,
        height: exactSize ? 1 : planned.height,
        encode: async ({ quality, longEdge }) => {
          const size = exactSize || longEdge === plannedLong
            ? planned
            : smallerOutput(source, longEdge, planned.padToSquare !== undefined, settings.enlargeToSquare === true);
          const blob = await encodeAt(size, quality, size);
          return { bytes: blob.size, result: { blob, width: size.width, height: size.height } };
        },
      });
      encoded = found.result.blob;
      width = found.result.width;
      height = found.result.height;
      if (!found.met) overFileSizeCap = { bytes: found.bytes, capKb };
    }
  } catch (error) {
    // Stop ended a queued or running encode; a changed source still reports its own reason.
    if (watch.signal.aborted && !await current()) return null;
    throw error;
  } finally {
    watch.stop();
  }
  if (!await current()) return null;
  return {
    file: new File([encoded], fileName, { type: exportMimeType(settings.format) }),
    width,
    height,
    ...(overFileSizeCap ? { overFileSizeCap } : {}),
  };
}

/** A size step's encoder options and output size: the long edge (or square side) shrunk, enlarged only for square when asked. */
function smallerOutput(
  pixels: Pick<PixelBuffer, 'width' | 'height'>, longEdge: number, square: boolean, enlarge = false,
): Pick<EncodeOptions, 'resize' | 'padToSquare'> & { width: number; height: number } {
  const sourceLong = Math.max(pixels.width, pixels.height);
  const resize: EncodeOptions['resize'] = sourceLong > longEdge || (square && enlarge && sourceLong < longEdge)
    ? { mode: 'long-edge', value: longEdge }
    : undefined;
  const fitted = resize ? exportResizeDimensions(pixels.width, pixels.height, resize) : pixels;
  return {
    ...(resize ? { resize } : {}),
    ...(square ? { padToSquare: longEdge, width: longEdge, height: longEdge } : { width: fitted.width, height: fitted.height }),
  };
}
