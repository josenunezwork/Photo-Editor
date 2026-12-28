/**
 * A size with what another one has for it. Words, looks and pictures are the giver's; where a layer stands and how large
 * it is stay as this size has them. What has to be drawn for it is listed, not done: this is document work only.
 */
import { areaOf, bottom, common, evenMap, mapped, right, shareOf } from '@/lib/document/arrangeInSize';
import type { FrameSize } from '@/lib/document/canvasFrame';
import { scaledStyles } from '@/lib/document/documentGeometry';
import { isNeutralHex, restyleWordsForAnotherSize } from '@/lib/document/groundRoom';
import { documentInAnotherSize, type AnotherSizePlan } from '@/lib/document/sameInAnotherSize';
import { frameScale, hasOwnPicture, shapeFrame, type SizeInHand, type SizeNews } from '@/lib/document/sizeNews';
import { layerContentBounds, unionBox, type ContentBox } from '@/lib/layer/layerContentBounds';
import { mappedLayer, type LayerSetMap } from '@/lib/layer/layerSetTransform';
import { isPhotoFrame, photoFrameBox, photoFrameRadius, photoInFrame, refitMap } from '@/lib/layer/photoFrame';
import { planNewPointTextLayerV1, planPointTextLayerV1, pointTextGrowthEligibleV1, pointTextPlacementEligibleV1 } from '@/lib/text/pointTextSourcePlan';
import { isReadableTextStyle, refitReadableText } from '@/lib/text/readableText';
import type { CalmMap } from '@/lib/text/wordsOnPhoto/calmMap';
import { textBoxGrownToWords, wordsHeightInBox } from '@/lib/text/textBoxGrowth';
import { measureTextEditingLayout, textFrameBox } from '@/lib/text/textFrame';
import { textLayerNameAfterEdit } from '@/lib/text/textLayerName';
import { applyTextSplice, deriveCanonicalTextSplice } from '@/lib/text/textSplice';
import { textKeptInPlace } from '@/lib/text/textStyleOnPhoto';
import { rectPathWithRadius, roundedRectOf } from '@/lib/vector/rectCorners';
import { growShapeLayer, strokeGrown } from '@/lib/vector/shapeSourcePlan';
import { getLayerAndDescendantIds, replaceLayers, type Document } from '@/model/Document';
import { cloneEmbeddedSources } from '@/model/EmbeddedSource';
import { createId, layerSourceSize, type Layer, type TextContent } from '@/model/Layer';
import { clippingBaseForLayer, insertionIndexAboveClippingRun } from '@/model/LayerClipping';
import { assertLutAssetAdmission, cloneLutAssets, lutAssetForDigest } from '@/model/LutAsset';
import { layerKey, type LinkedPart } from '@/model/SizeLink';
import type { VectorContent } from '@/model/VectorContent';
import { scaleTextContentUniformly } from '@/state/textStateHelpers';

import { redrawn } from './anotherSize';

/** Pixels a layer of the new document needs. It has an id of its own, so that Undo finds the old ones where they were. */
export interface ToDraw {
  readonly layerId: string;
  /** From the layer's own words or shape, or as the layer `of` has them; null for a group or an adjustment. */
  readonly picture: 'own' | { readonly of: string } | null;
  /** `map` says where a mask that lies on the whole canvas goes. */
  readonly mask: { readonly of: string; readonly map?: LayerSetMap } | null;
}

/** The giver's picture as the rule lays it out in this size: for what is new here, and for what lies on the whole canvas. */
export interface LaidOut { readonly plan: AnotherSizePlan; readonly boxOf: (layer: Layer) => ContentBox | null; readonly calm?: CalmMap | null }

export const needsLayingOut = (news: readonly SizeNews[]): boolean => news.some((item) => item.kind === 'new'
  || (item.kind === 'part' && (item.part === 'mask' || item.part === 'picture' || (item.part === 'looks' && item.from.type !== 'raster'))));

/** Room around words, of the short side: as the rule leaves it. */
const MARGIN = 0.06;
/** Words much longer than the old ones are set no smaller than this. */
const LEAST_TYPE = 0.3;
/** Room words keep from what stands beside them, and in a button, in heights of the type. */
const AIR = 0.35;

const middleX = ({ w, x }: ContentBox) => x + w / 2, middleY = ({ h, y }: ContentBox) => y + h / 2;
const holds = (outer: ContentBox, box: ContentBox) => box.x >= outer.x - 1 && box.y >= outer.y - 1 && right(box) <= right(outer) + 1 && bottom(box) <= bottom(outer) + 1;
const fills = (box: ContentBox, { height, width }: FrameSize) => box.x <= 0.01 * width && box.y <= 0.01 * height && right(box) >= 0.99 * width && bottom(box) >= 0.99 * height;
const stands = (layer: Layer) => layer.type === 'raster' && layer.visible && !layer.clipToBelow;

/** Words of one size in the look and size of type of another. */
function saidHere(from: TextContent, to: TextContent, parts: ReadonlySet<LinkedPart>, keepAutoInk: boolean): TextContent {
  const content = parts.has('words') ? from.content : to.content;
  const spliced = applyTextSplice(to, deriveCanonicalTextSplice(to.content, content));
  const own: TextContent = spliced.ok ? spliced.text : { ...to, content, paragraphs: undefined, runs: undefined };
  const worn = parts.has('type') ? scaleTextContentUniformly(from, to.fontSize / from.fontSize) : null;
  if (!worn) return own;
  const { boxHeight, boxWidth, fontSize, overflow, x, y } = to;
  // Its runs are counted in its own words.
  const counted = content === from.content ? worn : own;
  const color = keepAutoInk && isNeutralHex(from.color) && !from.runs?.some(({ style }) => style.color !== undefined) ? to.color : worn.color;
  return textKeptInPlace(own, { ...worn, color, content, boxHeight, boxWidth, fontSize, overflow, x, y, paragraphs: counted.paragraphs, runs: counted.runs });
}

/** The layer with these words in it, no larger than they need, standing where the old ones stood. */
function holding(layer: Layer, text: TextContent): Layer {
  if (pointTextPlacementEligibleV1(layer)) return planNewPointTextLayerV1({ ...layer, text });
  const plan = planPointTextLayerV1(layer, text);
  return plan.kind === 'refused' ? { ...layer, text } : plan.layer;
}

/** Longer words are first given the room there is, up to the margin and to what stands beside them, and only then set smaller. */
function fitted(layer: Layer, said: TextContent, layers: readonly Layer[], canvas: FrameSize): Layer {
  const old = layer.text!, first = holding(layer, said);
  if (layer.quad || layer.rotation !== 0) return first;
  const was = layerContentBounds(layer), now = layerContentBounds(first);
  const across = layer.size.w / layerSourceSize(layer).w, down = layer.size.h / layerSourceSize(layer).h;
  const wholeWords = (text: TextContent) => text.boxHeight === undefined || text.overflow === 'auto-fit' || (wordsHeightInBox(text) ?? 0) <= text.boxHeight + 1;
  if (now.w <= was.w + 1 && now.h <= was.h + 1 && (wholeWords(said) || !wholeWords(old))) return first;

  const margin = Math.min(canvas.width, canvas.height) * MARGIN, air = old.fontSize * down * AIR;
  let left = Math.min(margin, was.x), top = Math.min(margin, was.y);
  let end = canvas.width - Math.min(margin, canvas.width - right(was)), foot = canvas.height - Math.min(margin, canvas.height - bottom(was));
  const under = layers.slice(0, layers.findIndex(({ id }) => id === layer.id));
  const plate = under.filter(stands).map(layerContentBounds).filter((box) => holds(box, was) && areaOf(box) < 0.5 * canvas.width * canvas.height)
    .reduce<ContentBox | null>((least, box) => (least && areaOf(least) <= areaOf(box) ? least : box), null);
  const within = (box: ContentBox, room: number) => {
    left = Math.max(left, box.x + Math.min(room, was.x - box.x)); end = Math.min(end, right(box) - Math.min(room, right(box) - right(was)));
    top = Math.max(top, box.y + Math.min(room, was.y - box.y)); foot = Math.min(foot, bottom(box) - Math.min(room, bottom(box) - bottom(was)));
  };
  if (plate) within(plate, air);
  // Words that cannot have a larger layer are cut off at its edge.
  if (!pointTextGrowthEligibleV1(layer)) within({ ...layer.offset, ...layer.size }, 0);
  for (const other of layers) {
    if (other.id === layer.id || !stands(other)) continue;
    const box = layerContentBounds(other);
    if (common(box, was) > 0 || fills(box, canvas) || common({ x: now.x - air, y: now.y - air, w: now.w + 2 * air, h: now.h + 2 * air }, box) <= 0) continue;
    const toRight = box.x - right(was), toLeft = was.x - right(box), below = box.y - bottom(was), above = was.y - bottom(box);
    const apart = Math.max(toRight, toLeft, below, above), gap = Math.min(air, apart);
    if (apart === toRight) end = Math.min(end, box.x - gap);
    else if (apart === toLeft) left = Math.max(left, right(box) + gap);
    else if (apart === below) foot = Math.min(foot, box.y - gap);
    else top = Math.max(top, bottom(box) + gap);
  }

  const linesHigh = (text: TextContent) => { try { return textFrameBox(text, measureTextEditingLayout(text)).h; } catch { return null; } };
  const oneLine = !old.content.includes('\n') && !said.content.includes('\n') && old.boxWidth === undefined;
  const high = linesHigh(old), em = old.fontSize * down;
  const centered = plate !== null && Math.abs((was.x - plate.x) - (right(plate) - right(was))) < 0.1 * plate.w;
  let best = { over: Infinity, layer: first };
  for (let scale = 1; scale > LEAST_TYPE && best.over > 0; scale *= 0.96) {
    const sized = scale === 1 ? said : scaleTextContentUniformly(said, scale);
    if (!sized) break;
    const text: TextContent = textBoxGrownToWords(old, { ...sized, x: said.x, y: said.y, boxHeight: said.boxHeight, boxWidth: said.boxWidth }, (foot - layer.offset.y) / down);
    let placed = holding(layer, text), box = layerContentBounds(placed);
    // Smaller letters begin a little further out than large ones, so the edge they line up on is held, not their origin.
    const dx = text.boxWidth !== undefined ? 0 : centered ? middleX(plate) - middleX(box)
      : text.align === 'right' ? right(now) - right(box) : text.align === 'center' ? middleX(now) - middleX(box) : now.x - box.x;
    // One line stays at the height it stood at, and words in a button in its middle; more lines hang from where the first began.
    const tall = plate || oneLine ? linesHigh(text) : null;
    let dy = text.boxHeight !== undefined ? 0 : tall !== null && high !== null ? (high - tall) * down / 2 : now.y - box.y;
    dy += Math.max(Math.min(0, foot - bottom(box) - dy), Math.min(0, top - box.y - dy));
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
      placed = holding(layer, { ...text, x: text.x + dx / across, y: text.y + dy / down });
      box = layerContentBounds(placed);
    }
    // Another first letter or a tail below the line is no reason for smaller type.
    const over = !wholeWords(text) && wholeWords(old) ? Infinity
      : Math.max(0, left - box.x - 0.1 * em, right(box) - end - 0.1 * em, top - box.y - 0.25 * em, bottom(box) - foot - 0.25 * em);
    if (over < best.over || best.layer === first) best = { over, layer: placed };
  }
  return best.layer;
}

/** A rectangular photo frame keeps circular corners at `cornerScale` instead of stretching anchors into ovals. */
function frameShapeHere(from: Layer, to: Layer, cornerScale: number): VectorContent | null {
  if (!isPhotoFrame(from) || !isPhotoFrame(to)) return null;
  const fromRadius = photoFrameRadius(from);
  const fromShape = from.vector?.shapes[0], toShape = to.vector?.shapes[0];
  const toRect = fromRadius !== null && toShape ? roundedRectOf(toShape.path) : null;
  if (fromRadius === null || !fromShape || !toShape || !toRect) return null;
  const toSource = layerSourceSize(to);
  const sx = to.size.w / Math.max(1, toSource.w), sy = to.size.h / Math.max(1, toSource.h);
  if (Math.abs(sx - sy) > 1e-3 * Math.max(sx, sy)) return null;
  const scale = frameScale(shapeFrame(to.vector!)) / frameScale(shapeFrame(from.vector!));
  return {
    ...to.vector!,
    shapes: [{
      ...toShape,
      fill: fromShape.fill,
      stroke: strokeGrown(fromShape.stroke, scale),
      path: rectPathWithRadius(toRect, fromRadius * cornerScale / (sx || 1)),
    }],
  };
}

/** A shape of one size with the paint of another, or, where the outline changed too, that outline in the box this size gives it. */
function shapeHere(from: VectorContent, to: VectorContent, outline: boolean): VectorContent {
  const his = shapeFrame(from), was = shapeFrame(to), scale = frameScale(was) / frameScale(his);
  const strokeOf = ({ stroke }: VectorContent['shapes'][number]) => ({ ...stroke, width: stroke.width * scale,
    ...(stroke.dash ? { dash: { pattern: stroke.dash.pattern.map((step) => step * scale), offset: stroke.dash.offset * scale } } : {}) });
  if (!outline) return { ...to, shapes: to.shapes.map((shape, index) => ({ ...shape, fill: from.shapes[index]!.fill, stroke: strokeOf(from.shapes[index]!) })) };
  const at = <P extends { x: number; y: number }>(point: P): P => ({ ...point, x: was.x + (point.x - his.x) * (his.w > 0 ? was.w / his.w : scale), y: was.y + (point.y - his.y) * (his.h > 0 ? was.h / his.h : scale) });
  return { ...from, shapes: from.shapes.map((shape) => ({ ...shape, stroke: strokeOf(shape),
    path: { ...shape.path, subpaths: shape.path.subpaths.map((subpath) => ({ ...subpath, anchors: subpath.anchors.map((anchor) => ({
      ...at(anchor), ...(anchor.hIn ? { hIn: at(anchor.hIn) } : {}), ...(anchor.hOut ? { hOut: at(anchor.hOut) } : {}),
    })) })) } })) };
}

const sameNumbers = (a: unknown, b: unknown): boolean => {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 0.004;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => sameNumbers((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
};
/** The points of a shape as shares of its box. */
const pointsOf = (content: VectorContent) => {
  const box = shapeFrame(content), at = ({ x, y }: { x: number; y: number }) => [(x - box.x) / (box.w || 1), (y - box.y) / (box.h || 1)];
  return content.shapes.map(({ path }) => path.subpaths.map(({ anchors, closed }) => [closed, anchors.map((anchor) => [at(anchor), anchor.hIn ? at(anchor.hIn) : 0, anchor.hOut ? at(anchor.hOut) : 0])]));
};

/** How much larger a layer is drawn here than over there, for the width of a line or a shadow. */
function ratioOf(from: Layer, to: Layer, canvases: number): number {
  const drawn = (layer: Layer) => Math.sqrt(layer.size.w * layer.size.h / Math.max(1, layerSourceSize(layer).w * layerSourceSize(layer).h));
  if (from.text && to.text) return to.text.fontSize * drawn(to) / (from.text.fontSize * drawn(from));
  if (from.vector && to.vector) return frameScale(shapeFrame(to.vector)) * drawn(to) / (frameScale(shapeFrame(from.vector)) * drawn(from));
  return from.type === 'raster' && to.type === 'raster' ? Math.sqrt(to.size.w * to.size.h / (from.size.w * from.size.h)) : canvases;
}

export function sizeWithNews(giver: SizeInHand, receiver: SizeInHand, news: readonly SizeNews[], laid: LaidOut | null, maxTextureSize: number): { readonly document: Document; readonly toDraw: readonly ToDraw[] } {
  const his = giver.document, mine = receiver.document;
  const toDraw: ToDraw[] = [];
  const idHere = new Map(mine.layers.map((layer) => [layerKey(receiver.link, layer.id), layer.id]));
  const keys = { ...receiver.link.keys };
  const renewed = new Map<string, string>();
  const told = new Map<string, { from: Layer; parts: Set<LinkedPart> }>();
  for (const item of news) {
    if (item.kind !== 'part') continue;
    const change = told.get(item.to.id) ?? { from: item.from, parts: new Set<LinkedPart>() };
    change.parts.add(item.part);
    told.set(item.to.id, change);
  }
  const goes = new Map(news.flatMap((item) => (item.kind === 'gone' ? [[item.key, item.to] as const] : []))), gone = new Set([...goes.values()].map(({ id }) => id));
  const canvases = Math.sqrt(mine.width * mine.height / (his.width * his.height));

  let lutAssets = mine.lutAssets;
  const sources = { ...mine.originalEmbeddedSources };
  const looksOf = (effects: Layer['effects']): Layer['effects'] => effects.map((effect) => {
    const asset = effect.type === '3d-lut' && typeof effect.params.assetId === 'string' ? his.lutAssets[effect.params.assetId] : undefined;
    if (!asset) return effect;
    const held = lutAssetForDigest(lutAssets, asset.digest);
    if (held) return { ...effect, params: { ...effect.params, assetId: held.id } };
    const own = lutAssets[asset.id] ? { ...asset, data: asset.data, id: createId('lut') } : asset;
    assertLutAssetAdmission(lutAssets, own);
    lutAssets = cloneLutAssets({ ...lutAssets, [own.id]: own });
    return { ...effect, params: { ...effect.params, assetId: own.id } };
  });
  const bringSource = ({ smartObject }: Layer) => {
    const id = smartObject?.originalSourceId;
    if (id && his.originalEmbeddedSources[id]) sources[id] = his.originalEmbeddedSources[id];
  };
  const cornerScale = Math.min(mine.width, mine.height) / Math.min(his.width, his.height);
  const madeAt = (from: Layer, map: LayerSetMap): { layer: Layer; drawn: boolean } => {
    const plan: AnotherSizePlan = laid?.plan ?? { maps: new Map(), ground: new Set(), front: new Set(), bare: false, needsFill: false };
    const plain = documentInAnotherSize({ ...his, layers: [from] }, mine, { ...plan, maps: new Map([[from.id, map]]) }).layers[0]!;
    const again = redrawn(from, plain, map, maxTextureSize, cornerScale);
    return again ? { layer: again.layer, drawn: true } : { layer: plain, drawn: false };
  };
  const framedMap = (from: Layer, fromFrame: Layer, toFrame: Layer): LayerSetMap | null => {
    const fromBox = photoFrameBox(fromFrame), toBox = photoFrameBox(toFrame);
    const photo = hasOwnPicture(from) ? from : photoInFrame(his.layers, fromFrame);
    if (photo) return refitMap(photo, fromBox, toBox);
    if (!(fromBox.w > 0 && fromBox.h > 0 && toBox.w > 0 && toBox.h > 0)) return null;
    const a = toBox.w / fromBox.w, d = toBox.h / fromBox.h;
    return { a, b: 0, c: 0, d, e: toBox.x - fromBox.x * a, f: toBox.y - fromBox.y * d };
  };
  const mapOf = ({ id }: Layer) => laid?.plan.maps.get(id);
  const byRule = (from: Layer) => { const map = mapOf(from); return map ? madeAt(from, map).layer : null; };

  const changed = (to: Layer): Layer => {
    const change = told.get(to.id);
    if (!change) return to;
    const { from, parts } = change;
    let next = to, picture: ToDraw['picture'] = to.type === 'raster' ? { of: to.id } : null, redraw = false;
    let mask: ToDraw['mask'] = to.hasMask ? { of: to.id } : null;
    if (parts.has('mix')) next = { ...next, opacity: from.opacity, blendMode: from.blendMode, blendIf: from.blendIf, clipToBelow: from.clipToBelow, adjustmentScope: from.adjustmentScope, adjustmentSelection: from.adjustmentSelection };
    if (parts.has('shown')) next = { ...next, visible: from.visible };
    if (parts.has('looks')) next = { ...next, effects: looksOf(from.type === 'raster' ? from.effects : byRule(from)?.effects ?? from.effects) };
    if (parts.has('styles')) {
      const incoming = scaledStyles(from.styles, ratioOf(from, to, canvases));
      const keptReadable = to.text && !incoming.some(isReadableTextStyle) ? to.styles.filter(isReadableTextStyle) : [];
      next = { ...next, styles: keptReadable.length > 0 ? [...keptReadable, ...incoming] : incoming };
    }
    if (from.text && to.text && (parts.has('words') || parts.has('type'))) {
      const agreedType = receiver.link.layers[layerKey(receiver.link, to.id)]?.parts.type;
      const keepAutoInk = Boolean(agreedType && agreedType.own !== agreedType.version.split('~')[0]);
      const updated = fitted(next, saidHere(from.text, to.text, parts, keepAutoInk), mine.layers, mine);
      const scale = Math.sqrt((updated.size.w * updated.size.h) / Math.max(1, layerSourceSize(updated).w * layerSourceSize(updated).h));
      const styles = updated.text ? refitReadableText(updated.styles, to.text, updated.text, scale) : updated.styles;
      next = { ...updated, styles, name: textLayerNameAfterEdit(to.name, to.text.content, parts.has('words') ? from.text.content : to.text.content) };
      picture = 'own'; redraw = true;
    }
    if (from.vector && to.vector && parts.has('shape')) {
      const vector = frameShapeHere(from, to, cornerScale)
        ?? shapeHere(from.vector, to.vector, from.vector.shapes.length !== to.vector.shapes.length || !sameNumbers(pointsOf(from.vector), pointsOf(to.vector)));
      next = (to.hasMask ? null : growShapeLayer(next, vector, mine, maxTextureSize)?.layer) ?? { ...next, vector };
      picture = 'own'; redraw = true;
    }
    if (parts.has('picture')) {
      const { h, w } = layerSourceSize(from), old = layerSourceSize(to);
      const fromFrame = from.clipToBelow ? clippingBaseForLayer(his.layers, from.id) : null;
      const toFrame = to.clipToBelow ? clippingBaseForLayer(mine.layers, to.id) : null;
      const framed = isPhotoFrame(fromFrame) && isPhotoFrame(toFrame)
        ? mappedLayer(from, refitMap(from, photoFrameBox(fromFrame), photoFrameBox(toFrame))) : null;
      const rule = framed ?? (laid?.plan.ground.has(from.id) ? byRule(from) : null);
      const scale = Math.min(to.size.w / w, to.size.h / h), size = { w: w * scale, h: h * scale };
      const frame = w === old.w && h === old.h ? {} : rule ? { offset: rule.offset, quad: rule.quad, rotation: rule.rotation, size: rule.size }
        : to.quad ? {} : { size, offset: { x: to.offset.x + (to.size.w - size.w) / 2, y: to.offset.y + (to.size.h - size.h) / 2 } };
      next = { ...next, ...frame, name: from.name, smartObject: from.smartObject, sourceProvenance: from.sourceProvenance, aiMade: from.aiMade, sourceSize: { w, h } };
      bringSource(from);
      picture = { of: from.id }; redraw = true;
    }
    if (parts.has('mask')) {
      const { hasMask, maskEnabled, maskLinked, maskProperties } = byRule(from) ?? from, map = mapOf(from);
      next = { ...next, hasMask, maskEnabled, maskLinked, maskProperties };
      mask = hasMask ? { of: from.id, ...(from.type !== 'raster' && map ? { map } : {}) } : null;
      redraw = true;
    }
    if (!redraw) return next;
    const id = createId('layer');
    renewed.set(to.id, id);
    keys[id] = layerKey(receiver.link, to.id);
    idHere.set(keys[id], id);
    delete keys[to.id];
    if (next.type === 'raster' || next.hasMask) toDraw.push({ layerId: id, picture, mask });
    return { ...next, id };
  };

  const parentHere = (from: Layer): string | null => {
    for (let at = from.parentId, steps = 0; at && steps < 64; steps += 1) {
      const id = idHere.get(layerKey(giver.link, at));
      if (id && layers.some((layer) => layer.id === id)) return id;
      at = his.layers.find((layer) => layer.id === at)?.parentId ?? null;
    }
    return null;
  };
  const past = (group: string) => {
    const own = getLayerAndDescendantIds({ ...mine, layers }, group);
    return layers.reduce((last, layer, index) => (own.has(layer.id) ? index : last), -1) + 1;
  };
  /** Above what it stands on over there, in the same group. */
  const seat = (from: Layer, parentId: string | null): number => {
    const siblings = his.layers.filter((layer) => layer.parentId === from.parentId), at = siblings.indexOf(from);
    const indexOf = (layer: Layer) => layers.findIndex(({ id, parentId: own }) => id === idHere.get(layerKey(giver.link, layer.id)) && own === parentId);
    for (const below of siblings.slice(0, at).reverse()) {
      const index = indexOf(below);
      if (index >= 0) return from.clipToBelow ? past(layers[index]!.id) : insertionIndexAboveClippingRun(layers, layers[index]!.id, parentId);
    }
    const above = siblings.slice(at + 1).map(indexOf).find((index) => index >= 0);
    return above ?? (parentId ? layers.findIndex(({ id }) => id === parentId) + 1 : layers.length);
  };

  const parentOf = new Map(mine.layers.map(({ id, parentId }) => [id, parentId]));
  const stillThere = (parentId: string | null): string | null => {
    let id = parentId;
    while (id && gone.has(id)) id = parentOf.get(id) ?? null;
    return id && (renewed.get(id) ?? id);
  };
  let layers = mine.layers.filter(({ id }) => !gone.has(id)).map(changed);
  layers = layers.map((layer) => (stillThere(layer.parentId) === layer.parentId ? layer : { ...layer, parentId: stillThere(layer.parentId) }));

  const fresh = news.flatMap((item) => (item.kind === 'new' ? [item.from] : []));
  const seats = seatsForNew(fresh, giver, laid, layers, goes, idHere, mine);
  const isNew = new Set(fresh.map(({ id }) => id));
  const moves = (from: Layer) => { const id = isNew.has(from.id) ? undefined : idHere.get(layerKey(giver.link, from.id)); return id !== undefined && [...told.values()].some((change) => change.from === from && change.parts.has('group')); };
  const freshTextIds = new Set<string>();
  const freshTextMaps = new Map<string, LayerSetMap>();
  // A group goes first, so that what belongs in it finds it.
  for (const from of [...his.layers.filter(({ type }) => type === 'group'), ...his.layers.filter(({ type }) => type !== 'group')]) {
    if (!isNew.has(from.id) && !moves(from)) continue;
    const parentId = parentHere(from);
    if (!isNew.has(from.id)) {
      const id = idHere.get(layerKey(giver.link, from.id))!, block = getLayerAndDescendantIds({ ...mine, layers }, id);
      if (parentId && block.has(parentId)) continue;
      const taken = layers.filter((layer) => block.has(layer.id)).map((layer) => (layer.id === id ? { ...layer, parentId } : layer));
      layers = layers.filter((layer) => !block.has(layer.id));
      layers.splice(seat(from, parentId), 0, ...taken);
      continue;
    }
    const base = from.clipToBelow ? clippingBaseForLayer(his.layers, from.id) : null;
    const toBaseId = base ? idHere.get(layerKey(giver.link, base.id)) : undefined;
    const toBase = toBaseId ? layers.find((other) => other.id === toBaseId) : undefined;
    const map = (isPhotoFrame(base) && isPhotoFrame(toBase) ? framedMap(from, base, toBase) : null) ?? seats.get(from.id);
    const made = map ? madeAt(from, map) : { layer: from, drawn: false };
    const id = createId('layer'), key = layerKey(giver.link, from.id);
    const layer: Layer = { ...made.layer, id, parentId, effects: looksOf(made.layer.effects), clipToBelow: toBase !== undefined };
    layers.splice(seat(from, parentId), 0, layer);
    keys[id] = key;
    idHere.set(key, id);
    bringSource(from);
    if (layer.text && map) {
      freshTextIds.add(id);
      freshTextMaps.set(id, map);
    }
    if (from.type === 'raster' || from.hasMask) {
      toDraw.push({ layerId: id, picture: from.type !== 'raster' ? null : made.drawn ? 'own' : { of: from.id },
        mask: from.hasMask ? { of: from.id, ...(from.type !== 'raster' && map ? { map } : {}) } : null });
    }
  }

  if (freshTextIds.size > 0 && laid?.calm && laid.plan.ground.size > 0) {
    const restyleMaps = new Map<string, LayerSetMap>(freshTextMaps);
    for (const groundId of laid.plan.ground) {
      const groundMap = laid.plan.maps.get(groundId);
      if (groundMap) restyleMaps.set(groundId, groundMap);
    }
    const restyled = restyleWordsForAnotherSize({ ...mine, layers }, restyleMaps, laid.plan.ground, laid.calm, freshTextIds);
    if (restyled.layers !== layers) {
      const byId = new Map(layers.map((layer) => [layer.id, layer]));
      layers = restyled.layers;
      for (let i = 0; i < toDraw.length; i += 1) {
        const entry = toDraw[i]!;
        if (!freshTextIds.has(entry.layerId)) continue;
        const afterLayer = layers.find((layer) => layer.id === entry.layerId);
        const beforeLayer = byId.get(entry.layerId);
        if (afterLayer?.text && beforeLayer?.text && afterLayer.text.color !== beforeLayer.text.color) {
          toDraw[i] = { ...entry, picture: 'own' };
        }
      }
    }
  }

  const at = mine.layers.findIndex(({ id }) => id === mine.activeLayerId);
  const active = mine.layers.slice(0, at + 1).reverse().map(({ id }) => renewed.get(id) ?? id).find((id) => layers.some((layer) => layer.id === id)) ?? null;
  const document = replaceLayers({ ...mine, lutAssets, originalEmbeddedSources: cloneEmbeddedSources(sources), sizeLink: { ...receiver.link, keys } }, layers, active);
  return { document, toDraw };
}

/**
 * Where new things go: where the rule puts them, or on the same plate, and if something stands there now, in the nearest
 * free room, smaller if need be. What belongs together, such as the words on a badge, stays together. One that comes for a
 * layer that `goes`, such as words for the picture made of them, stands where that one stood.
 */
function seatsForNew(fresh: readonly Layer[], giver: SizeInHand, laid: LaidOut | null, here: readonly Layer[], goes: ReadonlyMap<string, Layer>, idHere: ReadonlyMap<string, string>, canvas: FrameSize): Map<string, LayerSetMap> {
  const seats = new Map<string, LayerSetMap>();
  const sets = new Map<LayerSetMap, Layer[]>(), taken: ContentBox[] = [];
  for (const layer of fresh) {
    const map = laid?.plan.maps.get(layer.id), old = goes.get(layerKey(giver.link, layer.id)), box = laid?.boxOf(layer);
    if (map && old && box && stands(old)) {
      const was = layerContentBounds(old), scale = Math.min(was.w / box.w, was.h / box.h), align = (layer.text ?? old.text)?.align;
      seats.set(layer.id, evenMap(scale, was.x + (was.w - box.w * scale) * (align === 'center' ? 0.5 : align === 'right' ? 1 : 0) - box.x * scale, was.y - box.y * scale));
      taken.push(was);
    } else if (map) sets.set(map, [...sets.get(map) ?? [], layer]);
  }
  const twins = new Map(giver.document.layers.map((layer) => [idHere.get(layerKey(giver.link, layer.id)), layer]));
  const short = Math.min(canvas.width, canvas.height), air = 0.02 * short;
  for (const [rule, members] of sets) {
    const own = unionBox(members.flatMap((layer) => (stands(layer) ? laid!.boxOf(layer) ?? [] : [])));
    const put = (map: LayerSetMap) => { for (const { id } of members) seats.set(id, map); if (own) taken.push(mapped(own, map)); };
    // A strip across the picture, a shade over it or the photo under it lies where the rule has it.
    if (!own || rule.a !== rule.d || fills(own, giver.document)) { put(rule); continue; }
    const rivals = [...taken];
    let plate: { there: ContentBox; here: ContentBox } | null = null;
    for (const layer of here) {
      if (!stands(layer)) continue;
      const box = layerContentBounds(layer), twin = twins.get(layer.id), there = twin ? laid!.boxOf(twin) : null;
      if (fills(box, canvas)) continue;
      const shared = there ? common(there, own) : 0;
      if (there && shared > 0.9 * areaOf(own) && (!plate || areaOf(there) < areaOf(plate.there))) plate = { there, here: box };
      // What it lies on over there may lie under it here too.
      if (!there || shared <= 0.02 * Math.min(areaOf(there), areaOf(own))) rivals.push(box);
    }
    const room = plate?.here ?? { x: 0, y: 0, w: canvas.width, h: canvas.height };
    const cost = (box: ContentBox) => (rivals.reduce((sum, rival) => sum + common({ x: box.x - air, y: box.y - air, w: box.w + 2 * air, h: box.h + 2 * air }, rival), 0) + areaOf(box) - common(box, room)) / areaOf(box);
    const to = (box: ContentBox) => evenMap(box.w / own.w, box.x - own.x * box.w / own.w, box.y - own.y * box.w / own.w);
    const wanted = [mapped(own, rule)];
    if (plate) {
      const { here: now, there } = plate, scale = Math.min(now.w / there.w, now.h / there.h), w = own.w * scale, h = own.h * scale;
      wanted.push({ x: now.x + (now.w - w) * shareOf(own.x - there.x, own.w, there.w), y: now.y + (now.h - h) * shareOf(own.y - there.y, own.h, there.h), w, h });
    }
    const free = wanted.find((box) => cost(box) < 0.02);
    if (free) { put(free === wanted[0] ? rule : to(free)); continue; }
    const start = wanted.at(-1)!;
    let best = { score: 10 * cost(start), box: start };
    for (const size of [1, 0.85, 0.7, 0.55, 0.4]) {
      const w = start.w * size, h = start.h * size;
      if (w > room.w || h > room.h) continue;
      for (let row = 0; row <= 24; row += 1) for (let column = 0; column <= 24; column += 1) {
        const box = { x: room.x + (room.w - w) * column / 24, y: room.y + (room.h - h) * row / 24, w, h };
        const score = 10 * cost(box) + Math.hypot(middleX(box) - middleX(start), middleY(box) - middleY(start)) / short + 1.5 * (1 - size);
        if (score < best.score) best = { score, box };
      }
    }
    put(to(best.box));
  }
  return seats;
}
