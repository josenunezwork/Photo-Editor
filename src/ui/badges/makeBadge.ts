import { outlineColor, type BadgeColors } from '@/lib/badge/badgeColors';
import { badgeMeasure, badgePlaces, seatBadge, type BadgeDesign, type BadgePlace, type BadgeSeat } from '@/lib/badge/badgeDesigns';
import { calmestPlace, colorUnder, type SmallPicture } from '@/lib/badge/calmCorner';
import { layerContentBounds, type ContentBox } from '@/lib/layer/layerContentBounds';
import { layerHasVisibleAncestry, rotatePointAround } from '@/lib/layer/layerTransform';
import { measureTextInkBounds } from '@/lib/text/text';
import { planNewPointTextLayerV1 } from '@/lib/text/pointTextSourcePlan';
import { textLayerNameFromContent } from '@/lib/text/textLayerName';
import { planNewShapeLayer } from '@/lib/vector/shapeSourcePlan';
import type { Document } from '@/model/Document';
import { createGroupLayer, createId, createRasterLayer, createTextContent, type Layer, type TextContent } from '@/model/Layer';
import type { ShapeWithWords } from '@/model/shapeWithWords';
import type { Size } from '@/model/types';
import { validateVectorContent, type VectorShape } from '@/model/VectorContent';
import { layerName } from '@/state/editorStateHelpers';
import { LABEL_END_ROOM, LONGEST_LABEL } from '@/state/labelGround';
import { naturalWordSize, wordRoom, wordsInRoom } from '@/state/textInShape';

export interface BadgeRequest {
  readonly design: BadgeDesign;
  readonly frame: Size;
  readonly place: BadgePlace;
  readonly colors: BadgeColors;
  /** The photo's color below the badge. */
  readonly under: string | null;
  readonly words: string;
  readonly fontFamily: string;
  /** Left out, it follows from the frame. */
  readonly measure?: number;
}

export interface LaidOutBadge {
  readonly seat: BadgeSeat;
  readonly shape: Omit<VectorShape, 'id'>;
  /** Placed as if the badge were not turned; it turns about `seat.center`. */
  readonly text: TextContent;
}

/** A badge as it lies on the photo, before it is any layer: the sheet draws it from this, and so does the photo. */
export function layOutBadge({ colors, design, fontFamily, frame, measure = badgeMeasure(frame), place, under, words }: BadgeRequest): LaidOutBadge {
  const seat = seatBadge(design, frame, place, measure);
  const line = design.outlined ? outlineColor(colors, under) : colors.fill;
  const shape: LaidOutBadge['shape'] = {
    path: seat.path,
    fill: { color: line, alpha: 1, enabled: !design.outlined },
    stroke: { color: line, alpha: 1, enabled: Boolean(design.outlined), width: seat.outline, align: 'inside', join: 'round' },
  };
  const start: TextContent = {
    ...createTextContent(frame.w, frame.h), align: 'center', bold: true, color: design.outlined ? line : colors.ink, content: words, fontFamily, fontSize: 48,
    fontWeight: 700, letterSpacing: 0, lineHeight: 1.1, overflow: 'visible', x: Math.round(seat.center.x), y: Math.round(seat.center.y),
  };
  const room = wordRoom(seat.path, seat.center, seat.outline, (point) => rotatePointAround(point, seat.center, -seat.angle));
  return { seat, shape, text: room ? wordsInRoom(start, room, naturalWordSize(start, room)) : start };
}

/** A text's words for a badge, which has one line for them. */
export const ownBadgeWords = ({ content }: TextContent): string => content.split(/\s+/u).filter(Boolean).join(' ');

/** `design` as long as these words need, at about the size they have; null for one whose form is its own. */
export function badgeForWords(design: BadgeDesign, text: TextContent, frame: Size): { readonly design: BadgeDesign; readonly measure: number } | null {
  const room = LABEL_END_ROOM[design.name], words = ownBadgeWords(text);
  if (room === undefined || !words) return null;
  const usual = badgeMeasure(frame);
  const wide = layOutBadge({ colors: { fill: '#000000', ink: '#ffffff' }, design: { ...design, w: 200 }, fontFamily: text.fontFamily, frame, measure: usual, place: { corner: 'top-left' }, under: null, words }).text;
  const ink = measureTextInkBounds(wide, 0);
  if (!ink) return null;
  const w = Math.max(design.h, (ink.right - ink.left) / usual + 2 * room * design.h);
  const wished = usual * Math.max(0.6, Math.min(4, text.fontSize / wide.fontSize));
  return { design: { ...design, w }, measure: Math.min(wished, frame.w * LONGEST_LABEL / w) };
}

/** False for a design of fixed form in which these words would be less than half as large as its usual ones. */
export function badgeHolds(design: BadgeDesign, text: TextContent, frame: Size): boolean {
  if (LABEL_END_ROOM[design.name] !== undefined) return true;
  const sizeOf = (words: string) => layOutBadge({ colors: { fill: '#000000', ink: '#ffffff' }, design, fontFamily: text.fontFamily, frame, place: { corner: 'top-left' }, under: null, words }).text.fontSize;
  return sizeOf(ownBadgeWords(text)) >= sizeOf('SALE') / 2;
}

/** The texts and shapes on the photo that a new badge keeps clear of. */
export function badgeNeighbours(document: Document, except: Layer | null = null): ContentBox[] {
  return document.layers.filter((layer) => layer !== except && (layer.text || layer.vector) && layerHasVisibleAncestry(document, layer)).map(layerContentBounds);
}

/** Where a new badge covers the least, and the photo's color there; its first place while the photo cannot be read. */
export function findBadgePlace(design: BadgeDesign, frame: Size, measure: number, picture: SmallPicture | null, taken: readonly ContentBox[]): { readonly place: BadgePlace; readonly under: string | null } {
  const kinds = badgePlaces(design, frame, measure).map((kind) => kind.map((place) => ({ place, box: seatBadge(design, frame, place, measure).box })));
  if (!picture) return { place: kinds[0]![0]!.place, under: null };
  const { box, place } = calmestPlace(picture, frame, kinds, taken, measure * 0.14);
  return { place, under: colorUnder(picture, frame.w, box) };
}

/** The text's layer turned about `center`, a point of the photo; a layer itself turns about its own middle. */
function turnedAbout(layer: Layer, center: { readonly x: number; readonly y: number }, angle: number): Layer {
  const { h, w } = layer.size;
  const middle = rotatePointAround({ x: layer.offset.x + w / 2, y: layer.offset.y + h / 2 }, center, angle);
  return { ...layer, rotation: angle, offset: { x: middle.x - w / 2, y: middle.y - h / 2 } };
}

/** The badge as ordinary layers: a group with a live shape and a live text. Null when it cannot be drawn. */
export function makeBadge(document: Document, request: Omit<BadgeRequest, 'frame'>, maxTextureSize: number): ShapeWithWords | null {
  const laid = layOutBadge({ ...request, frame: { w: document.width, h: document.height } });
  const content = validateVectorContent({ shapes: [{ ...laid.shape, id: createId('shape') }] });
  if (!content) return null;
  const size = { width: document.width, height: document.height };
  const group = createGroupLayer({ ...size, name: layerName(document, 'Badge') });
  const shape = planNewShapeLayer(createRasterLayer({ ...size, name: request.design.name, parentId: group.id }), content, maxTextureSize);
  const flat = planNewPointTextLayerV1({ ...createRasterLayer({ ...size, name: textLayerNameFromContent(laid.text.content), parentId: group.id }), text: laid.text });
  return { group, shape, text: laid.seat.angle === 0 ? flat : turnedAbout(flat, laid.seat.center, laid.seat.angle) };
}
