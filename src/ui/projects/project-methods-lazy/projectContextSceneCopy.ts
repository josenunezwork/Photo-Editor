/**
 * A short sentence under a held photo that says what the device measured about its backdrop and light, when that
 * plausibly explains a cutout or outline hold. Pure and fixed: it describes the measurement, never the product.
 */
import type { ContextHoldReason, PhotoSceneV1 } from '@/lib/automation/project/context/contextTypes';

/** Cutout and outline reasons where the backdrop or the light can make the edge hard to find. Nothing else gets a line. */
export const SCENE_LINE_REASONS: ReadonlySet<ContextHoldReason> = new Set<ContextHoldReason>([
  'not-separated', 'low-contrast', 'matte-confidence-too-low', 'edge-disagreement', 'model-unsure', 'split-subject',
]);

export const PROJECT_CONTEXT_SCENE_COPY = {
  textured: 'The backdrop here is patterned, which makes the outline hard to find. A plain backdrop usually avoids this.',
  plainColour: 'The product is close in colour to its backdrop.',
  plainLight: 'The product is close in tone to its light backdrop.',
  plainDark: 'The product is close in tone to its dark backdrop.',
  dim: 'The photo is dark, which makes the outline hard to find.',
  bright: 'The photo is very bright, which makes the outline hard to find.',
} as const;

const C = PROJECT_CONTEXT_SCENE_COPY;

/** The one scene sentence for a held photo, or null when the scene does not explain this reason. Backdrop wins over light. */
export function sceneHoldLine(reason: ContextHoldReason, scene: PhotoSceneV1): string | null {
  if (!SCENE_LINE_REASONS.has(reason)) return null;
  if (scene.backdrop === 'textured') return C.textured;
  if (reason === 'low-contrast') {
    if (scene.backdrop === 'plain-colour') return C.plainColour;
    if (scene.backdrop === 'plain-light') return C.plainLight;
    if (scene.backdrop === 'plain-dark') return C.plainDark;
  }
  if (scene.lighting === 'dim') return C.dim;
  if (scene.lighting === 'bright') return C.bright;
  return null;
}
