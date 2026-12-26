/** Where a code stands on the photo. A kept code is counted in its layer, which may be turned or stretched. */
import type { CodePlace } from '@/lib/codes/codeVector';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { layerHasVisibleAncestry, tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Point } from '@/model/types';

/** In photo pixels; a smaller code could not be taken hold of. */
export const SMALLEST_CODE = 48;

type Photo = Pick<Document, 'height' | 'width'>;

const onPhoto = (point: Point, layer: Layer | null): Point => (layer && trySourceToDocumentPoint(layer, point)) ?? point;
const inLayer = (point: Point, layer: Layer | null): Point => (layer && tryDocumentToSourcePoint(layer, point)) ?? point;

/** From the top left, clockwise, in photo pixels. `tall` is the height over the width. */
export function codeCorners({ x, y, w }: CodePlace, tall: number, layer: Layer | null): readonly [Point, Point, Point, Point] {
  const h = w * tall;
  return [onPhoto({ x, y }, layer), onPhoto({ x: x + w, y }, layer), onPhoto({ x: x + w, y: y + h }, layer), onPhoto({ x, y: y + h }, layer)];
}

export function codeWidth([left, right]: readonly Point[]): number {
  return Math.hypot(right!.x - left!.x, right!.y - left!.y);
}

export function isCutOff(corners: readonly Point[], photo: Photo): boolean {
  return corners.some(({ x, y }) => x < -1 || y < -1 || x > photo.width + 1 || y > photo.height + 1);
}

/** The first free corner of the photo, from the bottom right on, so that a second code does not land on the first. */
export function startPlace(document: Document, share: number, tall: number): CodePlace {
  const { height, width } = document, edge = Math.round(Math.min(width, height) * 0.05);
  const w = Math.round(Math.min(Math.max(SMALLEST_CODE, share), width - 2 * edge, (height - 2 * edge) / tall)), h = w * tall;
  const taken = document.layers.filter((layer) => layer.vector?.code && layerHasVisibleAncestry(document, layer)).map(layerContentBounds);
  const right = width - w - edge, bottom = Math.round(height - h - edge);
  const corners = [[right, bottom], [edge, bottom], [right, edge], [edge, edge]].map(([x, y]) => ({ x: x!, y: y!, w }));
  return corners.find(({ x, y }) => !taken.some((box) => x < box.x + box.w && x + w > box.x && y < box.y + box.h && y + h > box.y)) ?? corners[0]!;
}

export function movedPlace(place: CodePlace, layer: Layer | null, from: Point, to: Point): CodePlace {
  const start = inLayer(from, layer), end = inLayer(to, layer);
  return { ...place, x: place.x + end.x - start.x, y: place.y + end.y - start.y };
}

/** Pulled at one of its `codeCorners`: the corner across stays where it is. */
export function pulledPlace(place: CodePlace, tall: number, layer: Layer | null, corner: number, to: Point): CodePlace {
  const atLeft = corner === 0 || corner === 3, atTop = corner < 2;
  const still = { x: place.x + (atLeft ? place.w : 0), y: place.y + (atTop ? place.w * tall : 0) }, hand = inLayer(to, layer);
  const least = (SMALLEST_CODE * place.w) / codeWidth(codeCorners(place, tall, layer));
  const w = Math.max(least, atLeft ? still.x - hand.x : hand.x - still.x, (atTop ? still.y - hand.y : hand.y - still.y) / tall);
  return { x: still.x - (atLeft ? w : 0), y: still.y - (atTop ? w * tall : 0), w };
}

/** Another width in photo pixels, about its middle, moved as far as it takes to stand on the photo. */
export function sizedPlace(place: CodePlace, tall: number, layer: Layer | null, width: number, photo: Photo): CodePlace {
  const w = (place.w * width) / codeWidth(codeCorners(place, tall, layer));
  const sized = { x: place.x + (place.w - w) / 2, y: place.y + ((place.w - w) * tall) / 2, w };
  const corners = codeCorners(sized, tall, layer), xs = corners.map(({ x }) => x), ys = corners.map(({ y }) => y);
  const back = (points: number[], size: number) => Math.max(0, -Math.min(...points)) || Math.min(0, size - Math.max(...points));
  const middle = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  return movedPlace(sized, layer, middle, { x: middle.x + back(xs, photo.width), y: middle.y + back(ys, photo.height) });
}
