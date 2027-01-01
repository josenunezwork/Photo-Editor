import { quadCorners } from '@/lib/layer/layerQuad';
import type { Layer } from '@/model/Layer';

import { gaussianHalfUnbounded } from './ops/curveMath';
import { gaussianReachPx } from './ops/opSpatialClass';

/** A part of the photo in whole pixels, counted from its bottom left as textures are. */
export interface PhotoPart {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

type PhotoSize = Pick<PhotoPart, 'width' | 'height'>;

/** The size and place of every picture the styles of one layer are made in: a part of the photo, or all of it. */
export interface StylePart extends PhotoPart {
  readonly photo: PhotoSize;
}

export function wholePhoto({ width, height }: PhotoSize): StylePart {
  return { x: 0, y: 0, width, height, photo: { width, height } };
}

export function isWholePhoto({ width, height, photo }: StylePart): boolean {
  return width === photo.width && height === photo.height;
}

/**
 * Parts begin on this grid. A wide blur halves its picture up to six times, and a part that begins on a multiple of 64
 * is halved into the same pixels as the whole photo. A dragged layer also keeps one size of picture and reuses it.
 */
const GRID = 64;

/** A blur that halves seven times reaches further than this, and would need a wider grid. */
const MOST_REACH = 2000;

/** Past this share of the photo, cutting the part out and putting it back costs more than it saves. */
const MOST_OF_PHOTO = 0.5;

type Style = Pick<Layer['styles'][number], 'type' | 'params'>;

export function styleBlurSigma({ type, params }: Style): number {
  return Math.max(0.01, Number(params.size ?? (type === 'drop-shadow' ? 8 : 14)) * 0.5);
}

/** How far a style's picture reaches past the layer. The styles not named here stay within it. */
function styleReach(style: Style, photo: PhotoSize): number {
  const { type, params } = style;
  if (type === 'stroke') return Math.max(1, Number(params.width ?? 3));
  if (type !== 'drop-shadow' && type !== 'outer-glow') return 0;
  const sigma = styleBlurSigma(style);
  const blur = Math.max(gaussianReachPx(sigma, sigma, { w: photo.width, h: photo.height }), gaussianHalfUnbounded(sigma));
  return blur + (type === 'drop-shadow' ? Math.abs(Number(params.distance ?? 8)) : 0);
}

/** How far the smooth rim of a warped layer goes past its corners: the sharper the corner, the further. */
function rimReach(layer: Layer): number {
  const corners = quadCorners(layer);
  if (!corners) return 0;
  return Math.max(...corners.map((corner, index) => {
    const [a, b] = [corners[(index + 1) % 4]!, corners[(index + 3) % 4]!].map((next) => Math.atan2(next.y - corner.y, next.x - corner.x)) as [number, number];
    return 0.5 / Math.abs(Math.sin((a - b) / 2));
  }));
}

/** How far these styles of `layer`, and the smooth rim of a warped one, draw past it. */
export function stylesReach(layer: Layer, styles: Layer['styles'], photo: PhotoSize): number {
  return rimReach(layer) + Math.max(0, ...styles.map((style) => styleReach(style, photo)));
}

/** The part of the photo that `layer` with these styles can change, or null for the whole photo. */
export function styledPhotoPart(layer: Layer, styles: Layer['styles'], photo: PhotoSize): PhotoPart | null {
  return layerPhotoPart(layer, stylesReach(layer, styles, photo), photo);
}

/**
 * The part of the photo within `reach` pixels of where `layer` is drawn, or null for the whole photo. Everything along
 * an inner edge of the part is clear, so a pass that reads past that edge finds there what it finds on the whole photo;
 * an edge on the photo's own edge stays exactly there, because blurs repeat the pixels of that edge.
 */
export function layerPhotoPart(layer: Pick<Layer, 'offset' | 'size' | 'rotation' | 'quad'>, reach: number, photo: PhotoSize): PhotoPart | null {
  const { offset, size, rotation } = layer;
  const cos = Math.abs(Math.cos(rotation)), sin = Math.abs(Math.sin(rotation));
  const w = size.w * cos + size.h * sin, h = size.w * sin + size.h * cos;
  const left = offset.x + (size.w - w) / 2, top = offset.y + (size.h - h) / 2;
  const corners = quadCorners(layer) ?? [{ x: left, y: top }, { x: left + w, y: top + h }];
  const x = partOfAxis(corners.map((corner) => corner.x), reach, photo.width);
  const y = partOfAxis(corners.map((corner) => photo.height - corner.y), reach, photo.height);
  // Asked this way round, a number that is none, from a damaged file, means the whole photo.
  if (!(reach <= MOST_REACH && x.length * y.length <= MOST_OF_PHOTO * photo.width * photo.height)) return null;
  return { x: x.at, y: y.at, width: x.length, height: y.length };
}

function partOfAxis(points: readonly number[], reach: number, photo: number): { readonly at: number; readonly length: number } {
  const from = Math.min(...points), to = Math.max(...points);
  // Two pixels to spare for rounding; and as long wherever the layer lies, so that a move does not change it.
  const length = (Math.ceil((to - from + 2 * reach + 4) / GRID) + 1) * GRID;
  const start = Math.floor((from - reach - 2) / GRID) * GRID;
  // Never shorter than the reach, also for a layer beyond the photo: a blur halves a narrow picture fewer times.
  const least = Math.max(GRID, reach);
  const at = Math.max(0, Math.min(start, Math.floor((photo - least) / GRID) * GRID));
  return { at, length: Math.min(photo, Math.max(at + least, start + length)) - at };
}
