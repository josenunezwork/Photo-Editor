import type { AiMade } from '@/lib/aiMadeType';
import { encodePixelsToBlob, setWebpEncoder } from '@/lib/export/exportEncoders';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { readFileAiMark } from '@/lib/export/fileAiMark';
import { preloadExportResizeWasm, resizeExportPixels } from '@/lib/export/resize';
import { extractImageDensityFromBytes } from '@/lib/image/density';
import { sniffForeignImageFile } from '@/lib/image/foreignImageFormat';
import { jpegFileWithXmpOrientation } from '@/lib/image/jpegXmpOrientation';
import { isTiffSignature } from '@/lib/image/openableImageFile';
import { canDecodePngWithoutColorConversion, decodePngPixels } from '@/lib/image/pngDecoder';
import { readSrgbExportBitmapPixels } from '@/lib/image/readSrgbExportBitmapPixels';

import { cameraDataBytes, readCameraData, withCameraData } from './cameraData';
import { convertedSize, fitUnderLimit, type ConvertPlan } from './convertPhotosModel';

export interface ConvertRequest {
  readonly id: number;
  readonly file: File;
  /** Without one the photo comes back as it is, in a form a page can show. */
  readonly plan?: ConvertPlan;
}

export interface ConvertedPhoto {
  readonly file: Blob;
  readonly width: number;
  readonly height: number;
  readonly thumb: Blob;
  readonly aiMade: AiMade | undefined;
  /** The photo has see-through parts. */
  readonly transparent: boolean;
  /** Fewer pixels than asked for, so that it fits the size limit. */
  readonly shrunk: boolean;
  /** Larger than the limit all the same. */
  readonly over: boolean;
  readonly cameraDataLeftOut: boolean;
}

export type ConvertReply = { readonly id: number } & (
  | { readonly photo: ConvertedPhoto }
  | { readonly original: Blob }
  | { readonly error: string; readonly name?: string; readonly code?: string });

const THUMB_SIDE = 96;

/** Upright sRGB pixels, read the way the editor opens the same file. */
async function decodePhoto(file: File, bytes: Uint8Array): Promise<PixelBuffer> {
  if (await sniffForeignImageFile(file)) {
    const { decodeForeignImageToSrgbPixels } = await import('@/lib/image/foreignImageDecode');
    return decodeForeignImageToSrgbPixels(file);
  }
  if (isTiffSignature(bytes)) return (await import('@/lib/image/tiffDecoder')).decodeTiff(bytes);
  // Not through a canvas, which would round the color of half see-through pixels.
  if (canDecodePngWithoutColorConversion(bytes)) return decodePngPixels(bytes);
  const bitmap = await createImageBitmap(await jpegFileWithXmpOrientation(file), {
    colorSpaceConversion: 'default', imageOrientation: 'from-image', premultiplyAlpha: 'none',
  });
  try {
    return readSrgbExportBitmapPixels(bitmap);
  } finally {
    bitmap.close();
  }
}

function hasTransparency({ data }: PixelBuffer): boolean {
  for (let alpha = 3; alpha < data.length; alpha += 4) if (data[alpha]! < 255) return true;
  return false;
}

/** For the screen only: written quickly, and without a color profile. */
const asPng = (pixels: PixelBuffer) => encodePixelsToBlob(pixels, { format: 'png', quickPng: true, omitColorProfile: true });

async function convert(file: File, plan: ConvertPlan): Promise<ConvertedPhoto> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { format, maxBytes, quality } = plan;
  const found = plan.cameraData && format !== 'avif' ? readCameraData(bytes) : null;
  // Under a limit so small that this data would take most of it, the picture comes first.
  const carried = found instanceof Uint8Array && (maxBytes === undefined || cameraDataBytes(found) * 2 < maxBytes) ? found : null;
  const aiMade = plan.aiMark ? readFileAiMark(bytes) : undefined;
  const resolution = extractImageDensityFromBytes(bytes) ?? undefined;
  const photo = await decodePhoto(file, bytes);
  await preloadExportResizeWasm();

  const asked = convertedSize(photo.width, photo.height, plan);
  let sized = photo;
  const { made, width, height, over } = await fitUnderLimit({
    ...asked, quality,
    maxBytes: maxBytes === undefined ? undefined : maxBytes - (carried ? cameraDataBytes(carried) : 0),
    encode: async (toWidth, toHeight, at) => {
      if (sized.width !== toWidth || sized.height !== toHeight) sized = resizeExportPixels(photo, toWidth, toHeight);
      const blob = await encodePixelsToBlob(sized, { format, resolution, aiMade, ...(at === undefined ? {} : { quality: at / 100 }) });
      return { blob, bytes: blob.size };
    },
  });
  const thumb = convertedSize(photo.width, photo.height, { longEdge: THUMB_SIDE });
  return {
    file: carried && format !== 'avif' ? await withCameraData(made.blob, format, carried, width, height) : made.blob,
    width, height, aiMade, over,
    thumb: await asPng(resizeExportPixels(photo, thumb.width, thumb.height)),
    transparent: hasTransparency(photo),
    shrunk: width < asked.width || height < asked.height,
    cameraDataLeftOut: found !== null && !carried,
  };
}

async function original(file: File): Promise<Blob> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (!isTiffSignature(head) && !await sniffForeignImageFile(file)) return jpegFileWithXmpOrientation(file);
  return asPng(await decodePhoto(file, new Uint8Array(await file.arrayBuffer())));
}

async function reply({ file, plan }: ConvertRequest) {
  try {
    return plan ? { photo: await convert(file, plan) } : { original: await original(file) };
  } catch (error) {
    if (!(error instanceof Error)) return { error: 'The photo could not be read.' };
    // The page words the reason from these, as for a photo it opens.
    const { code } = error as { code?: unknown };
    return { error: error.message, name: error.name, ...(typeof code === 'string' ? { code } : {}) };
  }
}

// Safari's canvas writes no WebP.
setWebpEncoder(async (...pixels) => (await import('@/lib/export/webpEncode')).encodeWebp(...pixels));

self.onmessage = ({ data }: MessageEvent<ConvertRequest>) => {
  void reply(data).then((answer) => { self.postMessage({ id: data.id, ...answer } satisfies ConvertReply); });
};
