import { instantiateOpPresetNodes, isSupportedOpPresetNode, type OpPresetNode } from '@/engine/ops/presets';
import { getOpDefinition, hasOp } from '@/engine/ops/registry';
import { isRecord } from '@/lib/guards';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';

const DEFAULT_PARAM_TOLERANCE = 1e-4;

const opDefaults = new Map<AdjustmentOpType, Readonly<Record<string, unknown>>>();

/** Cached default parameter values for an adjustment op, empty for unknown ops. */
export function defaultsForOp(type: AdjustmentOpType): Readonly<Record<string, unknown>> {
  let cached = opDefaults.get(type);
  if (!cached) {
    const map: Record<string, unknown> = {};
    if (hasOp(type)) {
      for (const spec of getOpDefinition(type).params) map[spec.name] = spec.defaultValue;
    }
    opDefaults.set(type, cached = map);
  }
  return cached;
}

/** Recursively overlays `params` onto `defaults`, skipping explicit `undefined` values so defaults stay intact. */
export function withDefaults(
  defaults: Readonly<Record<string, unknown>>,
  params: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...defaults };
  if (!params) return out;
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    const fallback = defaults[key];
    out[key] = isRecord(fallback) && isRecord(value) ? withDefaults(fallback, value) : value;
  }
  return out;
}

/** Curve control points and gradient stops carry generated ids that are not part of what they draw. */
const hasGeneratedId = (value: Record<string, unknown>): boolean =>
  (typeof value.x === 'number' && typeof value.y === 'number')
  || (typeof value.offset === 'number' && typeof value.color === 'string');

/** Compares two adjustment parameter values semantically, ignoring key order and generated curve/gradient ids. */
export function sameParamValue(left: unknown, right: unknown, tolerance = DEFAULT_PARAM_TOLERANCE): boolean {
  if (typeof left === 'number' && typeof right === 'number') {
    return Math.abs(left - right) <= tolerance;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => sameParamValue(item, right[index], tolerance));
  }
  if (isRecord(left) && isRecord(right)) {
    const ignoreId = hasGeneratedId(left) && hasGeneratedId(right);
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    if (ignoreId) keys.delete('id');
    for (const key of keys) {
      if (!sameParamValue(left[key], right[key], tolerance)) return false;
    }
    return true;
  }
  return left === right;
}

/**
 * Normalizes a stored or captured look node via `instantiateOpPresetNodes` so legacy migrations (such as
 * `gradient-map` shadow/highlight/mix) and op defaults stay in one place, while ignoring random grain seeds.
 */
export function normalizeLookPresetNode(node: OpPresetNode): {
  readonly enabled: boolean;
  readonly opacity: number;
  readonly params: Record<string, unknown>;
  readonly type: AdjustmentOpType;
} {
  const defaults = defaultsForOp(node.type);
  if (isSupportedOpPresetNode(node)) {
    const [materialized] = instantiateOpPresetNodes({ id: '', label: '', nodes: [node] }, '', null, 1, false);
    if (materialized) {
      const params = withDefaults(defaults, materialized.params);
      delete params.seed;
      return {
        enabled: materialized.enabled,
        opacity: materialized.opacity ?? 1,
        params,
        type: materialized.type,
      };
    }
  }
  const opacity = typeof node.opacity === 'number' && Number.isFinite(node.opacity)
    ? Math.min(1, Math.max(0, node.opacity))
    : 1;
  const params = withDefaults(defaults, node.params);
  delete params.seed;
  return { enabled: node.enabled ?? true, opacity, params, type: node.type };
}

export function lookPresetNodesEquivalent(
  left: OpPresetNode,
  right: OpPresetNode,
  tolerance = DEFAULT_PARAM_TOLERANCE,
): boolean {
  if (left.type !== right.type) return false;
  const a = normalizeLookPresetNode(left);
  const b = normalizeLookPresetNode(right);
  return a.enabled === b.enabled
    && Math.abs(a.opacity - b.opacity) <= tolerance
    && sameParamValue(a.params, b.params, tolerance);
}

/** True when two adjustment stacks produce the same look, ignoring key order, grain seeds and generated point ids. */
export function lookNodesEqual(
  left: readonly OpPresetNode[],
  right: readonly OpPresetNode[],
  tolerance = DEFAULT_PARAM_TOLERANCE,
): boolean {
  return left.length === right.length
    && left.every((node, index) => lookPresetNodesEquivalent(node, right[index]!, tolerance));
}
