import { outlineColor, type BadgeColors } from '@/lib/badge/badgeColors';
import { badgeMeasure, seatBadge, type BadgeDesign, type BadgeSeat, type PhotoCorner } from '@/lib/badge/badgeDesigns';
import { rotatePointAround } from '@/lib/layer/layerTransform';
import { planNewPointTextLayerV1 } from '@/lib/text/pointTextSourcePlan';
import { textLayerNameFromContent } from '@/lib/text/textLayerName';
import { planNewShapeLayer } from '@/lib/vector/shapeSourcePlan';
import type { Document } from '@/model/Document';
import { createGroupLayer, createId, createRasterLayer, createTextContent, type Layer, type TextContent } from '@/model/Layer';
import type { ShapeWithWords } from '@/model/shapeWithWords';
import type { Size } from '@/model/types';
import { validateVectorContent, type VectorShape } from '@/model/VectorContent';
import { layerName } from '@/state/editorStateHelpers';
import { naturalWordSize, wordRoom, wordsInRoom } from '@/state/textInShape';

export interface BadgeRequest {
  readonly design: BadgeDesign;
  readonly frame: Size;
  readonly corner: PhotoCorner;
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
export function layOutBadge({ colors, corner, design, fontFamily, frame, measure = badgeMeasure(frame), under, words }: BadgeRequest): LaidOutBadge {
  const seat = seatBadge(design, frame, corner, measure);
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
