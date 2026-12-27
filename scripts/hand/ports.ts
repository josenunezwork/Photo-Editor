import { fillTexture } from '@/lib/fill/textureFill';
import { matchLight } from '@/lib/hand/matchLight';
import { renderNaturalTintPatch } from '@/lib/hand/naturalTint';
import type { HandPorts } from '@/lib/hand/play';
import { playPush } from '@/lib/hand/playPush';
import { findTraces } from '@/lib/hand/traces';
import { refineHairMask } from '@/lib/selection/hairBand';
import { exact } from './exact';
import { findFold } from '@/tools/paint/healShade';

/** The fill, natural colors, hair refiner and fold finder for a program without a window: the same code, run right here. */
export const ports: HandPorts = {
  fill: async (pixels, state, width, height) => fillTexture({ width, height, data: pixels }, state),
  natural: async (photo, cover, options) => renderNaturalTintPatch(photo, cover, options),
  match: async (photo, strokes, options) => matchLight(photo, strokes, options),
  hair: async (mask, width, height, photo, strokes) => refineHairMask(mask, width, height, photo, strokes),
  traces: async (photo, patch) => findTraces(photo, patch, 1),
  fold: async (photo, way, radius) => findFold(photo, way, radius),
  push: async (photo, stroke, scale) => playPush({ photo, stroke, scale }),
  exact,
};
