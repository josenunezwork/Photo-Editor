import { LEVELS_CHANNELS } from '@/engine/ops/registry';
import { isRecord } from '@/lib/guards';
import type { AdjustmentNode, LevelsMap, LevelsChannelState } from '@/model/AdjustmentNode';
import { findLayerById } from '@/model/Layer';
import type { useEditorStore } from '@/state/editorStore';
import { effectStackDragContextMatches, effectStackDragOwnsState, type EffectStackDragOwner } from './effectStackDragModel';

type EditorState = ReturnType<typeof useEditorStore.getState>;

export interface LevelsReviewOwner extends EffectStackDragOwner {
  readonly node: WeakRef<AdjustmentNode>;
  readonly original: LevelsMap;
}

export type LevelsApplyResult = 'applied' | 'unchanged' | 'refused' | 'unconfirmed';

export const LEVELS_NUMBER_FIELDS = ['lowInput', 'highInput', 'gamma', 'lowOutput', 'highOutput'] as const;
export const LEVELS_CLAMP_FIELDS = ['clampInput', 'clampOutput'] as const;

/** Only exact data fields are supported; a review never normalizes or drops stored settings. */
function declaredFields(value: unknown, names: readonly string[]): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null) && Reflect.ownKeys(value).length === names.length
    && names.every((name) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, name);
      return descriptor !== undefined && 'value' in descriptor && descriptor.enumerable;
    });
}

export function boundedLevelsChannel(value: unknown): value is LevelsChannelState {
  if (!declaredFields(value, [...LEVELS_NUMBER_FIELDS, ...LEVELS_CLAMP_FIELDS])) return false;
  return LEVELS_NUMBER_FIELDS.every((name) => typeof value[name] === 'number' && Number.isFinite(value[name])
    && (value[name] as number) >= (name === 'gamma' ? 0.1 : 0) && (value[name] as number) <= (name === 'gamma' ? 10 : 1))
    && (value.lowInput as number) <= (value.highInput as number) && (value.lowOutput as number) <= (value.highOutput as number)
    && LEVELS_CLAMP_FIELDS.every((name) => typeof value[name] === 'boolean');
}

export function boundedLevels(value: unknown): value is LevelsMap {
  return declaredFields(value, LEVELS_CHANNELS) && LEVELS_CHANNELS.every((channel) => boundedLevelsChannel(value[channel]));
}

export function copyLevels(value: LevelsMap): LevelsMap {
  return { value: { ...value.value }, red: { ...value.red }, green: { ...value.green }, blue: { ...value.blue }, alpha: { ...value.alpha } };
}

export function levelsEqual(left: LevelsMap, right: LevelsMap): boolean {
  return LEVELS_CHANNELS.every((channel) => [...LEVELS_NUMBER_FIELDS, ...LEVELS_CLAMP_FIELDS]
    .every((name) => left[channel][name] === right[channel][name]));
}

export function sameLevelsReviewFields(left: object, right: object, except: readonly string[]): boolean {
  const keys = Reflect.ownKeys(left).filter((key) => typeof key !== 'string' || !except.includes(key));
  const other = Reflect.ownKeys(right).filter((key) => typeof key !== 'string' || !except.includes(key));
  return keys.length === other.length && keys.every((key) => other.includes(key)
    && Object.getOwnPropertyDescriptor(left, key)?.value === Object.getOwnPropertyDescriptor(right, key)?.value);
}

export function levelsContextMatches(owner: LevelsReviewOwner, state: EditorState): boolean {
  const layer = findLayerById(state.document?.layers, owner.layerId);
  const matches = layer?.effects.filter((node) => node.id === owner.sourceId) ?? [];
  const displayed = layer?.effects.find((node) => node.id === state.selectedEffectId) ?? layer?.effects[0];
  return effectStackDragContextMatches(owner, state) && state.document !== null && Number.isSafeInteger(state.document.revision) && state.document.revision >= 0
    && state.document.activeLayerId === owner.layerId
    && state.activeEditTarget !== null && state.activeEditTarget.layerId === owner.layerId
    && (state.activeEditTarget.kind === 'layer' || Boolean(layer?.hasMask))
    && !state.effectSoloTarget && !state.compareEffectsEnabled && !state.compareEffectsPeek && Boolean(layer && !layer.locked)
    && state.document.layers.filter((entry) => entry.id === owner.layerId).length === 1
    && matches.length === 1 && displayed === matches[0] && matches[0]?.type === 'levels';
}

export function levelsOwnsState(owner: LevelsReviewOwner, state: EditorState): boolean {
  const node = owner.node.deref();
  return levelsContextMatches(owner, state) && effectStackDragOwnsState(owner, state)
    && node !== undefined && node === findLayerById(state.document?.layers, owner.layerId)?.effects.find((entry) => entry.id === owner.sourceId)
    && boundedLevels(node.params.levels) && levelsEqual(node.params.levels, owner.original);
}
