/**
 * The one answer to "which part of the photo does this look change?", for the recorder and the agent check. A look
 * applies through its layer's mask or its own area, not through what is selected while it is tuned.
 */
import { passThroughGroupEligibility } from '@/engine/groupCompositing';
import { layerMaskInEffect } from '@/lib/layer/maskProperties';
import { areaMadeFromSelection, areaStayedPut } from '@/model/AdjustmentArea';
import type { AdjustmentArea } from '@/model/adjustmentAreaRecords';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import type { Command } from '@/state/history';
import { commandWroteMask, maskOriginOf } from '@/state/maskOrigins';
import { historyRecordedWitnessV1, readHistoryRecipeMintTransitionV1, readHistoryRecordedPayloadV1 } from './historyRecipeMintWitness';

export type LookAreaLayerRule = 'harmless' | 'must-be-default' | 'checked';

/**
 * Exhaustive allow-list over every `Layer` field: a new field does not compile until it is given a rule here.
 * Any `'must-be-default'` field whose value differs from the layer factory's default makes `lookAreaV1` answer
 * `'inexact'`, both on the look itself and on every ancestor group.
 */
export const LOOK_AREA_LAYER_RULES: Readonly<Record<keyof Layer, LookAreaLayerRule>> = Object.freeze({
  id: 'harmless',
  name: 'harmless',
  locked: 'harmless',
  transparencyLocked: 'harmless',
  collapsed: 'harmless',
  colorLabel: 'harmless',
  sourceProvenance: 'harmless',
  aiMade: 'harmless',
  // Editable lamp positions stored on an Add Light group; rendering comes from its child adjustment layers and masks.
  addedLight: 'harmless',
  // Only read when an older file is opened; nothing is limited by it.
  adjustmentSelection: 'harmless',

  type: 'checked',
  visible: 'checked',
  parentId: 'checked',
  hasMask: 'checked',
  maskEnabled: 'checked',
  // Unlinking only affects future moves; any resulting shift appears in `offset` or `maskProperties.offset`.
  maskLinked: 'checked',
  maskProperties: 'checked',
  effects: 'checked',
  adjustmentScope: 'checked',

  opacity: 'must-be-default',
  blendMode: 'must-be-default',
  offset: 'must-be-default',
  rotation: 'must-be-default',
  sourceSize: 'must-be-default',
  size: 'must-be-default',
  quad: 'must-be-default',
  styles: 'must-be-default',
  smartObject: 'must-be-default',
  blendIf: 'must-be-default',
  text: 'must-be-default',
  vector: 'must-be-default',
  clipToBelow: 'must-be-default',
});

const MUST_BE_DEFAULT_KEYS = (Object.keys(LOOK_AREA_LAYER_RULES) as Array<keyof Layer>)
  .filter((key) => LOOK_AREA_LAYER_RULES[key] === 'must-be-default');

export type LookAreaV1 =
  | Readonly<{ kind: 'whole-photo' }>
  /** Exactly the area its mask was made from: `before.selection` of `entries[entryIndex]` when `fromSelection`. */
  | Readonly<{ kind: 'area'; entryIndex: number; before: Document; fromSelection: boolean }>
  | Readonly<{ kind: 'inexact'; why: LookAreaInexactWhyV1 }>;

/**
 * `mask`: a mask whose area we cannot name. `not-shown`: hidden, off or removed. `merged`: baked into pixels.
 * `opacity` to `layer`: a setting of the look's own layer. `group`: a group around it.
 */
export type LookAreaInexactWhyV1 = 'mask' | 'not-shown' | 'merged' | 'opacity' | 'blend-mode' | 'blend-if' | 'clipped' | 'layer' | 'group';

const OTHER_AREA: LookAreaV1 = Object.freeze({ kind: 'inexact', why: 'mask' });
const GROUPED: LookAreaV1 = Object.freeze({ kind: 'inexact', why: 'group' });
const NOT_SHOWN: LookAreaV1 = Object.freeze({ kind: 'inexact', why: 'not-shown' });
const MERGED: LookAreaV1 = Object.freeze({ kind: 'inexact', why: 'merged' });

function defaultLayerFor(layer: Layer, document: Document): Layer | null {
  const base = { id: '', name: '', width: document.width, height: document.height };
  switch (layer.type) {
    case 'adjustment': return createAdjustmentLayer({ ...base, effects: [] });
    case 'group': return createGroupLayer(base);
    case 'raster': return createRasterLayer(base);
    default: return null;
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => sameValue(value, b[index]));
  }
  const aRecord = a as Record<string, unknown>;
  const bRecord = b as Record<string, unknown>;
  const keys = Object.keys(aRecord);
  return keys.length === Object.keys(bRecord).length && keys.every((key) => key in bRecord && sameValue(aRecord[key], bRecord[key]));
}

const WHY_BY_KEY: Partial<Record<keyof Layer, LookAreaInexactWhyV1>> = {
  opacity: 'opacity', blendMode: 'blend-mode', blendIf: 'blend-if', clipToBelow: 'clipped',
};

/** The layer setting that keeps the look from covering a plain area; null when there is none. */
function settingInTheWay(layer: Layer, document: Document): LookAreaInexactWhyV1 | null {
  const defaults = defaultLayerFor(layer, document);
  if (!defaults) return 'layer';
  const changed = MUST_BE_DEFAULT_KEYS.filter((key) => !sameValue(layer[key], defaults[key]));
  const named = changed.find((key) => WHY_BY_KEY[key]);
  if (named) return WHY_BY_KEY[named]!;
  return changed.length > 0 || layer.adjustmentScope !== defaults.adjustmentScope ? 'layer' : null;
}

/** Adjustment and group masks lie on the canvas; any other layer carries its mask along when it is moved or reshaped. */
function maskStayedPut(layer: Layer, before: Document): boolean {
  if (layer.type === 'adjustment' || layer.type === 'group') return true;
  const was = before.layers.find((each) => each.id === layer.id);
  const place = ({ offset, size, rotation, quad }: Layer) => JSON.stringify([offset.x, offset.y, size, rotation, quad ?? null]);
  return was !== undefined && place(was) === place(layer);
}

/**
 * The step whose starting selection an adjustment's own area was made from. An area that has since moved with its
 * layer, or was made before History began, has no name here. `beforeOf` knows the photo before steps that keep no record;
 * those are asked last.
 */
export function adjustmentAreaOriginV1(document: Document, layer: Layer, area: AdjustmentArea, entries: readonly Command[],
  beforeOf?: (entry: Command) => Document | undefined): LookAreaV1 {
  if (!areaStayedPut(document, layer, area)) return OTHER_AREA;
  const recorded = (entry: Command) => readHistoryRecipeMintTransitionV1(entry.recipeMintWitness, entry)?.before;
  for (const photoBefore of beforeOf ? [recorded, beforeOf] : [recorded]) {
    for (let entryIndex = entries.length - 1; entryIndex >= 0; entryIndex -= 1) {
      const before = photoBefore(entries[entryIndex]!);
      if (before && before.width === document.width && before.height === document.height && areaMadeFromSelection(area, before.selection)) {
        return { kind: 'area', entryIndex, before, fromSelection: true };
      }
    }
  }
  return OTHER_AREA;
}

/**
 * `entries` is the applied History that led to `document`; `nodeId` names one look on the layer. A recording repeats its
 * crops and the canvas sizes a person set, so with `throughCrops` an area made before one is still that area; without it a
 * crop has cut it. `beforeOf` as in `adjustmentAreaOriginV1`.
 */
export function lookAreaV1(document: Document, layerId: string, entries: readonly Command[], nodeId?: string, throughCrops = false,
  beforeOf?: (entry: Command) => Document | undefined): LookAreaV1 {
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  const layer = byId.get(layerId);
  if (!layer) {
    return nodeId !== undefined && entries.some((entry) => entry.rasterizedAdjustments?.some((node) => node.id === nodeId))
      ? MERGED
      : NOT_SHOWN;
  }
  const groups: Layer[] = [];
  for (let parentId = layer.parentId; parentId; ) {
    const group = byId.get(parentId);
    if (!group || groups.includes(group)) return GROUPED;
    groups.push(group);
    parentId = group.parentId;
  }
  if ([layer, ...groups].some((each) => !each.visible)) return NOT_SHOWN;
  if (nodeId !== undefined && !layer.effects.some((effect) => effect.id === nodeId && effect.enabled)) return NOT_SHOWN;

  const own = settingInTheWay(layer, document);
  if (own) return { kind: 'inexact', why: own };
  if (groups.some((group) => settingInTheWay(group, document) || !passThroughGroupEligibility(group).eligible || layerMaskInEffect(group))) return GROUPED;
  const area = nodeId !== undefined ? layer.effects.find((effect) => effect.id === nodeId)?.area : undefined;
  if (area) return layerMaskInEffect(layer) ? OTHER_AREA : adjustmentAreaOriginV1(document, layer, area, entries, beforeOf);
  if (!layerMaskInEffect(layer)) return { kind: 'whole-photo' };
  const { inverted, density, feather, offset } = layer.maskProperties ?? {};
  if (inverted || (density ?? 1) !== 1 || feather || offset?.x || offset?.y) return OTHER_AREA;

  let { width, height } = document;
  for (let entryIndex = entries.length - 1; entryIndex >= 0; entryIndex -= 1) {
    const entry = entries[entryIndex]!;
    const recorded = throughCrops ? readHistoryRecordedPayloadV1(historyRecordedWitnessV1(entry), entry)?.payload : undefined;
    if ((recorded?.kind === 'crop' || (recorded?.kind === 'resize-canvas' && recorded.asked)) && recorded.width === width && recorded.height === height) {
      ({ width, height } = recorded.of);
      continue;
    }
    const origin = maskOriginOf(entry);
    if (origin?.layerId === layerId) {
      const { before, fromSelection } = origin;
      return before.width === width && before.height === height && maskStayedPut(layer, before)
        ? { kind: 'area', entryIndex, before, fromSelection } : OTHER_AREA;
    }
    if (commandWroteMask(entry, layerId)) return OTHER_AREA;
  }
  return OTHER_AREA;
}
