import { getOpDefinition, hasOp } from '@/engine/ops/registry';
import { normalizeHexColor } from '@/lib/color/color';
import { MAX_PINNED_COLOR_SAMPLERS } from '@/lib/color/colorSamplers';
import { MAX_SAVED_COLORS } from '@/lib/shell/savedColors';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { findLayerById } from '@/model/Layer';
import type { useEditorStore } from '@/state/editorStore';
import { effectStackDragContextMatches, effectStackDragOwnsState, type EffectStackDragOwner } from '@/ui/panels/adjust/effectStackDragModel';
import { EFFECT_COLOR_REVIEW_COPY as COPY } from '@/ui/panels/adjust/effectColorReviewCopy';

type EditorState = ReturnType<typeof useEditorStore.getState>;
export type EffectColorApplyResult = 'applied' | 'unchanged' | 'refused' | 'unconfirmed';
export interface EffectColorSource {
  readonly key: string;
  readonly group: 'working' | 'saved' | 'captured';
  readonly label: string;
  readonly detail: string;
  readonly hex: string;
}
export interface EffectColorReviewOwner extends EffectStackDragOwner {
  readonly node: WeakRef<AdjustmentNode>;
  readonly parameter: string;
  readonly label: string;
  readonly effectLabel: string;
  readonly original: string;
}

/** Match curveMath.colorParam's opaque stored input; shorthand is accepted only in the detached draft. */
export function storedEffectColor(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 32 && /^#?[0-9a-f]{6}$/i.test(value.trim())
    ? normalizeHexColor(value) : null;
}

/** Copy capped labels and HEX, never native readouts or image resources; later source edits cannot retarget a visit. */
export function captureEffectColorSources(state: EditorState): readonly EffectColorSource[] {
  const sources: EffectColorSource[] = [];
  const append = (key: string, group: EffectColorSource['group'], label: string, value: string, detail = '') => {
    const hex = value.length <= 32 ? normalizeHexColor(value) : null;
    if (hex) sources.push(Object.freeze({ key, group, label: label.slice(0, 80), detail: detail.slice(0, 120), hex }));
  };
  append('foreground', 'working', COPY.foreground, state.foregroundColor);
  append('background', 'working', COPY.background, state.backgroundColor);
  state.savedColors.slice(0, MAX_SAVED_COLORS).forEach((hex, index) => append('saved-' + index, 'saved', COPY.saved(index + 1), hex));
  if (state.lastPickedColor) append('latest', 'captured', COPY.latest, state.lastPickedColor.hex);
  state.pinnedColorSamplers.slice(0, MAX_PINNED_COLOR_SAMPLERS).forEach((pin, index) => {
    const detail = [pin.documentName?.slice(0, 60), pin.layerName?.slice(0, 40)].filter(Boolean).join(' · ');
    append('pinned-' + index, 'captured', pin.name || COPY.pinned(index + 1), pin.hex, detail);
  });
  return Object.freeze(sources);
}

export function effectColorContextMatches(owner: EffectColorReviewOwner, state: EditorState): boolean {
  const layer = findLayerById(state.document?.layers, owner.layerId);
  const matches = layer?.effects.filter((node) => node.id === owner.sourceId) ?? [];
  const node = matches[0];
  const displayed = layer?.effects.find((entry) => entry.id === state.selectedEffectId) ?? layer?.effects[0];
  return effectStackDragContextMatches(owner, state) && state.document !== null
    && Number.isSafeInteger(state.document.revision) && state.document.revision >= 0
    && state.document.activeLayerId === owner.layerId && state.activeEditTarget !== null
    && state.activeEditTarget.layerId === owner.layerId && (state.activeEditTarget.kind === 'layer' || Boolean(layer?.hasMask))
    && !state.effectSoloTarget && !state.compareEffectsEnabled && !state.compareEffectsPeek && Boolean(layer && !layer.locked)
    && state.document.layers.filter((entry) => entry.id === owner.layerId).length === 1
    && matches.length === 1 && displayed === node && node !== undefined && node.type === owner.node.deref()?.type
    && hasOp(node.type) && getOpDefinition(node.type).params.some((spec) => spec.name === owner.parameter && spec.kind === 'color');
}

export function effectColorOwnsState(owner: EffectColorReviewOwner, state: EditorState): boolean {
  const node = owner.node.deref();
  return effectColorContextMatches(owner, state) && effectStackDragOwnsState(owner, state)
    && node !== undefined && node === findLayerById(state.document?.layers, owner.layerId)?.effects.find((entry) => entry.id === owner.sourceId)
    && node.params[owner.parameter] === owner.original && storedEffectColor(owner.original) !== null;
}
