import { decodeBlobToImageData } from '@/lib/export/encode';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageAssetRole } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels, generalImageByteLength } from '@/lib/automation/generalImage/pixels';

function assetId(role: GeneralImageAssetRole): string {
  if (role === 'source') return 'source';
  return `${role}-${crypto.randomUUID()}`;
}

/** File decoding ends at bounded inert RGBA bytes; it never creates canvas authority. */
export async function readGeneralImageAsset(file: File, role: GeneralImageAssetRole): Promise<GeneralImageAsset | null> {
  if (!file.type.startsWith('image/')) return null;
  try {
    const image = await decodeBlobToImageData(file);
    if (generalImageByteLength(image.width, image.height) === null || image.width * image.height > GENERAL_IMAGE_LIMITS.maxPixels) return null;
    const pixels = encodeGeneralImagePixels(image.width, image.height, new Uint8Array(image.data));
    return pixels ? { ...pixels, id: assetId(role), name: file.name, role } : null;
  } catch { return null; }
}
