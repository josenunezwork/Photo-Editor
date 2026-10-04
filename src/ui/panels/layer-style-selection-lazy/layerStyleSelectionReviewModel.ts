import { LAYER_STYLE_PRESETS, type LayerStylePreset } from '@/engine/layerStylePresets';
import { captureLayerStylePreset, detachLayerStylePreset } from '@/lib/layer/layerStylePresetCapture';
import { layerStyleSelectionBlock, layerStylePresetDefinitionMatches, resolveLayerStyleSelectionPreset,
  type LayerStyleSelectionChoice } from '@/lib/layer/layerStyleSelection';
import type { Document } from '@/model/Document';
import { layerMoveDestinationPath, layerMovePathPart } from '@/ui/panels/layerMoveCopy';
import { LAYER_STYLE_SELECTION_REVIEW_COPY as COPY } from './layerStyleSelectionReviewCopy';

export interface LayerStyleSelectionRow {
  readonly id: string;
  readonly path: string;
  readonly hidden: boolean;
  readonly collapsed: boolean;
  readonly locked: boolean;
  readonly block: string | null;
  readonly styles: readonly { readonly id: string; readonly type: LayerStylePreset['styles'][number]['type']; readonly enabled: boolean; readonly params: Record<string, number | string | boolean> }[];
}
export interface LayerStyleSelectionOption extends LayerStyleSelectionChoice {
  readonly label: string;
  readonly count: number;
  readonly styles: readonly { readonly type: LayerStylePreset['styles'][number]['type'] }[];
  readonly valid: boolean;
}
export interface LayerStyleSelectionReview {
  readonly memberIds: readonly string[];
  readonly members: readonly LayerStyleSelectionRow[];
  readonly options: readonly LayerStyleSelectionOption[];
  readonly choice: LayerStyleSelectionChoice | null;
  readonly preset: LayerStylePreset | null;
  readonly reason: string | null;
}

/** Selected rows and one chosen preset retain scalar metadata, never native layer graphs. */
export function buildLayerStyleSelectionReview(document: Document, selectedIds: readonly string[], custom: readonly LayerStylePreset[]): LayerStyleSelectionReview {
  const options: LayerStyleSelectionOption[] = [];
  for (const [source, presets] of [['builtin', LAYER_STYLE_PRESETS], ['custom', custom]] as const) {
    const counts = new Map<string, number>();
    for (const preset of presets) counts.set(preset.id, (counts.get(preset.id) ?? 0) + 1);
    for (const preset of presets) {
      const definition = detachLayerStylePreset(preset);
      options.push({ source, id: preset.id, label: preset.label, count: preset.styles.length,
        styles: definition?.styles.map((style) => ({ type: style.type })) ?? [],
        valid: definition !== null && counts.get(preset.id) === 1 });
    }
  }
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  const members: LayerStyleSelectionRow[] = [];
  let invalid = byId.size !== document.layers.length || selectedIds.length === 0 || new Set(selectedIds).size !== selectedIds.length;
  const siblingParts = new Map<string, string>();
  const siblingCounts = new Map<string | null, number>();
  for (const layer of document.layers) siblingCounts.set(layer.parentId, (siblingCounts.get(layer.parentId) ?? 0) + 1);
  for (const layer of document.layers) {
    const position = siblingCounts.get(layer.parentId)!;
    siblingParts.set(layer.id, layerMovePathPart(layer.name, position));
    siblingCounts.set(layer.parentId, position - 1);
  }
  for (const id of selectedIds) {
    const layer = byId.get(id);
    if (!layer || !id.trim()) {
      invalid = true;
      members.push({ id, path: id, hidden: false, collapsed: false, locked: false, block: COPY.invalid, styles: [] });
      continue;
    }
    const block = layerStyleSelectionBlock(layer, byId);
    const parts = [siblingParts.get(id)!];
    let hidden = !layer.visible, collapsed = false, locked = layer.locked;
    if (block !== 'ancestry') {
      let parentId = layer.parentId;
      while (parentId !== null) {
        const parent = byId.get(parentId)!;
        parts.unshift(siblingParts.get(parentId)!);
        hidden ||= !parent.visible; collapsed ||= parent.collapsed; locked ||= parent.locked;
        parentId = parent.parentId;
      }
    }
    const definition = captureLayerStylePreset(layer.styles);
    if (!definition || layer.styles.some((style) => typeof style.id !== 'string' || !style.id.trim() || typeof style.enabled !== 'boolean')) invalid = true;
    members.push({ id, path: layerMoveDestinationPath(parts), hidden, collapsed, locked, block: block ? COPY[block] : null,
      styles: definition?.map((style, index) => ({ id: layer.styles[index]!.id, type: style.type, enabled: style.enabled ?? true, params: style.params })) ?? [] });
  }
  return { memberIds: [...selectedIds], members, options, choice: null, preset: null,
    reason: invalid ? COPY.invalid : members.some((member) => member.block) ? COPY.blocked : null };
}

export function chooseLayerStyleSelectionPreset(review: LayerStyleSelectionReview, choice: LayerStyleSelectionChoice, custom: readonly LayerStylePreset[]): LayerStyleSelectionReview | null {
  const native = resolveLayerStyleSelectionPreset(choice, custom);
  const preset = native && detachLayerStylePreset(native);
  return preset ? { ...review, choice: { ...choice }, preset } : null;
}

export function layerStyleSelectionReviewMatches(document: Document, review: LayerStyleSelectionReview): boolean {
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  return review.members.length === review.memberIds.length && review.members.every((row) => {
    const layer = byId.get(row.id);
    return layer !== undefined && row.styles.length === layer.styles.length && row.styles.every((style, index) => {
      const native = layer.styles[index];
      return native !== undefined && native.id === style.id && layerStylePresetDefinitionMatches(
        { id: '', label: '', styles: [native] }, { id: '', label: '', styles: [style] });
    });
  });
}
