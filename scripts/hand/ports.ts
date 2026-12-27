import { fillTexture } from '@/lib/fill/textureFill';
import { renderNaturalTintPatch } from '@/lib/hand/naturalTint';
import type { HandPorts } from '@/lib/hand/play';

/** The fill and the natural colors for a program without a window: the same code, run right here. */
export const ports: HandPorts = {
  fill: async (pixels, state, width, height) => fillTexture({ width, height, data: pixels }, state),
  natural: async (photo, cover, options) => renderNaturalTintPatch(photo, cover, options),
};
