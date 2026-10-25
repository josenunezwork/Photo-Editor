import { decodeBlobToImageData } from '@/lib/export/encode';
import { canDecodePngWithoutColorConversion, decodePngPixels } from '@/lib/image/pngDecoder';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageAssetRole } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels, generalImageByteLength } from '@/lib/automation/generalImage/pixels';

function assetId(role: GeneralImageAssetRole): string {
  if (role === 'source') return 'source';
  return `${role}-${crypto.randomUUID()}`;
}
const MAX_FILE_BYTES = 32 * 1024 * 1024;

/** File decoding ends at bounded inert RGBA bytes; it never creates canvas authority. */
export async function readGeneralImageAsset(file: File, role: GeneralImageAssetRole): Promise<GeneralImageAsset | null> {
  if (!file.type.startsWith('image/') || file.size > MAX_FILE_BYTES) return null;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length >= 24 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) {
      const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (generalImageByteLength(header.getUint32(16), header.getUint32(20)) === null) return null;
    }
    const image = canDecodePngWithoutColorConversion(bytes)
      ? await decodePngPixels(bytes)
      : await decodeBlobToImageData(file);
    if (generalImageByteLength(image.width, image.height) === null || image.width * image.height > GENERAL_IMAGE_LIMITS.maxPixels) return null;
    const pixels = encodeGeneralImagePixels(image.width, image.height, new Uint8Array(image.data));
    return pixels ? { ...pixels, id: assetId(role), name: file.name, role } : null;
  } catch { return null; }
}
