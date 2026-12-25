import type { PointShape } from '@/model/Selection';

import type { MagneticLassoInteraction } from './interactionTypes';

/** How far along the edge one anchor stands from the next, on screen. */
const SPACING_PX = 48;
/** The end of the path under the pointer, on screen: it still swings from edge to edge, so nothing is fixed there. */
const LOOSE_END_PX = 24;
/** Zoomed far in, 48 screen px is a few pixels of the photo: too short for the path to have found its edge. */
const LEAST_SPACING = 12;
/** How far the pointer travels after a point is taken back before anchors drop again, on screen. */
const RESUME_PX = 24;

export function magneticResumeDistance(zoom: number): number {
  return RESUME_PX / Math.max(0.01, zoom);
}

/** Fixes the settled part of the live path: an anchor every so often along it, the rest left live under the pointer. */
export function dropMagneticAnchors(draft: MagneticLassoInteraction, zoom: number): MagneticLassoInteraction {
  const scale = Math.max(0.01, zoom);
  const spacing = Math.max(SPACING_PX / scale, LEAST_SPACING);
  const path = draft.livePath;
  const along = [0];
  for (let index = 1; index < path.length; index += 1) {
    along.push(along[index - 1]! + Math.hypot(path[index]!.x - path[index - 1]!.x, path[index]!.y - path[index - 1]!.y));
  }
  const settled = (along.at(-1) ?? 0) - LOOSE_END_PX / scale;
  const anchors: PointShape[] = [];
  const segments: PointShape[][] = [];
  let from = 0;
  for (let index = 1; index < path.length && along[index]! <= settled; index += 1) {
    if (along[index]! - along[from]! < spacing) continue;
    segments.push(path.slice(from, index + 1));
    anchors.push(path[index]!);
    from = index;
  }
  return anchors.length === 0 ? draft : {
    ...draft,
    anchors: [...draft.anchors, ...anchors],
    segments: [...draft.segments, ...segments],
    livePath: path.slice(from),
  };
}

/** The draft with the edge still live under the pointer fixed too, so closing it selects the whole line on screen. A straight fallback line follows no edge and stays out. */
export function withMagneticEdgeShown(draft: MagneticLassoInteraction): MagneticLassoInteraction {
  const { anchors, livePath, livePathFallback, segments } = draft;
  const last = anchors.at(-1), start = livePath[0], end = livePath.at(-1);
  // A path solved from an anchor since taken back starts somewhere else.
  if (livePathFallback || livePath.length < 2 || !last || Math.hypot(start!.x - last.x, start!.y - last.y) > 1.5) return draft;
  return { ...draft, anchors: [...anchors, end!], segments: [...segments, livePath], livePath: [] };
}
