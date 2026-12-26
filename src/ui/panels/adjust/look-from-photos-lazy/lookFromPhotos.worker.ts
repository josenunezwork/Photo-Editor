import { measureLookSample } from '@/lib/effect/lookFromPhotos/lookSampleMeasure';
import type { LookSampleProfile, LookSampleRaster } from '@/lib/effect/lookFromPhotos/lookSampleTypes';

/** The longer side of the small picture that light and color are read from. */
const READ_SIZE = 256;
const THUMB_SIZE = 80;
/** A photo made small has lost its grain, so grain is read from pieces at full size, three rows of three. */
const PIECE_SIZE = 64;
const PIECES_ACROSS = 3;
/** A photo no longer than this is hardly made smaller, so the small picture serves for the grain too. */
const SMALL_PHOTO = 320;

export interface LookSampleReading {
  readonly profile: LookSampleProfile;
  readonly thumb: Blob;
}

/** A part of the source on a canvas of its own, in the size given. */
function drawPart(source: ImageBitmap | OffscreenCanvas, x: number, y: number, w: number, h: number, width = w, height = h) {
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('No canvas to read a sample photo on.');
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, x, y, w, h, 0, 0, width, height);
  return context;
}

function rasterOf(context: OffscreenCanvasRenderingContext2D): LookSampleRaster {
  return context.getImageData(0, 0, context.canvas.width, context.canvas.height);
}

function readPieces(photo: ImageBitmap): LookSampleRaster[] {
  const width = Math.min(PIECE_SIZE, photo.width);
  const height = Math.min(PIECE_SIZE, photo.height);
  const startOf = (place: number, room: number) => Math.floor(((place + 0.5) / PIECES_ACROSS) * room);
  return Array.from({ length: PIECES_ACROSS ** 2 }, (_, i) => rasterOf(drawPart(
    photo,
    startOf(i % PIECES_ACROSS, photo.width - width),
    startOf(Math.floor(i / PIECES_ACROSS), photo.height - height),
    width,
    height,
  )));
}

async function readSample(file: Blob): Promise<LookSampleReading> {
  const photo = await createImageBitmap(file);
  try {
    const longer = Math.max(photo.width, photo.height);
    const scale = Math.min(1, READ_SIZE / longer);
    const small = drawPart(photo, 0, 0, photo.width, photo.height, Math.max(1, Math.round(photo.width * scale)), Math.max(1, Math.round(photo.height * scale)));
    const raster = rasterOf(small);
    const side = Math.min(raster.width, raster.height);
    const thumb = drawPart(small.canvas, Math.floor((raster.width - side) / 2), Math.floor((raster.height - side) / 2), side, side, THUMB_SIZE, THUMB_SIZE);
    return {
      profile: measureLookSample(raster, longer <= SMALL_PHOTO ? [raster] : readPieces(photo)),
      thumb: await thumb.canvas.convertToBlob(),
    };
  } finally {
    photo.close();
  }
}

/** Answers each photo with its reading, or null when it cannot be read. */
self.onmessage = async ({ data }: MessageEvent<Blob>) => {
  self.postMessage(await readSample(data).catch(() => null));
};
