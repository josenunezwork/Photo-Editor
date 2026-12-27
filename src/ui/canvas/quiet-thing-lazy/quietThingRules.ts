import { reachesSides } from '@/ui/canvas/put-behind-lazy/thingInPicture';

/** Long side of the small copy of the photo that a thing and its surroundings are measured in. */
export const QUIET_SAMPLE_EDGE = 1024;

/** The wall or the floor is what things are made quiet by, not a thing. */
export function isSurroundings(thing: Float32Array, width: number, height: number): boolean {
  return thing.reduce((sum, v) => sum + (v >= 0.5 ? 1 : 0), 0) > thing.length * 0.25 && reachesSides(thing, width, height, 2);
}
