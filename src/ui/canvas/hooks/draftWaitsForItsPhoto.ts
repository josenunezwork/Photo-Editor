import type { CanvasInteraction } from './interactionTypes';

/**
 * Whether an open draft waits while another photo is on the canvas: `useCropPutAway` and `usePenPutAway` keep a crop
 * box and a Pen path nobody holds, and bring them back with their photo.
 */
export function draftWaitsForItsPhoto(live: CanvasInteraction): boolean {
  if (live?.type === 'pen') return !live.drag;
  return live?.type === 'crop' && !live.drag && !live.turn && !live.turning && !live.horizon && !live.applying;
}
