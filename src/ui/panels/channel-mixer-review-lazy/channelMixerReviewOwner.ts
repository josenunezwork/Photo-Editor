import { getOpDefinition } from '@/engine/ops/registry';
import { isRecord } from '@/lib/guards';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { findLayerById, type Layer } from '@/model/Layer';
import type { useEditorStore } from '@/state/editorStore';
import { effectStackDragOwnsState, type EffectStackDragOwner } from '@/ui/panels/adjust/effectStackDragModel';

export type ChannelMixerEditorState = ReturnType<typeof useEditorStore.getState>;
export const CHANNEL_MIXER_WEIGHTS = ['rr', 'rg', 'rb', 'gr', 'gg', 'gb', 'br', 'bg', 'bb'] as const;
export const CHANNEL_MIXER_FIELDS = [...CHANNEL_MIXER_WEIGHTS, 'monochrome'] as const;
export type ChannelMixerWeight = typeof CHANNEL_MIXER_WEIGHTS[number];
export type ChannelMixerRecipe = Record<ChannelMixerWeight, number> & { monochrome: boolean };
export type ChannelMixerApplyResult = 'applied' | 'unchanged' | 'refused' | 'unconfirmed';

export interface ChannelMixerReviewOwner extends EffectStackDragOwner {
  readonly node: WeakRef<AdjustmentNode>;
  readonly layer: WeakRef<Layer>;
  readonly bridge: WeakRef<NonNullable<ChannelMixerEditorState['resourceBridge']>> | null;
  readonly begin: WeakRef<ChannelMixerEditorState['beginEffectParamChange']>;
  readonly preview: WeakRef<ChannelMixerEditorState['previewEffectParam']>;
  readonly commit: WeakRef<ChannelMixerEditorState['commitEffectParamChange']>;
  readonly original: ChannelMixerRecipe;
}

/** Finite stored weights survive unchanged even when native producers exceed the slider bounds. */
export function captureChannelMixerRecipe(value: unknown): ChannelMixerRecipe | null {
  if (!isRecord(value)) return null;
  const recipe = {} as ChannelMixerRecipe;
  for (const field of CHANNEL_MIXER_FIELDS) {
    const descriptor = Object.getOwnPropertyDescriptor(value, field);
    if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) return null;
    const stored: unknown = descriptor.value;
    if (field === 'monochrome') {
      if (typeof stored !== 'boolean') return null;
      recipe.monochrome = stored;
    } else {
      if (typeof stored !== 'number' || !Number.isFinite(stored)) return null;
      recipe[field] = stored;
    }
  }
  return recipe;
}

export function channelMixerRecipesEqual(left: ChannelMixerRecipe, right: ChannelMixerRecipe): boolean {
  return CHANNEL_MIXER_FIELDS.every((field) => Object.is(left[field], right[field]));
}

export function authoredChannelMixerWeight(field: ChannelMixerWeight, value: number, original: number): boolean {
  if (Object.is(value, original)) return true;
  const spec = getOpDefinition('channel-mixer').params.find((entry) => entry.name === field);
  return Number.isFinite(value) && spec?.kind === 'slider' && value >= spec.min && value <= spec.max;
}

/** Compare descriptors as well as values so preservation never invokes an accessor. */
export function sameChannelMixerFields(left: object, right: object, except: readonly string[] = []): boolean {
  const keys = Reflect.ownKeys(left).filter((key) => typeof key !== 'string' || !except.includes(key));
  const other = Reflect.ownKeys(right).filter((key) => typeof key !== 'string' || !except.includes(key));
  return keys.length === other.length && keys.every((key) => {
    if (!other.includes(key)) return false;
    const a = Object.getOwnPropertyDescriptor(left, key);
    const b = Object.getOwnPropertyDescriptor(right, key);
    return a !== undefined && b !== undefined && a.enumerable === b.enumerable && a.configurable === b.configurable
      && a.writable === b.writable && Object.is(a.value, b.value) && a.get === b.get && a.set === b.set;
  });
}

/** Draft publication may replace selection arrays; their exact values and edit target still belong to this visit. */
export function channelMixerContextMatches(owner: ChannelMixerReviewOwner, state: ChannelMixerEditorState): boolean {
  const layer = findLayerById(state.document?.layers, owner.layerId);
  const selected = owner.selectedLayers.deref();
  const edit = owner.editTarget?.deref();
  const matches = layer?.effects.filter((node) => node.id === owner.sourceId) ?? [];
  const displayed = layer?.effects.find((node) => node.id === state.selectedEffectId) ?? layer?.effects[0];
  return state.document?.id === owner.documentId && state.document.activeLayerId === owner.layerId
    && state.documentReplacementEpoch === owner.replacementEpoch && state.activeLayerId === owner.layerId
    && state.selectedEffectId === owner.selectedEffectId && state.experienceMode === owner.experienceMode
    && state.activeEssentialPanel === owner.essentialPanel && state.showPanels === owner.showPanels
    && !state.hubOpen && !state.zenMode && (state.experienceMode === 'essentials'
      ? state.activeEssentialPanel === 'properties' : !state.collapsedPanels.properties)
    && !state.opacityDraft && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine
    && !state.studioPublicationTransitionQuarantine && !state.quickMaskActive
    && !state.effectSoloTarget && !state.compareEffectsEnabled && !state.compareEffectsPeek
    && (owner.bridge === null ? state.resourceBridge === null : owner.bridge.deref() === state.resourceBridge)
    && owner.begin.deref() === state.beginEffectParamChange && owner.preview.deref() === state.previewEffectParam
    && owner.commit.deref() === state.commitEffectParamChange
    && selected !== undefined && selected.length === state.selectedLayerIds.length
    && selected.every((id, index) => id === state.selectedLayerIds[index])
    && edit !== undefined && edit === state.activeEditTarget && edit.layerId === owner.layerId
    && (edit.kind === 'layer' || Boolean(layer?.hasMask)) && Boolean(layer && !layer.locked)
    && state.document.layers.filter((entry) => entry.id === owner.layerId).length === 1
    && matches.length === 1 && displayed === matches[0] && matches[0]?.type === 'channel-mixer';
}

export function channelMixerOwnsState(owner: ChannelMixerReviewOwner, state: ChannelMixerEditorState): boolean {
  const node = owner.node.deref();
  const original = node && captureChannelMixerRecipe(node.params);
  return channelMixerContextMatches(owner, state) && effectStackDragOwnsState(owner, state)
    && state.document !== null && Number.isSafeInteger(state.document.revision) && state.document.revision >= 0
    && state.document.revision < Number.MAX_SAFE_INTEGER
    && owner.layer.deref() === findLayerById(state.document.layers, owner.layerId)
    && node !== undefined && node === owner.layer.deref()?.effects.find((entry) => entry.id === owner.sourceId)
    && original !== null && original !== undefined && channelMixerRecipesEqual(original, owner.original);
}
