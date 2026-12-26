import { isGradientRamp } from '@/engine/ops/registry';
import type { AdjustmentNode, GradientRamp } from '@/model/AdjustmentNode';
import { findLayerById } from '@/model/Layer';
import type { useEditorStore } from '@/state/editorStore';
import { effectStackDragContextMatches, effectStackDragOwnsState, type EffectStackDragOwner } from '@/ui/panels/adjust/effectStackDragModel';

type EditorState = ReturnType<typeof useEditorStore.getState>;

export interface GradientRampReviewOwner extends EffectStackDragOwner {
  readonly node: WeakRef<AdjustmentNode>;
  readonly original: GradientRamp;
}

export type GradientRampApplyResult = 'applied' | 'unchanged' | 'refused' | 'unconfirmed';

/** Only declared data fields are supported; extra fields are refused rather than discarded or retained. */
export function boundedGradientRamp(value: unknown): value is GradientRamp {
  if (!value || typeof value !== 'object' || !dataKeys(value, ['stops'])) return false;
  const stops: unknown = Object.getOwnPropertyDescriptor(value, 'stops')?.value;
  if (!Array.isArray(stops) || stops.length < 2 || stops.length > 32
    || Reflect.ownKeys(stops).length !== stops.length + 1) return false;
  for (let index = 0; index < stops.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(stops, String(index));
    if (!descriptor || !('value' in descriptor)) return false;
    const stop: unknown = descriptor.value;
    if (!stop || typeof stop !== 'object' || !dataKeys(stop, ['id', 'offset', 'color', 'opacity'])) return false;
  }
  return isGradientRamp(value);
}

function dataKeys(value: object, names: readonly string[]): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null)
    && Reflect.ownKeys(value).length === names.length
    && names.every((name) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, name);
      return descriptor !== undefined && 'value' in descriptor;
    });
}

export function copyGradientRamp(ramp: GradientRamp): GradientRamp {
  return { stops: ramp.stops.map((stop) => ({ ...stop })) };
}

export function gradientRampsEqual(left: GradientRamp, right: GradientRamp): boolean {
  return left.stops.length === right.stops.length && left.stops.every((stop, index) => {
    const other = right.stops[index];
    return other?.id === stop.id && other.offset === stop.offset && other.color === stop.color && other.opacity === stop.opacity;
  });
}

export function gradientRampContextMatches(owner: GradientRampReviewOwner, state: EditorState): boolean {
  const layer = findLayerById(state.document?.layers, owner.layerId);
  const matches = layer?.effects.filter((node) => node.id === owner.sourceId) ?? [];
  const displayed = layer?.effects.find((node) => node.id === state.selectedEffectId) ?? layer?.effects[0];
  return effectStackDragContextMatches(owner, state) && state.document !== null && state.document.revision >= 0
    && !state.effectSoloTarget && !state.compareEffectsEnabled && !state.compareEffectsPeek && Boolean(layer && !layer.locked)
    && state.document.layers.filter((entry) => entry.id === owner.layerId).length === 1
    && matches.length === 1 && displayed === matches[0] && matches[0]?.type === 'gradient-map';
}

export function gradientRampOwnsState(owner: GradientRampReviewOwner, state: EditorState): boolean {
  const node = owner.node.deref();
  return gradientRampContextMatches(owner, state) && effectStackDragOwnsState(owner, state)
    && node !== undefined && node === findLayerById(state.document?.layers, owner.layerId)?.effects.find((entry) => entry.id === owner.sourceId)
    && boundedGradientRamp(node.params.gradient) && gradientRampsEqual(node.params.gradient, owner.original);
}
