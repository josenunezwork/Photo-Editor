/**
 * The one thing on an even ground, cut out for a place where a thing without ground belongs (variants.ts). Null when that cannot be done well:
 * better a variant that is named as not made than one with a torn edge.
 */
import type { Picture } from './pictures';
import { isScene, patches, things, type Thing } from './things';

/** Opaque from here on. */
const SOLID = 128;
/** The light a hard shadow leaves of its ground, and how evenly it takes from the three colors: in warm light a shadow is warmer, and never bluer. */
const DARKEST = 0.45, DARKEST_AT_FOOT = 0.25, LIGHTEST = 1.05, EVENLY = 0.07, WARMER = 0.22;
/** A shadow larger than this share of the thing, or things that are hardly another color than the ground, are not told apart surely. */
const MOST_SHADOW = 0.35, MOST_ALIKE = 0.3, BRIGHT = 1.35;
/** A shadow lies at the foot. What would go above this share of the height is a piece of the thing: more than so much of it, and nothing is cut. */
const FOOT = 0.6, MOST_ABOVE = 0.003;

/** The ground at the four corners of the photo. */
function groundColor({ data, height, width }: Picture): number[] {
  const side = Math.max(2, Math.round(Math.min(width, height) * 0.03)), sums = [0, 0, 0];
  for (const x0 of [0, width - side]) for (const y0 of [0, height - side]) for (let y = y0; y < y0 + side; y += 1) for (let x = x0; x < x0 + side; x += 1) for (let channel = 0; channel < 3; channel += 1) sums[channel]! += data[(y * width + x) * 4 + channel]!;
  return sums.map((sum) => Math.max(1, sum / (side * side * 4)));
}

/** All that is not `wall`, reached from the outside. */
function fromOutside(isWall: (at: number) => boolean, width: number, height: number): Uint8Array {
  const reached = new Uint8Array(width * height), next: number[] = [];
  const go = (x: number, y: number): void => { const at = y * width + x; if (x >= 0 && y >= 0 && x < width && y < height && !reached[at] && !isWall(at)) { reached[at] = 1; next.push(at); } };
  for (let x = 0; x < width; x += 1) { go(x, 0); go(x, height - 1); }
  for (let y = 0; y < height; y += 1) { go(0, y); go(width - 1, y); }
  while (next.length) { const at = next.pop()!, x = at % width, y = (at - x) / width; go(x + 1, y); go(x - 1, y); go(x, y + 1); go(x, y - 1); }
  return reached;
}

/** Without the hard shadow of the sun, which is the ground once more, only darker. */
function withoutShadow(thing: Picture, ground: readonly number[]): Picture | null {
  const { height, width } = thing, data = thing.data.slice(), count = width * height;
  /** Whether it has the color of the ground, lighter or darker. */
  const isLikeGround = (at: number, brightest: number): boolean => { const [red, green, blue] = ground.map((value, channel) => data[at * 4 + channel]! / value) as [number, number, number], most = Math.max(red, green, blue), least = Math.min(red, green, blue); return least > (at < count * FOOT ? DARKEST : DARKEST_AT_FOOT) && most < brightest && (most - least < EVENLY || (red >= green && green >= blue && most - least < WARMER)); };
  const isShade = (at: number): boolean => isLikeGround(at, LIGHTEST);
  const outside = fromOutside((at) => data[at * 4 + 3]! >= SOLID && !isShade(at), width, height);
  let solid = 0, shade = 0, alike = 0, above = 0;
  for (let at = 0; at < count; at += 1) if (data[at * 4 + 3]! >= SOLID) { solid += 1; if (outside[at]) { shade += 1; if (at < count * FOOT) above += 1; } else if (isLikeGround(at, BRIGHT)) alike += 1; }
  if (shade > solid * MOST_SHADOW || above > solid * MOST_ABOVE || alike > (solid - shade) * MOST_ALIKE) return null;
  if (shade < solid * 0.001) return thing;
  // Crumbs that hang on no thing go with the shadow.
  const { map, sizes } = patches(Uint8Array.from({ length: count }, (_, at) => (data[at * 4 + 3]! >= SOLID && !outside[at] ? 1 : 0)), width, height, false), main = sizes.indexOf(Math.max(...sizes));
  const stays = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && map[y * width + x] === main;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = y * width + x;
    if (!stays(x, y)) { if (data[at * 4 + 3]! >= SOLID || outside[at]) data[at * 4 + 3] = 0; continue; }
    // The outermost pixels are half shadow: they get softer, as an edge is.
    let open = 0;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (!stays(x + dx, y + dy)) open += 1;
    if (open) data[at * 4 + 3] = Math.min(data[at * 4 + 3]!, Math.round(255 * (1 - open / 7)));
  }
  return { ...thing, data };
}

/** None where the photo has no ground that can be told. */
function thingsOn(photo: Picture): Thing[] { try { return things(photo); } catch { return []; } }

export function looseThing(photo: Picture): Picture | null {
  const all = thingsOn(photo), [only, ...more] = all;
  if (!only || more.length || isScene(photo, all) || only.left <= 1 || only.top <= 1 || only.right >= photo.width - 1 || only.bottom >= photo.height - 1) return null;
  const thing = withoutShadow(only.picture, groundColor(photo));
  if (!thing) return null;
  const { data, height, width } = thing, outside = fromOutside((at) => data[at * 4 + 3]! >= SOLID, width, height);
  let holes = 0;
  for (let at = 0; at < width * height; at += 1) if (data[at * 4 + 3]! < SOLID && !outside[at]) holes += 1;
  // The hole in the handle of a mug is one of its own; crumbs of ground all over it are not.
  return holes > 0 && holes < width * height * 0.01 && holes > width * height * 0.0008 ? null : thing;
}
