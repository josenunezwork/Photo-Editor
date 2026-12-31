/**
 * The grounds that meet in a hole and the lines between them, as one step that a worker can answer: the lines themselves
 * hold functions and cannot be sent. `selectionFill.worker` holds all this code already, so clearing (askRoad/clearAway.ts) asks it there.
 */
import { holesOf } from './contentAwareFill';
import { smallCopy } from './edgeRays';
import { drawLines, partsOf, pathsOf } from './linesThrough';
import type { TextureFillImage } from './textureFill';

/** `own`: for each pixel the number of its ground, 0 where that is not known. `data` and `state`: the photo and the roles once the lines are in them, where that was asked for. */
export interface Grounds { readonly own: Uint8Array<ArrayBuffer>; readonly data?: Uint8ClampedArray<ArrayBuffer>; readonly state?: Uint8Array<ArrayBuffer> }
/** What is given stays as it is. Null: all is one ground, or the step could not be done, and the hole is filled as one. */
export interface GroundSteps {
  /** `into`: the roles that the lines are drawn into, where the hole is wider by now than in `roles`; null where only the grounds are asked for. */
  readonly grounds: (image: TextureFillImage, roles: Uint8Array, into: Uint8Array | null, signal: AbortSignal) => Promise<Grounds | null>;
  /** The smooth fill (smoothFill.ts). */
  readonly smooth: (image: TextureFillImage, roles: Uint8Array, signal: AbortSignal) => Promise<Uint8ClampedArray | null>;
}
export interface HasGroundSteps { readonly steps?: GroundSteps }
/** What the worker is asked, and what it answers; `failed` where it broke off. */
export interface GroundAsk { readonly kind: 'grounds'; readonly width: number; readonly height: number; readonly pixels: ArrayBuffer; readonly state: ArrayBuffer; readonly into: Uint8Array | null; readonly takesIdea?: undefined; readonly way?: undefined }
export interface GroundAnswer { readonly kind: 'grounds'; readonly found: Grounds | null }

/** A hole narrower than this has no room for a line to go wrong in. */
const NARROW = 24;

export function groundStep(image: TextureFillImage, roles: Uint8Array, into: Uint8Array | null): Grounds | null {
  const box = holesOf(roles, null, image.width).get(0);
  if (!box || Math.min(box.x1 - box.x0, box.y1 - box.y0) < NARROW) return null;
  // A border or a strip between the two has a second edge: all lines are drawn, whether another ground begins there or not.
  const small = smallCopy(image, roles, box), lines = pathsOf(image, into ?? roles, small).filter(({ leaves }) => !leaves), between = lines.filter(({ parts }) => parts);
  if (!between.length) return null;
  const own = partsOf(small, image.width, image.height, between);
  if (!into) return { own };
  // The lines are read from the photo as it was while they are drawn.
  const data = new Uint8ClampedArray(image.data), state = new Uint8Array(into);
  drawLines({ ...image, data }, state, lines);
  return { own, data, state };
}
