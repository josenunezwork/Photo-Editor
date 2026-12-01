import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { isValidGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';

export async function generalImageWorkingPixelDigest(pixels: GeneralImagePixels): Promise<string | null> {
  if (!isValidGeneralImagePixels(pixels)) return null;
  try { return await digestGeneralImagePixels(pixels); } catch { return null; }
}
