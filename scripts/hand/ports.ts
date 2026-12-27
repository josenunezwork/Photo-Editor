import { fadeOut, takeLeftovers } from '@/lib/fill/leftovers';
import { fillTexture } from '@/lib/fill/textureFill';
import type { HandPorts } from '@/lib/hand/play';
import { refineHairMask } from '@/lib/selection/hairBand';
import { findFold } from '@/tools/paint/healShade';

/** The fill, hair refiner and fold finder for a program without a window: the same code, run right here. */
export const ports: HandPorts = {
  fill: async (pixels, state, width, height, _signal, thing) => {
    const image = { width, height, data: pixels }, shown = thing ? takeLeftovers(image, state, thing) : null, filled = fillTexture(image, state);
    if (filled && shown) fadeOut(image, filled, shown);
    return filled;
  },
  hair: async (mask, width, height, photo, strokes) => refineHairMask(mask, width, height, photo, strokes),
  fold: async (photo, way, radius) => findFold(photo, way, radius),
};
