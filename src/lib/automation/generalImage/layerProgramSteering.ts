import { getOpDefinition, hasOp, type ParamSpec } from '@/engine/ops/registry';
import type { AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';
import type { AdjustmentNodeValue, Layer, LayerProgram, ReframeSpec } from './layerProgramTypes';

/** Descriptor for one live steerable slider or control exposed from a `LayerProgram`. */
export type SteerableProgramControl =
  | Readonly<{
      kind: 'adjust-param';
      section: 'pre' | 'post';
      layerId: string;
      opType: AdjustmentOpType;
      paramName: string;
      label: string;
      paramKind: ParamSpec['kind'];
      value: AdjustmentParamValue;
      defaultValue: AdjustmentParamValue;
      min?: number;
      max?: number;
      step?: number;
      suffix?: string;
      options?: readonly Readonly<{ value: string; label: string }>[];
    }>
  | Readonly<{
      kind: 'adjust-opacity';
      section: 'pre' | 'post';
      layerId: string;
      opType: AdjustmentOpType;
      label: string;
      value: number;
      defaultValue: number;
      min: 0;
      max: 1;
      step: 0.01;
    }>
  | Readonly<{
      kind: 'reframe-margin';
      label: string;
      value: number;
      defaultValue: number;
      min: 0;
      max: 0.45;
      step: 0.005;
    }>
  | Readonly<{
      kind: 'reframe-rotation';
      label: string;
      value: number;
      defaultValue: number;
      min: -45;
      max: 45;
      step: 0.1;
      suffix: '°';
    }>;

export type ProgramParameterSteerEdit =
  | Readonly<{ kind: 'adjust-param'; layerId: string; paramName: string; value: AdjustmentParamValue }>
  | Readonly<{ kind: 'adjust-opacity'; layerId: string; opacity: number }>
  | Readonly<{ kind: 'reframe-margin'; margin: number }>
  | Readonly<{ kind: 'reframe-rotation'; rotationDegrees: number }>;

export type ProgramSteerEdit = ProgramParameterSteerEdit | Readonly<{ kind: 'program-strength'; factor: number }>;

export function canSteerProgramStrength(program: LayerProgram | null | undefined): boolean {
  if (!program || (program.reframe && program.pre.length > 0)) return false;
  const layers = [...program.pre, ...program.post];
  return layers.length > 0 && layers.every(layer => layer.kind === 'adjust');
}

export interface LayerProgramDiff {
  readonly earliestStage: 'none' | 'pre' | 'reframe' | 'post';
  readonly earliestLayerIndex: number;
  readonly changedLayerIds: readonly string[];
  readonly reframeChanged: boolean;
  readonly steerEpochDelta: number;
}

export interface SteerEpochFence {
  readonly current: () => number;
  readonly advance: () => number;
  readonly sync: (epoch: number) => number;
  readonly isCurrent: (epoch: number) => boolean;
}

/** Monotonic epoch fence so a late background review or repair cannot overwrite a steered draft. */
export function createSteerEpochFence(initialEpoch = 0): SteerEpochFence {
  let epoch = Number.isSafeInteger(initialEpoch) && initialEpoch >= 0 ? initialEpoch : 0;
  return Object.freeze({
    current: () => epoch,
    advance: () => {
      epoch += 1;
      return epoch;
    },
    sync: (next: number) => {
      if (Number.isSafeInteger(next) && next > epoch) epoch = next;
      return epoch;
    },
    isCurrent: (candidateEpoch: number) => candidateEpoch === epoch,
  });
}

export function isSteerEpochCurrent(programEpoch: number, expectedEpoch: number): boolean {
  return Number.isSafeInteger(programEpoch) && Number.isSafeInteger(expectedEpoch) && programEpoch === expectedEpoch;
}

function cloneParamValue(value: AdjustmentParamValue): AdjustmentParamValue {
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return value;
  return JSON.parse(JSON.stringify(value)) as AdjustmentParamValue;
}

function clampNumber(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function validateParamValue(spec: ParamSpec, value: AdjustmentParamValue): AdjustmentParamValue | null {
  if (spec.kind === 'slider' || spec.kind === 'angle') {
    if (Array.isArray(spec.defaultValue)) {
      if (!Array.isArray(value) || value.length !== spec.defaultValue.length) return null;
      const out: number[] = [];
      for (const item of value) {
        if (typeof item !== 'number' || !Number.isFinite(item)) return null;
        out.push(clampNumber(item, spec.min, spec.max));
      }
      return out;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    return clampNumber(value, spec.min, spec.max);
  }
  if (spec.kind === 'checkbox') {
    return typeof value === 'boolean' ? value : null;
  }
  if (spec.kind === 'choice') {
    if (typeof value !== 'string') return null;
    return spec.options.some(option => option.value === value) ? value : null;
  }
  if (spec.kind === 'color') {
    return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value.trim()) ? value.trim().toLowerCase() : null;
  }
  if (spec.kind === 'curve' || spec.kind === 'levels' || spec.kind === 'gradient') {
    return typeof value === 'object' && value !== null ? cloneParamValue(value) : null;
  }
  return null;
}

function collectLayerControls(
  layers: readonly Layer[],
  section: 'pre' | 'post',
  out: SteerableProgramControl[],
): void {
  for (const layer of layers) {
    if (layer.kind !== 'adjust' || !hasOp(layer.node.type)) continue;
    const def = getOpDefinition(layer.node.type);
    for (const spec of def.params) {
      const raw = layer.node.params[spec.name] ?? spec.defaultValue;
      out.push(Object.freeze({
        kind: 'adjust-param' as const,
        section,
        layerId: layer.id,
        opType: layer.node.type,
        paramName: spec.name,
        label: spec.label,
        paramKind: spec.kind,
        value: cloneParamValue(raw),
        defaultValue: cloneParamValue(spec.defaultValue),
        ...(spec.kind === 'slider' || spec.kind === 'angle'
          ? { min: spec.min, max: spec.max, step: spec.step, ...(spec.suffix ? { suffix: spec.suffix } : {}) }
          : {}),
        ...(spec.kind === 'choice' ? { options: Object.freeze(spec.options.map(option => Object.freeze({ ...option }))) } : {}),
      }));
    }
    out.push(Object.freeze({
      kind: 'adjust-opacity' as const,
      section,
      layerId: layer.id,
      opType: layer.node.type,
      label: 'Strength',
      value: layer.node.opacity ?? 1,
      defaultValue: 1,
      min: 0 as const,
      max: 1 as const,
      step: 0.01 as const,
    }));
  }
}

/** Introspects every zero-token steerable control in a `LayerProgram` against the editor's op registry. */
export function listSteerableControls(program: LayerProgram): readonly SteerableProgramControl[] {
  const controls: SteerableProgramControl[] = [];
  collectLayerControls(program.pre, 'pre', controls);
  if (program.reframe?.kind === 'frame' && !program.reframe.expand) {
    controls.push(Object.freeze({
      kind: 'reframe-margin' as const,
      label: 'Margin',
      value: program.reframe.margin ?? 0.075,
      defaultValue: 0.075,
      min: 0 as const,
      max: 0.45 as const,
      step: 0.005 as const,
    }));
  } else if (program.reframe?.kind === 'straighten') {
    controls.push(Object.freeze({
      kind: 'reframe-rotation' as const,
      label: 'Angle',
      value: program.reframe.rotationDegrees ?? 0,
      defaultValue: 0,
      min: -45 as const,
      max: 45 as const,
      step: 0.1 as const,
      suffix: '°' as const,
    }));
  }
  collectLayerControls(program.post, 'post', controls);
  return Object.freeze(controls);
}

function updateAdjustLayer(
  layers: readonly Layer[],
  layerId: string,
  updater: (node: AdjustmentNodeValue) => AdjustmentNodeValue | null,
): { readonly found: boolean; readonly layers: readonly Layer[] } {
  const index = layers.findIndex(layer => layer.id === layerId);
  if (index === -1) return { found: false, layers };
  const target = layers[index]!;
  if (target.kind !== 'adjust') return { found: false, layers };
  const nextNode = updater(target.node);
  if (!nextNode) return { found: false, layers };
  const nextLayers = layers.slice();
  nextLayers[index] = Object.freeze({ ...target, node: nextNode });
  return { found: true, layers: Object.freeze(nextLayers) };
}

/**
 * Applies one parametric slider edit to `program` without calling any model, returning an
 * immutable program with `steerEpoch + 1` or `null` when the edit is invalid or unknown.
 * Upstream layers before the edited layer remain structurally identical and hit cache on replay.
 */
export function steerProgramParam(program: LayerProgram, edit: ProgramParameterSteerEdit): LayerProgram | null {
  if (edit.kind === 'reframe-margin') {
    if (program.reframe?.kind !== 'frame' || program.reframe.expand || !Number.isFinite(edit.margin) || edit.margin < 0 || edit.margin > 0.45) {
      return null;
    }
    const nextReframe: ReframeSpec = Object.freeze({
      ...program.reframe,
      margin: edit.margin,
      marginPixels: null,
    });
    return Object.freeze({ ...program, steerEpoch: program.steerEpoch + 1, reframe: nextReframe });
  }

  if (edit.kind === 'reframe-rotation') {
    if (program.reframe?.kind !== 'straighten' || !Number.isFinite(edit.rotationDegrees) || edit.rotationDegrees < -45 || edit.rotationDegrees > 45) {
      return null;
    }
    const nextReframe: ReframeSpec = Object.freeze({
      ...program.reframe,
      rotationDegrees: edit.rotationDegrees,
    });
    return Object.freeze({ ...program, steerEpoch: program.steerEpoch + 1, reframe: nextReframe });
  }

  const updater = (node: AdjustmentNodeValue): AdjustmentNodeValue | null => {
    if (!hasOp(node.type)) return null;
    if (edit.kind === 'adjust-opacity') {
      if (!Number.isFinite(edit.opacity) || edit.opacity < 0 || edit.opacity > 1) return null;
      return Object.freeze({ ...node, opacity: edit.opacity });
    }
    const def = getOpDefinition(node.type);
    const spec = def.params.find(item => item.name === edit.paramName);
    if (!spec) return null;
    const validated = validateParamValue(spec, edit.value);
    if (validated === null) return null;
    return Object.freeze({
      ...node,
      params: Object.freeze({ ...node.params, [edit.paramName]: validated }),
    });
  };

  const preResult = updateAdjustLayer(program.pre, edit.layerId, updater);
  if (preResult.found) {
    return Object.freeze({ ...program, steerEpoch: program.steerEpoch + 1, pre: preResult.layers });
  }
  const postResult = updateAdjustLayer(program.post, edit.layerId, updater);
  if (postResult.found) {
    return Object.freeze({ ...program, steerEpoch: program.steerEpoch + 1, post: postResult.layers });
  }
  return null;
}

function scaleAdjustmentNode(node: AdjustmentNodeValue, factor: number): AdjustmentNodeValue {
  if (!hasOp(node.type)) return node;
  const def = getOpDefinition(node.type);
  const nextParams: Record<string, AdjustmentParamValue> = { ...node.params };
  let scaledAnySlider = false;

  for (const spec of def.params) {
    if (spec.kind !== 'slider' && spec.kind !== 'angle') continue;
    const current = node.params[spec.name];
    if (current === undefined) continue;
    if (Array.isArray(spec.defaultValue) && Array.isArray(current)) {
      const defaults = spec.defaultValue;
      const scaled = current.map((val, idx) => {
        const base = defaults[idx] ?? 0;
        const next = base + (val - base) * factor;
        return clampNumber(next, spec.min, spec.max);
      });
      nextParams[spec.name] = scaled;
      if (current.some((val, idx) => val !== defaults[idx])) scaledAnySlider = true;
    } else if (typeof spec.defaultValue === 'number' && typeof current === 'number') {
      nextParams[spec.name] = clampNumber(spec.defaultValue + (current - spec.defaultValue) * factor, spec.min, spec.max);
      if (current !== spec.defaultValue) scaledAnySlider = true;
    }
  }

  const nextOpacity = scaledAnySlider
    ? node.opacity
    : clampNumber((node.opacity ?? 1) * factor, 0, 1);

  return Object.freeze({
    ...node,
    params: Object.freeze(nextParams),
    ...(nextOpacity !== undefined ? { opacity: nextOpacity } : {}),
  });
}

/**
 * Scales numeric slider parameters of one or all `adjust` layers relative to `baseProgram`'s
 * neutral defaults so dragging a strength slider back and forth never compounds rounding drift.
 */
export function steerProgramStrengthFromBase(
  baseProgram: LayerProgram,
  currentEpoch: number,
  factor: number,
  layerId?: string,
): LayerProgram | null {
  if (!Number.isFinite(factor) || factor < 0 || factor > 3 || !Number.isSafeInteger(currentEpoch) || currentEpoch < 0) {
    return null;
  }
  let matched = false;
  const mapLayers = (layers: readonly Layer[]): readonly Layer[] =>
    Object.freeze(layers.map(layer => {
      if (layer.kind !== 'adjust') return layer;
      if (layerId !== undefined && layer.id !== layerId) return layer;
      matched = true;
      return Object.freeze({ ...layer, node: scaleAdjustmentNode(layer.node, factor) });
    }));

  const pre = mapLayers(baseProgram.pre);
  const post = mapLayers(baseProgram.post);
  if (!matched) return null;
  return Object.freeze({
    ...baseProgram,
    steerEpoch: currentEpoch + 1,
    pre,
    post,
  });
}

/** Convenience wrapper scaling directly from the current program when no separate drag base is held. */
export function steerProgramStrength(
  program: LayerProgram,
  factor: number,
  layerId?: string,
): LayerProgram | null {
  return steerProgramStrengthFromBase(program, program.steerEpoch, factor, layerId);
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalStringify(record[key])}`).join(',')}}`;
}

/** Computes the minimal structural diff between two `LayerProgram` versions for cache-preserving replay. */
export function diffLayerPrograms(before: LayerProgram, after: LayerProgram): LayerProgramDiff {
  const changedLayerIds: string[] = [];
  let earliestStage: LayerProgramDiff['earliestStage'] = 'none';
  let earliestLayerIndex = -1;

  const maxPre = Math.max(before.pre.length, after.pre.length);
  for (let i = 0; i < maxPre; i += 1) {
    const a = before.pre[i];
    const b = after.pre[i];
    if (!a || !b || canonicalStringify(a) !== canonicalStringify(b)) {
      if (earliestStage === 'none') {
        earliestStage = 'pre';
        earliestLayerIndex = i;
      }
      if (b) changedLayerIds.push(b.id);
      else if (a) changedLayerIds.push(a.id);
    }
  }

  const reframeChanged = canonicalStringify(before.reframe) !== canonicalStringify(after.reframe);
  if (reframeChanged && earliestStage === 'none') {
    earliestStage = 'reframe';
    earliestLayerIndex = 0;
  }

  const maxPost = Math.max(before.post.length, after.post.length);
  for (let i = 0; i < maxPost; i += 1) {
    const a = before.post[i];
    const b = after.post[i];
    if (!a || !b || canonicalStringify(a) !== canonicalStringify(b)) {
      if (earliestStage === 'none') {
        earliestStage = 'post';
        earliestLayerIndex = i;
      }
      if (b) changedLayerIds.push(b.id);
      else if (a) changedLayerIds.push(a.id);
    }
  }

  return Object.freeze({
    earliestStage,
    earliestLayerIndex,
    changedLayerIds: Object.freeze(changedLayerIds),
    reframeChanged,
    steerEpochDelta: after.steerEpoch - before.steerEpoch,
  });
}
