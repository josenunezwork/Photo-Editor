import { fillTexture } from '@/lib/fill/textureFill';
import type { HandPorts } from '@/lib/hand/play';

/** The fill for a program without a window: the same code, run right here. */
export const ports: HandPorts = { fill: async (pixels, state, width, height) => fillTexture({ width, height, data: pixels }, state) };
