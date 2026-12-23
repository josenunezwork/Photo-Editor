/**
 * The one answer to "which part of the photo does this look change?", for the recorder and the agent check. A look
 * lasts through its layer's mask, not through what is selected while it is tuned, so only the layer is read here.
 */
import { passThroughGroupEligibility } from '@/engine/groupCompositing';
import { layerMaskInEffect } from '@/lib/layer/maskProperties';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import type { Command } from '@/state/history';
import { commandWroteMask, maskOriginOf } from '@/state/maskOrigins';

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
  collapsed: 'harmless',
  colorLabel: 'harmless',
  sourceProvenance: 'harmless',
  // 'ignore' only says that a live selection never limits the layer; its own mask still does.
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

/** `entries` is the applied History that led to `document`; `nodeId` names one look on the layer. */
export function lookAreaV1(document: Document, layerId: string, entries: readonly Command[], nodeId?: string): LookAreaV1 {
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
  if (!layerMaskInEffect(layer)) return { kind: 'whole-photo' };
  const { inverted, density, feather, offset } = layer.maskProperties ?? {};
  if (inverted || (density ?? 1) !== 1 || feather || offset?.x || offset?.y) return OTHER_AREA;

  for (let entryIndex = entries.length - 1; entryIndex >= 0; entryIndex -= 1) {
    const entry = entries[entryIndex]!;
    const origin = maskOriginOf(entry);
    if (origin?.layerId === layerId) {
      const { before, fromSelection } = origin;
      return before.width === document.width && before.height === document.height && maskStayedPut(layer, before)
        ? { kind: 'area', entryIndex, before, fromSelection } : OTHER_AREA;
    }
    if (commandWroteMask(entry, layerId)) return OTHER_AREA;
  }
  return OTHER_AREA;
}
