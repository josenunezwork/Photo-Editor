import { parseCubeLut3D } from '@/lib/pixelOps/lutCube';
import { createLutAsset, type LutAsset } from '@/model/LutAsset';

/**
 * Human-gesture-only local `.cube` intake. This module deliberately owns no
 * editor state, transport, or file picker authority: its caller supplies the
 * selected File and decides whether an admitted asset can be attached.
 */
export async function importLocalLutAsset(file: File, id: string): Promise<LutAsset> {
  const cube = parseCubeLut3D(await file.text());
  return createLutAsset(id, cube);
}
