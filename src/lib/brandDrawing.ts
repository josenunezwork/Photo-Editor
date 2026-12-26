/**
 * The app's logo: a moon of small arches, open to the right, with one coral door in its opening. Three drawings of the same
 * thing on a 100 by 100 grid, because small arches vanish: `small` below 24 px, `medium` to 200 px, `large` above. The arches take
 * `currentColor`; coral appears once. `npm run brand` puts them on the black tile and makes every icon.
 */
export type BrandDetail = 'small' | 'medium' | 'large';

export const BRAND_CORAL = '#ff6a5c';

/** Each arch as [x, distance above the middle line, size]; one with a distance stands below the line too. */
type Arch = readonly [x: number, up: number, size: number];

const ARCHES: Readonly<Record<BrandDetail, readonly Arch[]>> = {
  small: [
    [21.5, 0, 8.75], [27.7, 20.8, 8.18], [44.4, 34.7, 6.82], [65.8, 35.7, 4.83], [83.2, 24.9, 2.27],
  ],
  medium: [
    [17.1, 0, 4.58], [37.1, 0, 1.87], [18.3, 9.9, 4.54], [21.7, 19.3, 4.44], [27.3, 27.6, 4.26], [34.6, 34.4, 4.01],
    [43.3, 39.2, 3.69], [27.4, 5, 3.37], [53.1, 41.6, 3.29], [30.3, 14.5, 3.26], [35.9, 22.9, 3.02], [63.1, 41.2, 2.8],
    [43.6, 29.2, 2.66], [72.6, 38.3, 2.21], [53, 32.8, 2.15], [39, 9.8, 1.75], [81.2, 33.2, 1.48], [63, 33.1, 1.44],
    [44.6, 18.1, 1.36],
  ],
  large: [
    [15.9, 0, 3.44], [30.9, 0, 2.09], [16.6, 7.5, 3.42], [18.5, 14.7, 3.38], [21.6, 21.6, 3.31], [25.9, 27.7, 3.22],
    [31.1, 33.1, 3.09], [37.2, 37.5, 2.94], [23.6, 3.7, 2.8], [25.1, 11.1, 2.76], [44, 40.7, 2.76], [28.1, 18, 2.69],
    [32.3, 24.2, 2.57], [51.3, 42.5, 2.55], [37.7, 29.3, 2.42], [58.8, 42.8, 2.31], [44.1, 33.4, 2.22], [31.8, 7.4, 2.06],
    [66.2, 41.7, 2.04], [51.1, 35.8, 1.98], [34.5, 14.4, 1.97], [38.8, 20.6, 1.82], [73.3, 39.2, 1.72], [58.6, 36.6, 1.68],
    [44.4, 25.5, 1.6], [79.8, 35.6, 1.37], [66.1, 35.7, 1.32], [51.1, 28.9, 1.3], [38.7, 3.7, 1.17], [41, 10.9, 1.05],
    [85.6, 30.8, 0.95], [58.5, 30.3, 0.88], [73.1, 33.2, 0.85], [45.3, 17, 0.8], [90.6, 25.2, 0.43],
  ],
};
/** The door's middle and scale. */
const DOOR: Readonly<Record<BrandDetail, Arch>> = { small: [72.08, 0, 0.406], medium: [74.42, 0, 0.283], large: [75.46, 0, 0.208] };

const n = (value: number): string => String(Math.round(value * 100) / 100);

/** A door with a round head and soft feet: half its width, its height, the radius of its feet. */
function archPath(x: number, y: number, half: number, height: number, foot: number): string {
  const top = y - height / 2, bottom = y + height / 2, head = `${n(half)} ${n(half)} 0 0 1`, toe = `${n(foot)} ${n(foot)} 0 0 1`;
  return `M${n(x - half)} ${n(top + half)}A${head} ${n(x + half)} ${n(top + half)}V${n(bottom - foot)}A${toe} ${n(x + half - foot)} ${n(bottom)}`
    + `H${n(x - half + foot)}A${toe} ${n(x - half)} ${n(bottom - foot)}Z`;
}

/** Every arch as a path of its own, from the upper tip of the moon round to the lower one. */
export function brandArches(detail: BrandDetail): readonly string[] {
  return ARCHES[detail]
    .flatMap(([x, up, size]) => (up === 0 ? [[x, 50, size]] : [[x, 50 - up, size], [x, 50 + up, size]]) as [number, number, number][])
    .map(([x, y, size]) => ({ turn: (Math.atan2(y - 50, 50 - x) + Math.PI) % (2 * Math.PI), path: archPath(x, y, size * 0.83, size * 1.95, size * 0.58) }))
    .sort((one, other) => one.turn - other.turn)
    .map(({ path }) => path);
}

export function brandDoor(detail: BrandDetail): string {
  const [x, , scale] = DOOR[detail];
  return archPath(x, 50, 20 * scale, 47 * scale, 14 * scale);
}

/** The door alone, filling a 100 by 100 grid from top to bottom: the one small sign for "new" and "not saved". */
export const BRAND_DOOR_ALONE = archPath(50, 50, 42.55, 100, 29.79);

/** The logo as SVG markup. */
export function brandDrawing(detail: BrandDetail): string {
  return `<path fill="currentColor" d="${brandArches(detail).join('')}"/><path fill="${BRAND_CORAL}" d="${brandDoor(detail)}"/>`;
}

/** The logo at its smallest, for places that take one string. */
export const BRAND_DRAWING = brandDrawing('small');
