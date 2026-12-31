/**
 * Words that models write for a job that lies a step beside the first one: each does just what it says, in a few lines on top of a function
 * that is there. No guide lists them; a word that only names a first function again stands with its family instead.
 */
import { checkedPicture, inRange, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { medianCut } from '@/lib/medianCut';
import { floydSteinbergDither } from '@/lib/pixelOps/floydSteinberg';

import { COLORS } from './pixelColors';
import { readHow } from './pixelFilters';
import { LOOKS } from './pixelLooks';
import { MASKS } from './pixelMasks';
import { MEASURES } from './pixelMeasures';
import { OVER } from './pixelOver';
import { SHADING } from './pixelShading';
import { SHAPES } from './pixelShapes';
import { WARP } from './pixelWarp';

type Color = Parameters<typeof MEASURES.hex>[0];
type Composite = Parameters<typeof OVER.composite>;
type Mode = 'overlay' | 'add';

const isPicture = (value: unknown): value is Picture => typeof value === 'object' && value !== null && 'data' in value && 'width' in value && (value.data as ArrayLike<number>).length === (value as Picture).width * (value as Picture).height * 4;
const isOptions = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value) && !('data' in value);

/** Lays on in one mode: that is the word's whole sense, so another mode beside it is a mistake. */
const laidIn = (mode: Mode) => (base: Picture, top: Composite[1], mask?: Composite[2], how?: Composite[3]): Picture => {
  const isThird = how === undefined && isOptions(mask), given = ((isThird ? mask : how) ?? {}) as NonNullable<Composite[3]>;
  if (isOptions(given) && given.mode !== undefined && given.mode !== mode) throw new Error(`px.${mode}(base, top) lays the top on in the mode '${mode}', and mode here is '${String(given.mode)}'. For another one it is px.composite(base, top, {mode: '${String(given.mode)}'}).`);
  return OVER.composite(base, top, isThird ? undefined : mask, isOptions(given) ? { ...given, mode } : given);
};

/** The color that fills most of a picture, as {color, name, share}; only under `mask` if one is given. */
function dominantColor(picture: Picture, mask?: unknown): ReturnType<typeof MEASURES.dominantColors>[number] {
  const [first] = MEASURES.dominantColors(picture, undefined, mask);
  if (!first) throw new Error('dominantColor(picture, mask): nothing is painted there, so it has no color.');
  return first;
}

/** The pixel at `x`, `y`, counted from 0 at the upper left corner of the picture, as [r, g, b, a]. */
function getPixel(picture: Picture, x: number, y: number): [number, number, number, number] {
  const { data, height, width } = checkedPicture(picture), call = 'getPixel(picture, x, y)';
  for (const [side, at, many] of [['x', x, width], ['y', y, height]] as const) if (!Number.isInteger(at) || at < 0 || at >= many) throw new Error(`${call}: ${side} is a whole number of pixels from 0 to ${(many - 1).toString()} in this picture, not ${String(at)}. colorAt(picture, 0.5, 0.5) takes shares of it.`);
  const from = (y * width + x) * 4;
  return [data[from]!, data[from + 1]!, data[from + 2]!, data[from + 3]!];
}

/** The picture as an instant photo: a white border that is four times as wide below; `width`, `color`, `radius` and `bottom` as for `frame`. */
function polaroid(picture: Picture, how?: Parameters<typeof LOOKS.frame>[1], more?: Parameters<typeof LOOKS.frame>[2]): Picture {
  const { height, width } = checkedPicture(picture), given = typeof how === 'number' ? { ...more, width: how } : how ?? {}, side = given.width ?? Math.max(1, Math.round(Math.max(width, height) * 0.04));
  return LOOKS.frame(picture, isOptions(given) ? { width: side, bottom: side * 4, ...given } : given);
}

/** The fine grain of a picture alone, on gray: what a blur of `by` pixels takes away. */
const highPass = (picture: Picture, by: number): Picture => SHADING.splitDetail(picture, by).fine;

const manyColors = (given: unknown, call: string, usual: number): number => {
  const asked = isOptions(given) ? readHow(given, ['colors'], call)['colors'] : given, many = inRange(asked ?? usual, 2, 256, `${call}: colors`, 'It is how many colors stay.');
  if (!Number.isInteger(many)) throw new Error(`${call}: colors is a whole number, not ${many.toString()}.`);
  return many;
};
const asGiven = ({ left, top }: Picture, { data, height, width }: { readonly data: Uint8ClampedArray; readonly height: number; readonly width: number }): Picture => ({ width, height, left, top, data: data as Picture['data'] });
/** The picture in so many colors of its own, 2 to 256 (16 if none is given), each area flat. */
function quantize(picture: Picture, colors?: number | { readonly colors?: number }): Picture {
  const of = checkedPicture(picture);
  return asGiven(of, medianCut(of, { colors: manyColors(colors, 'quantize(picture, 8)', 16) }).image);
}
/** The picture in so many colors of its own, 2 to 256 (16 if none is given), with the shades between them made of fine dots. */
function dither(picture: Picture, colors?: number | { readonly colors?: number }): Picture {
  const of = checkedPicture(picture);
  return asGiven(of, floydSteinbergDither(of, { colors: manyColors(colors, 'dither(picture, 8)', 16) }));
}

/** The picture so many times as large, 0.5 half and 2 twice; a size in {width, height, fit} is what `resize` takes. */
function scale(picture: Picture, by: number | Parameters<typeof SHAPES.resize>[1], more?: undefined): Picture {
  if (isOptions(by)) return SHAPES.resize(picture, by);
  if (more !== undefined) throw new Error('scale(picture, 2) takes one number, how many times as large. A width and a height go to resize(picture, 800, 600).');
  const of = checkedPicture(picture), times = inRange(by, 0.01, 20, 'scale(picture, by)', 'It is how many times as large: 0.5 is half, 2 twice. A width in pixels goes to resize(picture, 800).');
  return SHAPES.resize(of, { width: Math.max(1, Math.round(of.width * times)), height: Math.max(1, Math.round(of.height * times)), fit: 'stretch' });
}

/** Two pictures added up as light, or the masks put together. */
const add = (first: unknown, ...others: readonly unknown[]): unknown => (isPicture(first) && isPicture(others[0]) ? laidIn('add')(first, others[0], ...others.slice(1) as [Composite[2]?, Composite[3]?]) : MASKS.union(first, ...others));

/** The picture turned until its long lines stand straight, or, with four corners, that part of it laid flat. */
function straighten(picture: Picture, corners?: Parameters<typeof WARP.unwarp>[1], size?: Parameters<typeof WARP.unwarp>[2]): Picture {
  return corners === undefined ? SHAPES.rotate(picture, -MEASURES.tilt(picture)) : WARP.unwarp(picture, corners, size);
}

const hslToRgb = (...given: Parameters<typeof COLORS.fromHsl>): ReturnType<typeof MEASURES.hex> => MEASURES.hex(COLORS.fromHsl(...given) as Color);
const labToRgb = (...given: Parameters<typeof COLORS.fromLab>): ReturnType<typeof MEASURES.hex> => MEASURES.hex(COLORS.fromLab(...given) as Color);

export const SECOND_WORDS = {
  dominantColor, getPixel, pick: getPixel, overlay: laidIn('overlay'), add, polaroid, highPass, quantize, palettize: quantize, limitColors: quantize, dither, scale, straighten, hslToRgb, labToRgb, transparency: OVER.fade,
} as const;
