import { fillTexture } from '@/lib/fill/textureFill';
import { refineHairMask } from '@/lib/selection/hairBand';
import { findFold } from '@/tools/paint/healShade';
import type { HandPorts } from '@/lib/hand/play';

/** The fill, hair refiner and fold finder for a program without a window: the same code, run right here. */
export const ports: HandPorts = {
  fill: async (pixels, state, width, height) => fillTexture({ width, height, data: pixels }, state),
  hair: async (mask, width, height, photo, strokes) => refineHairMask(mask, width, height, photo, strokes),
  fold: async (photo, way, radius) => findFold(photo, way, radius),
};
