import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { buildLayerSequence, type LayerSequenceEntry } from '@/model/LayerClipping';

import { BLEND_F, getBlendModeDefinition } from './blendModes';
import { passThroughGroupEligible, passThroughGroupNeedsMix } from './groupCompositing';
import { styledPhotoPart, type PhotoPart, type StylePart } from './layerPhotoPart';
import { isStyleBeyondRim } from './rimPainter';

/** Where one entry of the layer list is drawn, and in words what it does to the photo beyond that. */
export interface EntryReach {
  readonly part: PhotoPart;
  readonly beyond: string;
}

/** The last picture's layer list: what each entry was, and where it was drawn (null: anywhere). */
export interface DrawnEntries {
  readonly keys: readonly string[];
  readonly reach: readonly (EntryReach | null)[];
}

export interface EntryReachSources {
  /** The layer as it is drawn: one with effects may be drawn larger than it is. */
  drawnLayer(layer: Layer): Layer;
  /** Whether its styles are painted once inside and once outside a smooth rim. */
  hasTwoSides(layer: Layer): boolean;
}

/** More of the photo than this is drawn again as a whole. */
const MOST_OF_PHOTO = 0.5;

const enabledStyles = (layer: Layer): Layer['styles'] => layer.type === 'raster' && Array.isArray(layer.styles) ? layer.styles.filter((style) => style.enabled) : [];

/**
 * How many styles are laid over the photo beyond the layer's part of it, where they are clear. Each changes a half-clear
 * pixel there by its rounding, so a part of the photo can only be drawn again while this number stays.
 */
export function stylesOverPhoto(styles: Layer['styles'], outsideRim: boolean): number {
  return styles.filter((style) => outsideRim ? isStyleBeyondRim(style) : style.type !== 'bevel-emboss').length;
}

/** Dissolve decides by chance what shows, so a layer drawn larger than it is may leave a stray pixel where it is clear. */
const dissolves = (layer: Layer): boolean => layer.blendMode !== 'pass-through' && getBlendModeDefinition(layer.blendMode).fIndex === BLEND_F.DISSOLVE;
const dissolvesPastItself = (layer: Layer): boolean => dissolves(layer) && (layer.type === 'group' || layer.effects.some((effect) => effect.enabled));

/** Whether a stray pixel may lie anywhere: a group and a finished clipping run are laid over the whole photo. */
function dissolvesOverPhoto(layer: Layer, clipped: readonly Layer[], document: Document): boolean {
  if (!layer.visible || layer.opacity <= 0) return false;
  if (dissolvesPastItself(layer) || (clipped.length > 0 && dissolves(layer))) return true;
  if (clipped.some((member) => dissolvesOverPhoto(member, [], document))) return true;
  return layer.type === 'group' && buildLayerSequence(document.layers.filter((child) => child.parentId === layer.id))
    .some((entry) => entry.kind === 'layer' ? dissolvesOverPhoto(entry.layer, [], document) : dissolvesOverPhoto(entry.base, entry.clipped, document));
}

function sequenceReach(layers: readonly Layer[], document: Document, sources: EntryReachSources): EntryReach | null {
  let box = null as PhotoPart | null;
  const beyond: string[] = [];
  for (const entry of buildLayerSequence(layers)) {
    const { visible, opacity } = entry.kind === 'layer' ? entry.layer : entry.base;
    if (!visible || opacity <= 0) continue;
    const reach = entryReach(entry, document, sources);
    if (!reach) return null;
    box = box ? around(box, reach.part) : reach.part;
    beyond.push(reach.beyond);
  }
  return { part: box ?? { x: 0, y: 0, width: 0, height: 0 }, beyond: beyond.join(',') };
}

export function entryReach(entry: LayerSequenceEntry, document: Document, sources: EntryReachSources): EntryReach | null {
  const layer = entry.kind === 'layer' ? entry.layer : entry.base;
  if (dissolvesOverPhoto(layer, entry.kind === 'clipping-run' ? entry.clipped : [], document)) return null;
  const mode = `${layer.blendMode}@${layer.opacity}`;
  if (layer.type === 'group') {
    // They are made on the whole photo, and may reach all of it.
    if (layer.effects.some((effect) => effect.enabled)) return null;
    const children = document.layers.filter((child) => child.parentId === layer.id);
    const eligible = passThroughGroupEligible(layer, 'full', children);
    // A pass-through group's mask varies coverage across the whole photo, so any pixel's rounding may move when it changes.
    if (eligible && layer.hasMask && layer.maskEnabled) return null;
    const inside = sequenceReach(children, document, sources);
    // Opacity, a mask or Blend If ends direct pass-through: the group is then mixed or laid over the photo as one step.
    const through = entry.kind === 'layer' && eligible && !passThroughGroupNeedsMix(layer);
    return inside && { part: inside.part, beyond: `${entry.kind}[${through ? 'through' : mode}:${inside.beyond}]` };
  }
  if (layer.type !== 'raster') return null;
  const styles = enabledStyles(layer), drawn = sources.drawnLayer(layer);
  const part = styledPhotoPart(drawn, styles, document);
  if (!part) return null;
  // A layer alone leaves the photo beyond its own box untouched. The clipped ones show only where their base does.
  const rim = styles.length > 0 && sources.hasTwoSides(drawn);
  const beyond = entry.kind === 'clipping-run' ? `run:${mode}:${rim && styles.some(isStyleBeyondRim) ? 2 : rim ? 1 : 0}`
    : styles.length > 0 ? `${stylesOverPhoto(styles, rim)}@${layer.opacity}` : '';
  return { part, beyond };
}

function around(a: PhotoPart, b: PhotoPart): PhotoPart {
  if (a.width <= 0) return b;
  if (b.width <= 0) return a;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

/** The only part of the photo in which two layer lists differ, or null when it is most of it or cannot be told. */
export function changedPhotoPart(before: DrawnEntries, after: DrawnEntries, { width, height }: Pick<Document, 'width' | 'height'>): PhotoPart | null {
  const most = Math.min(before.keys.length, after.keys.length);
  let from = 0, same = 0;
  while (from < most && before.keys[from] === after.keys[from]) from += 1;
  while (same < most - from && before.keys.at(-1 - same) === after.keys.at(-1 - same)) same += 1;
  const was = before.reach.slice(from, before.reach.length - same), is = after.reach.slice(from, after.reach.length - same);
  const beyond = (list: typeof was) => list.map((reach) => reach?.beyond).filter(Boolean).join('|');
  if (was.length + is.length === 0 || beyond(was) !== beyond(is)) return null;
  let part = null as PhotoPart | null;
  for (const reach of [...was, ...is]) {
    if (!reach) return null;
    part = part ? around(part, reach.part) : reach.part;
  }
  return part && part.width > 0 && part.width * part.height <= MOST_OF_PHOTO * width * height ? part : null;
}

/** A clipping run's own picture as one layer: only its base's mode, opacity and Blend If are left to apply. */
export function finishedRun(base: Layer, { width, height }: Pick<Document, 'width' | 'height'>): Layer {
  return {
    ...base,
    adjustmentScope: 'backdrop',
    blendMode: base.blendMode === 'pass-through' ? 'normal' : base.blendMode,
    clipToBelow: false,
    effects: [],
    hasMask: false,
    maskEnabled: false,
    offset: { x: 0, y: 0 },
    rotation: 0,
    size: { w: width, h: height },
    styles: [],
  };
}

/**
 * The part of the photo a clipping run is drawn in, or null for all of it. The run shows only where its base does. What
 * is clipped to it must draw a part of the photo as it draws all of it: photos do, and adjustments that go by a pixel's
 * colour alone; one with styles, a group, or Dissolve with an effect needs the photo's size.
 */
export function clippingRunPart(base: Layer, clipped: readonly Layer[], styles: Layer['styles'], document: Document, byColour: (effects: Layer['effects']) => boolean): StylePart | null {
  if (base.type !== 'raster') return null;
  const fits = clipped.every((layer) => !layer.visible || layer.opacity <= 0
    || (layer.type === 'raster' ? enabledStyles(layer).length === 0 && !dissolvesPastItself(layer) : layer.type === 'adjustment' && !(layer.hasMask && layer.maskEnabled) && byColour(layer.effects)));
  const part = fits ? styledPhotoPart(base, styles, document) : null;
  return part && { ...part, photo: { width: document.width, height: document.height } };
}
