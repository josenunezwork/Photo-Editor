/**
 * The app's logo: a moon of small arches, open to the right, with one coral door in its opening. Three drawings of the same
 * thing on a 100 by 100 grid, because small arches vanish: `'small'` below 24 px, `BRAND_MEDIUM` to 200 px, `BRAND_LARGE`
 * above. Those two are in `brandDrawingDetailed.ts`: this file loads before the first screen and holds the small one only. The
 * arches take `currentColor`; coral appears once. `npm run brand` puts them on the black tile and makes every icon.
 */
export type BrandDetail = 'small' | BrandShape;

export interface BrandShape {
  /** Each arch as [x, distance above the middle line, size]; one with a distance stands below the line too. */
  readonly arches: readonly (readonly [x: number, up: number, size: number])[];
  /** The door's middle and scale. */
  readonly door: readonly [x: number, scale: number];
}

export const BRAND_CORAL = '#ff6a5c';

const SMALL: BrandShape = {
  arches: [[21.5, 0, 8.75], [27.7, 20.8, 8.18], [44.4, 34.7, 6.82], [65.8, 35.7, 4.83], [83.2, 24.9, 2.27]],
  door: [72.08, 0.406],
};
const shapeOf = (detail: BrandDetail): BrandShape => (detail === 'small' ? SMALL : detail);

const n = (value: number): string => String(Math.round(value * 100) / 100);

/** A door with a round head and soft feet: half its width, its height, the radius of its feet. */
function archPath(x: number, y: number, half: number, height: number, foot: number): string {
  const top = y - height / 2, bottom = y + height / 2, head = `${n(half)} ${n(half)} 0 0 1`, toe = `${n(foot)} ${n(foot)} 0 0 1`;
  return `M${n(x - half)} ${n(top + half)}A${head} ${n(x + half)} ${n(top + half)}V${n(bottom - foot)}A${toe} ${n(x + half - foot)} ${n(bottom)}`
    + `H${n(x - half + foot)}A${toe} ${n(x - half)} ${n(bottom - foot)}Z`;
}

/** Every arch as a path of its own, from the upper tip of the moon round to the lower one. */
export function brandArches(detail: BrandDetail): readonly string[] {
  return shapeOf(detail).arches
    .flatMap(([x, up, size]) => (up === 0 ? [[x, 50, size]] : [[x, 50 - up, size], [x, 50 + up, size]]) as [number, number, number][])
    .map(([x, y, size]) => ({ turn: (Math.atan2(y - 50, 50 - x) + Math.PI) % (2 * Math.PI), path: archPath(x, y, size * 0.83, size * 1.95, size * 0.58) }))
    .sort((one, other) => one.turn - other.turn)
    .map(({ path }) => path);
}

export function brandDoor(detail: BrandDetail): string {
  const [x, scale] = shapeOf(detail).door;
  return archPath(x, 50, 20 * scale, 47 * scale, 14 * scale);
}

/** The door alone, filling a 100 by 100 grid from top to bottom: the one small sign for "new" and "not saved". */
export const BRAND_DOOR_ALONE = archPath(50, 50, 42.55, 100, 29.79);

/** The logo as SVG markup. */
export function brandDrawing(detail: BrandDetail): string {
  return `<path fill="currentColor" d="${brandArches(detail).join('')}"/><path fill="${BRAND_CORAL}" d="${brandDoor(detail)}"/>`;
}
