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
