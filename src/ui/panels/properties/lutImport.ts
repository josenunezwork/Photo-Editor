import { CUBE_LUT_MAX_BYTES, parseCubeLut3D } from '@/lib/pixelOps/lutCube';
import { createLutAsset, type LutAsset } from '@/model/LutAsset';

/**
 * Human-gesture-only local `.cube` intake. This module deliberately owns no
 * editor state, transport, or file picker authority: its caller supplies the
 * selected File and decides whether an admitted asset can be attached.
 */
export async function importLocalLutAsset(file: File, id: string): Promise<LutAsset> {
  if (file.size > CUBE_LUT_MAX_BYTES) {
    throw new Error('LUT text is empty or exceeds the 2 MiB limit.');
  }
  const cube = parseCubeLut3D(await file.text());
  return createLutAsset(id, cube);
}
