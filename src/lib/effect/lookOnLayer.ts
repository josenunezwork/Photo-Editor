import { getPreset, instantiateOpPresetNodes, opPresetInstanceKey, type LookPhotoAdaptation, type OpPreset } from '@/engine/ops/presets';
import { repairOver, topRepairOver } from '@/lib/layer/repairLayers';
import { layerUnitMap, rebaseAdjustmentAreas, stampAdjustmentAreas, type AdjustmentsAdded } from '@/model/AdjustmentArea';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { replaceLayers, type Document } from '@/model/Document';
import { createAdjustmentLayer, type Layer } from '@/model/Layer';

import { lookNodesEqual } from './lookNodeCompare';
import { captureLookPreset, type LookCaptureRow } from './lookPresetCapture';

/** A Look a person put on a layer. */
export interface LookOnLayer {
  readonly preset: OpPreset;
  readonly strength: number;
  /** The photo as measured without a Look, so the next Look fits the photo and not the Look before it. */
  readonly photo: LookPhotoAdaptation | null;
  readonly nodes: readonly AdjustmentNode[];
}

/** By what its first effect holds. Nothing in a document names the Look an effect came from; `recogniseLook` finds it again in a reopened one. */
const looksPutOn = new Map<string, LookOnLayer>();
let looksPutOnVersion = 0;
const looksPutOnListeners = new Set<() => void>();

function notifyLooksPutOn(): void {
  looksPutOnVersion += 1;
  for (const listener of looksPutOnListeners) listener();
}

export function subscribeLooksPutOn(listener: () => void): () => void {
  looksPutOnListeners.add(listener);
  return () => { looksPutOnListeners.delete(listener); };
}

export function getLooksPutOnVersion(): number { return looksPutOnVersion; }

/** Everything but the eye and the strength, so a Look hidden with the whole stack, or weakened as a whole, is still that Look. */
const contents = (node: AdjustmentNode): string => JSON.stringify({ ...node, enabled: true, opacity: 1 });
const opacityOf = (node: AdjustmentNode | undefined): number => node?.opacity ?? 1;

export function rememberLook(look: LookOnLayer): void {
  if (!look.nodes[0]) return;
  looksPutOn.set(contents(look.nodes[0]), look);
  notifyLooksPutOn();
}

/** Drops remembered layer matches for `presetId` after a saved look is updated, restored or deleted. */
export function forgetLookPreset(presetId: string): void {
  let removed = false;
  for (const [key, entry] of looksPutOn) {
    if (entry.preset.id === presetId) {
      looksPutOn.delete(key);
      removed = true;
    }
  }
  if (removed) notifyLooksPutOn();
}

/** The Look on a layer; null once any of its effects was changed, removed or reordered by hand: that is the person's own work. */
export function lookOnLayer(effects: readonly AdjustmentNode[]): LookOnLayer | null {
  if (looksPutOn.size === 0) return null;
  const held = effects.map(contents);
  for (const first of held) {
    const look = looksPutOn.get(first);
    if (!look) continue;
    const places = look.nodes.map((node) => held.indexOf(contents(node)));
    if (places.some((place, index) => place <= (places[index - 1] ?? -1))) continue;
    const nodes = places.map((place) => effects[place]!);
    const share = opacityOf(nodes[0]) / opacityOf(look.nodes[0]);
    if (nodes.every((node, index) => Math.abs(opacityOf(node) - opacityOf(look.nodes[index]) * share) < 1e-5)
      && (nodes.every((node) => !node.enabled) || nodes.every((node, index) => node.enabled === look.nodes[index]!.enabled))) {
      return { ...look, nodes: nodes.map((node, index) => ({ ...node, enabled: look.nodes[index]!.enabled })), strength: Math.round(look.strength * share * 1e4) / 1e4 };
    }
  }
  return null;
}

/**
 * The layers that may hold the Look seen on this one, from the top: the adjustment layers directly over it, then the
 * layer itself. The repairs of a photo have its Look over them, so it is looked for there too. Over a photo that has other layers under it only those clipped to it count: a Look on the rest would
 * reach those layers too.
 */
export function lookLayers(document: Document, layerId: string): readonly Layer[] {
  const { layers } = document;
  const at = layers.findIndex(({ id }) => id === layerId);
  const own = layers[at];
  if (!own) return [];
  if (own.type === 'group' || own.text || own.vector) return [own];
  const free = own.type === 'adjustment' ? !own.clipToBelow : !layers.slice(0, at).some(({ type, visible }) => visible && type !== 'adjustment');
  const over: Layer[] = [];
  for (const layer of layers.slice(at + 1)) {
    if (layer.type !== 'adjustment' || layer.parentId !== own.parentId || !(free || layer.clipToBelow)) break;
    over.unshift(layer);
  }
  const repair = repairOver(document, own), worn = repair && adjustmentsOver(layers, repair).find(({ effects }) => lookOnLayer(effects));
  return [...(worn ? [worn] : []), ...over, own];
}

/** The adjustment layers directly over this one, from the top. */
function adjustmentsOver(layers: readonly Layer[], under: Layer): readonly Layer[] {
  const after = layers.slice(layers.indexOf(under) + 1), end = after.findIndex(({ parentId, type }) => type !== 'adjustment' || parentId !== under.parentId);
  return (end < 0 ? after : after.slice(0, end)).reverse();
}

/** The layer whose effects hold the Look seen on this one; the layer itself when it wears none. */
export function lookHolder(document: Document, layerId: string): Layer | null {
  const layers = lookLayers(document, layerId);
  return layers.find(({ effects }) => lookOnLayer(effects)) ?? layers.at(-1) ?? null;
}

export const lookSeenOn = (document: Document, layerId: string): LookOnLayer | null => lookOnLayer(lookHolder(document, layerId)?.effects ?? []);

/** What a look saved from this layer is made of: the layer's own adjustments, then those shown over it. */
export function effectsSeenOn(document: Document, layerId: string): readonly AdjustmentNode[] {
  return lookLayers(document, layerId).filter(({ id, visible }) => visible || id === layerId).reverse().flatMap(({ effects, id, opacity }) => (
    // A fainter layer over the photo makes its adjustments fainter; the look has no layer to say so.
    id === layerId || opacity === 1 ? effects : effects.map((node) => ({ ...node, opacity: opacityOf(node) * opacity }))));
}

/** Those of `effectsSeenOn` that a mask or a selected area keeps to a part of the photo. A look has neither, so they would cover all of it. */
export function effectsOnPartOnly(document: Document, layerId: string): ReadonlySet<string> {
  return new Set(lookLayers(document, layerId).flatMap(({ effects, hasMask, maskEnabled, type }) => (
    effects.filter(({ area }) => area || (type === 'adjustment' && hasMask && maskEnabled)).map(({ id }) => id))));
}

export interface CapturedLayerLook {
  readonly rows: readonly LookCaptureRow[];
  readonly partOnly: ReadonlySet<string>;
  /** Portable adjustments covering the whole photo (never masked or selection-scoped). */
  readonly wholePortable: readonly LookCaptureRow[];
  /** Portable adjustments restricted to a mask or selection on this photo. */
  readonly partOnlyPortable: readonly LookCaptureRow[];
  /** Adjustments that cannot be saved in a reusable look (LUTs, fitted ops, unsupported). */
  readonly excluded: readonly LookCaptureRow[];
  /** Save Look's default checkboxes: whole-photo portable rows, or part-only portable rows when none cover the whole photo. */
  readonly included: ReadonlySet<string>;
}

/** Captures the adjustments seen on `layerId`, split into whole-photo portable, part-only portable, and excluded rows. */
export function captureLayerLook(document: Document, layerId: string): CapturedLayerLook {
  const rows = captureLookPreset(effectsSeenOn(document, layerId));
  const partOnly = effectsOnPartOnly(document, layerId);
  const wholePortable: LookCaptureRow[] = [];
  const partOnlyPortable: LookCaptureRow[] = [];
  const excluded: LookCaptureRow[] = [];
  for (const row of rows) {
    if (!row.node) excluded.push(row);
    else if (partOnly.has(row.id)) partOnlyPortable.push(row);
    else wholePortable.push(row);
  }
  const defaultSelected = wholePortable.length > 0 ? wholePortable : partOnlyPortable;
  return {
    rows,
    partOnly,
    wholePortable,
    partOnlyPortable,
    excluded,
    included: new Set(defaultSelected.map((row) => row.id)),
  };
}

/** True when two look definitions carry the same stored adjustments, independent of JSON key order or grain seeds. */
export function sameLookPresetNodes(left: Pick<OpPreset, 'nodes'>, right: Pick<OpPreset, 'nodes'>): boolean {
  return lookNodesEqual(left.nodes, right.nodes);
}

/** True when `worn` is this exact version of `preset`, not an older saved version kept under the same id. */
export function isWearingLookPreset(worn: LookOnLayer | null, preset: OpPreset): boolean {
  if (worn === null || worn.preset.id !== preset.id) return false;
  // Built-in looks are immutable; older reopened documents may wear a former built-in version under the same id.
  if (getPreset(preset.id)) return true;
  return sameLookPresetNodes(worn.preset, preset);
}

/** The effects `preset` brings to the layer. The Look already on it keeps its own, only stronger or weaker. */
export function lookNodes(document: Document, layerId: string, preset: OpPreset, photo: LookPhotoAdaptation | null, strength: number): AdjustmentNode[] {
  const on = lookSeenOn(document, layerId);
  return on && isWearingLookPreset(on, preset)
    ? on.nodes.map((node) => ({ ...node, opacity: Math.min(1, Math.round(opacityOf(node) * strength / on.strength * 1e6) / 1e6) }))
    : instantiateOpPresetNodes(preset, opPresetInstanceKey(document.id, document.revision, layerId, preset.id), on?.photo ?? photo, strength);
}

/**
 * Puts the `nodes` of the Look called `name` where the layer's Look is, or on top when it wears none; no nodes takes the
 * Look off. Nothing else moves. Under adjustment layers a new Look goes over them, in a layer of its own, or they would
 * take back what it does, as a cooler white balance takes the brown out of Sepia. So it does over the repairs of a photo,
 * which would keep the old colors.
 */
export function replaceLook(document: Document, layerId: string, nodes: readonly AdjustmentNode[], name: string): AdjustmentsAdded {
  const holder = lookHolder(document, layerId);
  if (!holder) return { ok: true, document, nodes };
  const { height, width } = document;
  const on = lookOnLayer(holder.effects);
  const isLooks = ({ id }: AdjustmentNode) => on?.nodes.some((node) => node.id === id) ?? false;
  const at = on ? holder.effects.findIndex(isLooks) : holder.effects.length;
  const own = holder.effects.filter((node) => !isLooks(node));
  const isNew = nodes.length > 0 && !nodes.some(isLooks);
  /** Called after its Look, until a person gives it another name. */
  const isNamedAfterLook = holder.type === 'adjustment' && holder.name === on?.preset.label;
  const isLookLayer = isNamedAfterLook && !holder.hasMask && own.length === 0;
  const seen = lookLayers(document, layerId);
  const repair = isNew ? topRepairOver(document, holder) : null, onRepair = repair ? adjustmentsOver(document.layers, repair) : [];
  const over = repair ? onRepair.length > 0 ? onRepair : [repair] : isNew && (isLookLayer || holder.type === 'raster') ? seen.slice(0, seen.indexOf(holder)) : [];
  const clipToBelow = over.length > 0 ? over.every((layer) => layer.clipToBelow) : holder.clipToBelow;
  const layer = over.length > 0 && !isLookLayer
    ? createAdjustmentLayer({ id: 'look-' + nodes[0]!.id, name, width, height, effects: [], parentId: (repair ?? holder).parentId, clipToBelow })
    : { ...holder, clipToBelow, ...(isNew && isNamedAfterLook ? { name, visible: true } : {}) };
  let placed = nodes;
  if (isNew) {
    const stamped = stampAdjustmentAreas(document, layer, nodes);
    if (!stamped.ok) return stamped;
    // With nothing selected now, the new Look covers what the one before it covered.
    const [first] = layer.type === holder.type ? on?.nodes ?? [] : rebaseAdjustmentAreas([...on?.nodes ?? []], layerUnitMap(holder, width, height), layerUnitMap(layer, width, height));
    const area = first?.area;
    placed = area ? stamped.nodes.map((node) => ({ area, ...node })) : stamped.nodes;
  }
  const worn = { ...layer, effects: over.length > 0 ? [...placed] : [...own.slice(0, at), ...placed, ...own.slice(at)] };
  const layers = document.layers.flatMap((candidate): Layer[] => {
    if (candidate === over[0]) return [candidate, worn];
    if (candidate !== holder) return [candidate];
    if (over.length === 0) return isLookLayer && nodes.length === 0 ? [] : [worn];
    if (isLookLayer) return [];
    return [on ? { ...holder, effects: own } : holder];
  });
  // A chosen layer that goes with its Look leaves the photo under it chosen.
  const active = layers.some(({ id }) => id === document.activeLayerId)
    ? document.activeLayerId
    : document.layers.slice(0, document.layers.indexOf(holder)).filter(({ type }) => type !== 'adjustment').at(-1)?.id;
  return { ok: true, document: replaceLayers(document, layers, active), nodes: placed };
}
