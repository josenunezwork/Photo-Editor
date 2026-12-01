import type { MatteExpr } from './layerProgramTypes';

export const FRAME_EXTENSION_PART = 'frame-extension';

export function isFrameExtensionMatte(matte: MatteExpr): boolean {
  return 'part' in matte && matte.part === FRAME_EXTENSION_PART;
}
