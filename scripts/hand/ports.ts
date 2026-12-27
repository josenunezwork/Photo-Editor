import { fillTexture } from '@/lib/fill/textureFill';
import type { HandPorts } from '@/lib/hand/play';
import { findTraces } from '@/lib/hand/traces';
import { refineHairMask } from '@/lib/selection/hairBand';
import { findFold } from '@/tools/paint/healShade';

/** The fill, hair refiner and fold finder for a program without a window: the same code, run right here. */
export const ports: HandPorts = {
  fill: async (pixels, state, width, height) => fillTexture({ width, height, data: pixels }, state),
  hair: async (mask, width, height, photo, strokes) => refineHairMask(mask, width, height, photo, strokes),
  traces: async (photo, patch, scale) => findTraces(photo, patch, scale),
  fold: async (photo, way, radius) => findFold(photo, way, radius),
};
