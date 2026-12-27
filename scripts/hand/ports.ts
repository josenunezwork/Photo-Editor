import { fillTexture } from '@/lib/fill/textureFill';
import { fadeOut, takeLeftovers } from '@/lib/fill/leftovers';
import type { HandPorts } from '@/lib/hand/play';

/** The fill for a program without a window: the same code, run right here. */
export const ports: HandPorts = {
  fill: async (pixels, state, width, height, _signal, thing) => {
    const image = { width, height, data: pixels }, shown = thing ? takeLeftovers(image, state, thing) : null, filled = fillTexture(image, state);
    if (filled && shown) fadeOut(image, filled, shown);
    return filled;
  },
};
