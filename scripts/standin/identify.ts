/**
 * Which stand-in picture a model turn carries, read from the pixels the page actually sent: the turn's full source
 * preview (a PNG or JPEG data URL), decoded here and handed to the backdrop decoder in pictures.ts. Null when the turn
 * carries no source preview (previews are not shared) or the pixels are not a stand-in picture; the journal then
 * records null and the run's counts, which use `sent`, are unchanged.
 */
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { decodeStandInIndex } from './pictures';

const DATA_URL = /^data:image\/(png|jpeg);base64,(.+)$/;

function decodeDataUrl(dataUrl: string): { rgba: Uint8Array; width: number; height: number } | null {
  const match = DATA_URL.exec(dataUrl);
  if (!match) return null;
  const bytes = Buffer.from(match[2]!, 'base64');
  try {
    if (match[1] === 'png') {
      const png = PNG.sync.read(bytes);
      return { rgba: png.data, width: png.width, height: png.height };
    }
    const decoded = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
    return { rgba: decoded.data, width: decoded.width, height: decoded.height };
  } catch {
    return null;
  }
}

export function identifyStandinPicture(request: GeneralImageModelRequest): number | null {
  const preview = request.previews.find(item => item.role === 'source' && !item.crop);
  if (!preview) return null;
  const image = decodeDataUrl(preview.dataUrl);
  return image ? decodeStandInIndex(image.rgba, image.width, image.height) : null;
}
