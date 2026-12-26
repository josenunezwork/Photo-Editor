/**
 * The words and pictures, such as a logo, that a person puts on the photo by hand while recording. However often one is
 * moved, turned, sized, styled or typed again, it is repeated as one step, as it was left. Read from the layers before
 * and after each command, so it does not matter which tool or key changed them.
 */

import { historyRecordedWitnessV1, readHistoryRecipeMintWitnessV1, readHistoryRecordedPayloadV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import type { HistoryRecipeRangeV1 } from '@/lib/automation/recipe/historyRecipeRecorder';
import type { AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';
import { RECORDED_AUTOMATION_LIMITS, type RecordedPlaceV1, type RecordedPutOnV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import type { RecordedHandStepV1, RecordedHandWorkV1 } from '@/lib/automation/recorded/recordedFromHistory';
import { layerContentBounds, layerContentCorners, layerContentSourceBox, unionBox, type ContentBox } from '@/lib/layer/layerContentBounds';
import { rotatePointAround, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import type { Command } from '@/state/history';
import { scaleTextContentUniformly } from '@/state/textStateHelpers';

/** The photo before and after a command. */
export interface RecordedChangeV1 {
  readonly before: Document;
  readonly after: Document;
}

/** A picture's own pixels as they were when it was last seen, or null when they were not kept. */
export type RecordedPictureOfV1 = (layer: Layer) => Readonly<{
  /** The part of the layer that holds them, in its source pixels. */
  box: ContentBox;
  /** As a PNG in base64, sharp enough to be drawn `shown` large; null when that takes more than `maxChars`. */
  png: (shown: Readonly<{ width: number; height: number }>, maxChars: number) => string | null;
}> | null;

export interface RecordedHandsV1 extends RecordedHandWorkV1 {
  /** The words and pictures on the photo now that were put there while recording. */
  readonly layers: readonly Layer[];
  /** The commands that drew on such a picture. */
  readonly drawn: ReadonlySet<number>;
}

interface PutOn {
  readonly id: string;
  /** Null once it was deleted. */
  layer: Layer | null;
  /**
   * The photo as its last own command left it, and that command's place in History; or the photo that a later crop left,
   * and the place after it, when the crop kept all of the layer. On a photo of another shape the crop could cut it.
   */
  on: Document;
  index: number;
  /** How many times the photo had been cut or made another size by then. */
  frame: number;
  readonly entries: number[];
}

const isPicture = (layer: Layer): boolean => layer.type === 'raster' && !layer.text;

/** Whether a command cut into the photo and will do so on others. */
function isCrop(command: Command, { after, before }: RecordedChangeV1): boolean {
  const kind = readHistoryRecordedPayloadV1(historyRecordedWitnessV1(command), command)?.payload.kind
    ?? readHistoryRecipeMintWitnessV1(command.recipeMintWitness, command)?.step.type;
  return kind === 'crop' || (kind === 'resize-canvas' && (after.width < before.width || after.height < before.height));
}

/** Whether all that is seen of a layer lies on the photo. */
function isAllOn(layer: Layer, { height, width }: Document): boolean {
  const { h, w, x, y } = layerContentBounds(layer);
  return x >= -0.5 && y >= -0.5 && x + w <= width + 0.5 && y + h <= height + 0.5;
}

/** The layers a command added, changed or removed, and whether it put the others in another order. */
function touchedBy({ after, before }: RecordedChangeV1, isOwn: (id: string) => boolean): Readonly<{ ids: readonly string[]; isRestacked: boolean }> {
  const was = new Map(before.layers.map((layer) => [layer.id, layer])), is = new Map(after.layers.map((layer) => [layer.id, layer]));
  const changed = after.layers.filter((layer) => {
    const old = was.get(layer.id);
    return old !== layer && (!old || JSON.stringify(old) !== JSON.stringify(layer));
  });
  const order = (from: readonly Layer[], other: ReadonlyMap<string, Layer>) => from.filter(({ id }) => other.has(id) && !isOwn(id)).map(({ id }) => id).join();
  return { ids: [...changed.map(({ id }) => id), ...before.layers.filter(({ id }) => !is.has(id)).map(({ id }) => id)],
    isRestacked: order(before.layers, is) !== order(after.layers, was) };
}

/** Whether nothing is seen of a layer: it is hidden, clear or empty, or a group around it is hidden. */
export function isUnseen(layer: Layer, on: Document): boolean {
  for (let part: Layer | undefined = layer, left = on.layers.length; part && left > 0; left -= 1) {
    if (!part.visible || part.opacity === 0) return true;
    const { parentId }: Layer = part;
    part = on.layers.find(({ id }) => id === parentId);
  }
  return layer.text !== undefined && !layer.text.content.trim();
}

/** Whether a layer shows as its own pixels or words with its styles and nothing else: that is what a step can say. */
function isPlain(layer: Layer, on: Document): boolean {
  if (layer.quad || layer.clipToBelow || layer.blendIf || (layer.hasMask && layer.maskEnabled) || layer.effects.some(({ enabled }) => enabled)) return false;
  for (let { parentId } = layer, left = on.layers.length; parentId && left > 0; left -= 1) {
    const group = on.layers.find(({ id }) => id === parentId);
    if (!group) return true;
    if (group.opacity !== 1 || (group.hasMask && group.maskEnabled) || group.effects.length > 0 || group.styles.some(({ enabled }) => enabled)
      || (group.blendMode !== 'normal' && group.blendMode !== 'pass-through')) return false;
    ({ parentId } = group);
  }
  return true;
}

const overlaps = (a: ContentBox, b: ContentBox): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

interface Lying {
  readonly place: RecordedPlaceV1;
  readonly middle: Point;
  readonly angle: number;
  /** Its size before it is turned. */
  readonly width: number;
  readonly height: number;
}

/** Where the part `source` of a layer lies on the photo; null when it is off it. */
function lyingAt(layer: Layer, corners: readonly Point[], { height: photoHeight, width: photoWidth }: Document): Lying | null {
  const [a, b, c, d] = corners as [Point, Point, Point, Point];
  const width = Math.hypot(b.x - a.x, b.y - a.y), height = Math.hypot(d.x - a.x, d.y - a.y), middle = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 };
  const turned = Math.atan2(b.y - a.y, b.x - a.x), angle = Math.abs(turned) < 1e-6 ? 0 : turned;
  if (!(width >= 1 && height >= 1) || middle.x < 0 || middle.y < 0 || middle.x > photoWidth || middle.y > photoHeight) return null;
  const across = Math.abs(Math.cos(angle)) * width + Math.abs(Math.sin(angle)) * height, down = Math.abs(Math.sin(angle)) * width + Math.abs(Math.cos(angle)) * height;
  const styles = layer.styles.filter(({ enabled }) => enabled).map(({ params, type }) => ({ type, params: { ...params } }));
  if (styles.length > RECORDED_AUTOMATION_LIMITS.maxLayerStyles) return null;
  return { middle, angle, width, height, place: {
    of: { width: photoWidth, height: photoHeight }, box: { x: middle.x - across / 2, y: middle.y - down / 2, width: across, height: down },
    ...(angle !== 0 ? { angle } : {}), ...(layer.opacity !== 1 ? { opacity: layer.opacity } : {}),
    ...(layer.blendMode !== 'normal' ? { blendMode: layer.blendMode } : {}), ...(styles.length > 0 ? { styles } : {}),
  } };
}

type Said = Readonly<{ literal: AutomationRecipeStep; placed: RecordedPutOnV1 }>;

function textStep(layer: Layer, on: Document): Said | null {
  const lying = lyingAt(layer, layerContentCorners(layer), on), source = layerSourceSize(layer);
  if (!lying || !layer.text) return null;
  const across = layer.size.w / source.w, down = layer.size.h / source.h, scale = Math.abs(across - 1) < 1e-6 && Math.abs(down - 1) < 1e-6 ? 1 : Math.sqrt(across * down);
  // Letters made wider or taller than they were drawn have no size of their own.
  const text = Math.abs(across - down) > 0.005 * scale ? null : scale === 1 ? layer.text : scaleTextContentUniformly(layer.text, scale);
  if (!text) return null;
  const { align, bold, color, content, italic, x: _x, y: _y, ...lettering } = text, { angle, middle, place } = lying;
  const box = layerContentSourceBox(layer) ?? { x: 0, y: 0, ...source }, position = { x: Math.round(middle.x + 1e-6), y: Math.round(middle.y + 1e-6) };
  const turnedBack = rotatePointAround({ x: middle.x - position.x, y: middle.y - position.y }, { x: 0, y: 0 }, -angle);
  return {
    literal: { type: 'add-text-layer', text: { content, bold, color, fontSize: text.fontSize, italic, position, ...(align === 'justify' ? {} : { align }) } },
    placed: { ...place,
      at: { x: (layer.text.x - box.x - box.w / 2) * scale + turnedBack.x, y: (layer.text.y - box.y - box.h / 2) * scale + turnedBack.y },
      // Without the settings that are not set.
      lettering: JSON.parse(JSON.stringify({ ...lettering, ...(align === 'justify' ? { align } : {}) })) },
  };
}

function pictureStep(layer: Layer, on: Document, pictureOf: RecordedPictureOfV1, maxChars: number): Said | null {
  const picture = pictureOf(layer);
  if (!picture) return null;
  const { x, y, w, h } = picture.box;
  const corners = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }].map((point) => trySourceToDocumentPoint(layer, point));
  const lying = corners.every((point) => point !== null) ? lyingAt(layer, corners as Point[], on) : null;
  const size = lying && { width: lying.width, height: lying.height }, png = size && picture.png(size, maxChars), name = layer.name.replace(/\s+/g, ' ').trim();
  return png ? { literal: { type: 'operator-note', note: `Place image "${name.length > 40 ? name.slice(0, 39) + '…' : name}"` }, placed: { ...lying.place, png, size } } : null;
}

/**
 * What the commands of `range` put on the photo by hand. `changes` holds the photo before and after each of them; one
 * it does not know is left to be read as any other. `shown` is the photo as it is now.
 */
export function recordedHandsV1(entries: readonly Command[], { endIndex, startIndex }: HistoryRecipeRangeV1, changes: WeakMap<Command, RecordedChangeV1>,
  shown: Document, pictureOf: RecordedPictureOfV1): RecordedHandsV1 {
  const all: PutOn[] = [], own = new Map<string, PutOn>(), drawn = new Set<number>();
  let frame = 0, start: Document | null = null;
  for (let index = startIndex; index <= endIndex; index += 1) {
    const command = entries[index]!, change = changes.get(command);
    if (!change) continue;
    const { after, before } = change, payload = readHistoryRecordedPayloadV1(historyRecordedWitnessV1(command), command)?.payload;
    start ??= before;
    if (payload?.kind === 'crop' || before.width !== after.width || before.height !== after.height) {
      frame += 1;
      if (isCrop(command, change)) for (const put of own.values()) {
        const layer = after.layers.find(({ id }) => id === put.id);
        if (layer && isAllOn(layer, after)) Object.assign(put, { layer, on: after, index: index + 1, frame });
      }
      continue;
    }
    const placed = payload?.kind === 'place-image' ? payload.layerIds : [];
    const isNew = (id: string) => !before.layers.some((layer) => layer.id === id) && after.layers.some((layer) => layer.id === id && (layer.text !== undefined || placed.includes(id)));
    const { ids, isRestacked } = touchedBy(change, (id) => own.has(id));
    const layerNow = (id: string) => after.layers.find((layer) => layer.id === id) ?? null;
    const active = ids.length === 0 && !isRestacked && !payload && !command.recipeMintWitness ? own.get(after.activeLayerId ?? '') : undefined;
    if (active && isPicture(active.layer!)) {
      // Brush, Eraser, Fill and the like change no layer, only the pixels of the active one.
      drawn.add(index);
      Object.assign(active, { on: after, index, frame });
      active.entries.push(index);
      continue;
    }
    if (ids.length > 0 && !isRestacked && ids.every((id) => own.has(id) ? !layerNow(id) || isPicture(layerNow(id)!) === isPicture(own.get(id)!.layer!) : isNew(id))) {
      for (const id of ids) {
        const known = own.get(id) ?? { id, layer: null, on: after, index, frame, entries: [] };
        if (!own.has(id)) { own.set(id, known); all.push(known); }
        Object.assign(known, { layer: layerNow(id), on: after, index, frame });
        known.entries.push(index);
        if (!known.layer) own.delete(id);
      }
      continue;
    }
    // Merged, turned into pixels or changed with the photo itself: it repeats as it was before that, which is named.
    for (const id of ids) if (own.has(id) && (!layerNow(id) || isPicture(layerNow(id)!) !== isPicture(own.get(id)!.layer!))) own.delete(id);
  }

  const pictureIds = new Set(all.flatMap(({ id, layer }) => (layer && isPicture(layer) ? [id] : [])));
  const isPixels = (layer: Layer) => isPicture(layer) && !layer.vector && layer.visible && !pictureIds.has(layer.id);
  // Showing and hiding a layer are no commands: what counts is how the photo is now.
  const isSeen = ({ layer, on }: PutOn) => {
    const now = shown.layers.find(({ id }) => id === layer!.id);
    return now ? !isUnseen(now, shown) : !isUnseen(layer!, on);
  };
  const seen = all.filter((put): put is PutOn & { layer: Layer } => put.layer !== null && isSeen(put));
  const isBehindPhoto = ({ id, on }: PutOn) => {
    const { layers } = shown.layers.some((layer) => layer.id === id) ? shown : on, at = layers.findIndex((layer) => layer.id === id);
    return layers.slice(at + 1).some((over) => isPixels(over) && overlaps(layerContentBounds(over), layerContentBounds(layers[at]!)));
  };
  const pictureCount = seen.filter(({ layer }) => isPicture(layer)).length;
  const saidOf = new Map(seen.map((put) => [put, !isPlain(put.layer, put.on) || isBehindPhoto(put) ? null : put.layer.text ? textStep(put.layer, put.on)
    : pictureStep(put.layer, put.on, pictureOf, Math.floor(RECORDED_AUTOMATION_LIMITS.maxPictureChars / pictureCount))]));

  const steps = new Map<number, RecordedHandStepV1[]>(), left = new Set<number>(), said = new Set<number>();
  for (const [put, step] of saidOf) if (!step) for (const index of put.entries) left.add(index);
  for (const { entries: of } of all) for (const index of of) if (!left.has(index)) said.add(index);
  // Those on the same frame are drawn together, the lowest layer first, whichever was changed last.
  for (const at of new Set(seen.map((put) => put.frame))) {
    const here = seen.filter((put) => put.frame === at && saidOf.get(put)), last = here.reduce((most, put) => (put.index >= most.index ? put : most), here[0]!);
    if (!last) continue;
    const order = last.on.layers.map(({ id }) => id);
    steps.set(last.index, here.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).map((put) => ({ historyIndex: put.index, ...saidOf.get(put)! })));
  }

  const wasThere = (layer: Layer) => !start || start.layers.some(({ id }) => id === layer.id);
  return {
    steps, said, left, drawn,
    layers: [...own.keys()].flatMap((id) => shown.layers.find((layer) => layer.id === id) ?? []),
    isPhoto: (document, layer) => {
      if (!isPicture(layer) || layer.vector || pictureIds.has(layer.id)) return false;
      const at = document.layers.findIndex(({ id }) => id === layer.id), box = layerContentBounds(layer);
      const under = unionBox(document.layers.slice(0, Math.max(0, at)).filter(isPixels).map(layerContentBounds));
      return (!under || (box.x <= under.x + 1 && box.y <= under.y + 1 && box.x + box.w >= under.x + under.w - 1 && box.y + box.h >= under.y + under.h - 1))
        && (wasThere(layer) || !document.layers.slice(at + 1).some((over) => isPixels(over) && wasThere(over)));
    },
  };
}
