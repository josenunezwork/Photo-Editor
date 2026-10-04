import { instantiateStylePreset, LAYER_STYLE_PRESETS, type LayerStylePreset } from '@/engine/layerStylePresets';
import type { Document } from '@/model/Document';
import type { Layer, LayerStyle } from '@/model/Layer';
import { updateLayerSet } from '@/state/layerStateHelpers';
import { detachLayerStylePreset } from './layerStylePresetCapture';

export const LAYER_STYLE_SELECTION_COMMAND_LABEL = 'Apply style preset to selected layers';
export type LayerStylePresetSource = 'builtin' | 'custom';
export interface LayerStyleSelectionChoice {
  readonly source: LayerStylePresetSource;
  readonly id: string;
}

function sameFields(a: object, b: object, except: readonly PropertyKey[] = []): boolean {
  const keys = Reflect.ownKeys(a);
  return keys.length === Reflect.ownKeys(b).length && keys.every((key) => Object.hasOwn(b, key)
    && (except.includes(key) || Object.is(Reflect.get(a, key), Reflect.get(b, key))));
}

export function layerStylePresetDefinitionMatches(a: LayerStylePreset, b: LayerStylePreset): boolean {
  const left = detachLayerStylePreset(a), right = detachLayerStylePreset(b);
  return left !== null && right !== null && left.id === right.id && left.label === right.label
    && left.styles.length === right.styles.length && left.styles.every((style, index) => {
      const next = right.styles[index];
      return next !== undefined && style.type === next.type && style.enabled === next.enabled && sameFields(style.params, next.params);
    });
}

export function resolveLayerStyleSelectionPreset(choice: LayerStyleSelectionChoice, custom: readonly LayerStylePreset[]): LayerStylePreset | null {
  if (choice.source !== 'builtin' && choice.source !== 'custom') return null;
  const matches = (choice.source === 'builtin' ? LAYER_STYLE_PRESETS : custom).filter((preset) => preset.id === choice.id);
  return matches.length === 1 && detachLayerStylePreset(matches[0]!) ? matches[0]! : null;
}

/** Style metadata follows the Inspector lock policy; valid ancestry is required for an exact review. */
export function layerStyleSelectionBlock(layer: Layer, byId: ReadonlyMap<string, Layer>): 'group' | 'adjustment' | 'ancestry' | null {
  const seen = new Set([layer.id]);
  let parentId = layer.parentId;
  while (parentId !== null) {
    const parent = byId.get(parentId);
    if (!parent || parent.type !== 'group' || seen.has(parentId)) return 'ancestry';
    seen.add(parentId); parentId = parent.parentId;
  }
  return layer.type === 'group' ? 'group' : layer.type !== 'raster' ? 'adjustment' : null;
}

function membersValid(document: Document, memberIds: readonly string[]): boolean {
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  return memberIds.length > 0 && byId.size === document.layers.length && new Set(memberIds).size === memberIds.length
    && memberIds.every((id) => {
      const layer = byId.get(id);
      return Boolean(id.trim() && layer && !layerStyleSelectionBlock(layer, byId));
    });
}

/** Only the exact appended stack and one revision may differ, including after native normalization. */
export function layerStyleSelectionSuccessorMatches(before: Document, after: Document, memberIds: readonly string[], preset: LayerStylePreset): boolean {
  const definition = detachLayerStylePreset(preset);
  if (!definition || definition.styles.length === 0 || !membersValid(before, memberIds)
    || after === before || after.revision !== before.revision + 1 || !sameFields(before, after, ['layers', 'revision'])
    || before.layers.length !== after.layers.length) return false;
  const targets = new Set(memberIds);
  const used = new Set(before.layers.flatMap((layer) => layer.styles.map((style) => style.id)));
  return before.layers.every((layer, index) => {
    const next = after.layers[index];
    if (!next) return false;
    if (!targets.has(layer.id)) return sameFields(layer, next);
    if (!sameFields(layer, next, ['styles']) || next.styles.length !== layer.styles.length + definition.styles.length
      || !layer.styles.every((style, styleIndex) => style === next.styles[styleIndex])) return false;
    return definition.styles.every((style, styleIndex) => {
      const appended = next.styles[layer.styles.length + styleIndex];
      if (!appended || typeof appended.id !== 'string' || !appended.id.trim() || used.has(appended.id)
        || !sameFields({ id: appended.id, type: style.type, enabled: style.enabled ?? true, params: appended.params }, appended)
        || !sameFields(style.params, appended.params)) return false;
      used.add(appended.id);
      return true;
    });
  });
}

export function projectLayerStyleSelection(document: Document, memberIds: readonly string[], preset: LayerStylePreset): Document {
  const definition = detachLayerStylePreset(preset);
  if (!definition || definition.styles.length === 0 || !membersValid(document, memberIds)) return document;
  const additions = new Map<string, LayerStyle[]>();
  for (const id of memberIds) additions.set(id, instantiateStylePreset(definition));
  const after = updateLayerSet(document, memberIds, (layer) => ({ ...layer, styles: [...layer.styles, ...additions.get(layer.id)!] }));
  return layerStyleSelectionSuccessorMatches(document, after, memberIds, definition) ? after : document;
}
