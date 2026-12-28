import { readStraightenIntentV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { readPerspectiveStraightenRequest, readsPerspectiveFaceGeometry } from '@/lib/automation/generalImage/perspectiveStraightenRequest';

/**
 * Whether Ask counts a perspective reading as served on the device. A face-geometry request ("make the front face
 * rectangular") over a marked area goes to the engine instead: the area names which face, and only the planner can
 * square it up. Without an area the value is the reader's own.
 */
export function askPerspectiveServedOnDevice(text: string, hasArea: boolean): boolean {
  const reading = readPerspectiveStraightenRequest(text);
  if (reading === null) return false;
  return !(hasArea && reading === 'unsupported-scope' && readsPerspectiveFaceGeometry(text));
}

/**
 * Perspective requests that still go to the local-frame card or the image engine. Single-clause `'crop'` vertical
 * straightening that Ask's own auto-level (`readStraightenIntentV1`) handles stays on Ask so Crop Auto's turn-and-tip
 * runs in every build; full-view, compound, face-shape, unsupported-scope and other perspective requests keep theirs.
 */
export function perspectiveRequestForCardOrEngine(text: string): ReturnType<typeof readPerspectiveStraightenRequest> {
  const reading = readPerspectiveStraightenRequest(text);
  return reading === 'crop' && readStraightenIntentV1(text)?.kind === 'auto' ? null : reading;
}
