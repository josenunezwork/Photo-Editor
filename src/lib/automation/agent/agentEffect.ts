import { OP_DEFINITIONS, getOpDefinition, opUsesSeed, type ParamSpec } from '@/engine/ops/registry';
import type { AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';

export type AgentEffectActionV1 = 'add' | 'update' | 'remove' | 'toggle';
export type AgentEffectTargetV1 = 'document' | 'layer';
export interface AgentEffectDocumentBindingV1 { readonly documentId: string; readonly revision: number; }
export interface AgentManageEffectV1 {
  readonly action: AgentEffectActionV1;
  readonly target: AgentEffectTargetV1;
  readonly layer?: string;
  readonly effectIndex?: number;
  readonly op: AgentEffectOpV1;
  readonly params?: Readonly<Record<string, number | boolean | string>>;
  readonly opacityBps?: number;
  /** Required desired state for `toggle`; this is never an inversion command. */
  readonly enabled?: boolean;
}

const OWN = Object.prototype.hasOwnProperty;
const HANDLE = /^layer-(?:[1-9][0-9]{0,2})$/;
const COLOR = /^#[0-9a-f]{6}$/;
const MAX_PARAMS = 32;
const SCALAR_KINDS = new Set<ParamSpec['kind']>(['slider', 'angle', 'choice', 'checkbox', 'color']);

/** Registry-derived, frozen public ops: complex maps and procedural hidden seeds stay local. */
export const AGENT_EFFECT_OPS_V1 = Object.freeze(OP_DEFINITIONS
  .filter((definition) => !opUsesSeed(definition)
    && definition.params.every((spec) => SCALAR_KINDS.has(spec.kind) && spec.name !== 'seed'
      && !Array.isArray(spec.defaultValue)))
  .map((definition) => definition.type)) as readonly AdjustmentOpType[];
export type AgentEffectOpV1 = typeof AGENT_EFFECT_OPS_V1[number];
const SUPPORTED = new Set<string>(AGENT_EFFECT_OPS_V1);

type UnknownRecord = Record<string, unknown>;
function record(value: unknown): UnknownRecord | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null ? value as UnknownRecord : null;
}
function exact(source: unknown, allowed: readonly string[], min: number, max: number): UnknownRecord | null {
  const candidate = record(source);
  if (!candidate || Object.getOwnPropertySymbols(candidate).length !== 0) return null;
  const keys = Object.keys(candidate);
  if (keys.length < min || keys.length > max || !keys.every((key) => allowed.includes(key))) return null;
  for (const key of keys) { const descriptor = Object.getOwnPropertyDescriptor(candidate, key); if (!descriptor || !descriptor.enumerable || !OWN.call(descriptor, 'value')) return null; }
  return candidate;
}
function value(source: UnknownRecord | null, key: string): unknown {
  if (!source || !OWN.call(source, key)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(source, key);
  return descriptor && OWN.call(descriptor, 'value') ? descriptor.value : undefined;
}
function integer(value: unknown, min: number, max: number): number | null { return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max ? value : null; }
function number(value: unknown, min: number, max: number): number | null { return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null; }
function freeze<T extends object>(value: T): Readonly<T> { return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>; }

function parseParams(op: AgentEffectOpV1, source: unknown, required: boolean): Readonly<Record<string, number | boolean | string>> | null {
  const specs = getOpDefinition(op).params;
  const candidate = exact(source, specs.map((spec) => spec.name), required && specs.length > 0 ? 1 : 0, Math.min(MAX_PARAMS, specs.length));
  if (!candidate) return null;
  const output: Record<string, number | boolean | string> = Object.create(null);
  for (const key of Object.keys(candidate)) {
    const spec = specs.find((entry) => entry.name === key);
    const raw = value(candidate, key);
    if (!spec) return null;
    if (spec.kind === 'slider' || spec.kind === 'angle') { const parsed = number(raw, spec.min, spec.max); if (parsed === null) return null; output[key] = parsed; }
    else if (spec.kind === 'choice') { if (typeof raw !== 'string' || !spec.options.some((option) => option.value === raw)) return null; output[key] = raw; }
    else if (spec.kind === 'checkbox') { if (typeof raw !== 'boolean') return null; output[key] = raw; }
    else if (spec.kind === 'color') { if (typeof raw !== 'string' || !COLOR.test(raw)) return null; output[key] = raw; }
    else return null;
  }
  return Object.freeze(output);
}

/** Strict, accessor-safe DTO for the provider's `gimpshop.manage_effect` tool. */
export function parseAgentManageEffectV1(source: unknown): AgentManageEffectV1 | null {
  try {
    const candidate = exact(source, ['action', 'target', 'layer', 'effectIndex', 'op', 'params', 'opacityBps', 'enabled'], 3, 8);
    const action = value(candidate, 'action'); const target = value(candidate, 'target'); const rawOp = value(candidate, 'op');
    if (!candidate || (action !== 'add' && action !== 'update' && action !== 'remove' && action !== 'toggle') || (target !== 'document' && target !== 'layer') || typeof rawOp !== 'string' || !SUPPORTED.has(rawOp)) return null;
    const op = rawOp as AgentEffectOpV1; const layer = value(candidate, 'layer'); const indexRaw = value(candidate, 'effectIndex');
    const opacityRaw = value(candidate, 'opacityBps'); const opacityBps = opacityRaw === undefined ? undefined : integer(opacityRaw, 1, 10_000);
    const enabledRaw = value(candidate, 'enabled');
    if (opacityBps === null) return null;
    if (action === 'add') {
      if (enabledRaw !== undefined) return null;
      if (target === 'layer' ? typeof layer !== 'string' || !HANDLE.test(layer) : layer !== undefined) return null;
      if (indexRaw !== undefined) return null;
      const paramsRaw = value(candidate, 'params'); const params = paramsRaw === undefined ? Object.freeze(Object.create(null)) : parseParams(op, paramsRaw, false);
      if (!params) return null;
      return freeze({ action, target, ...(target === 'layer' ? { layer: layer as string } : {}), op, params, ...(opacityBps === undefined ? {} : { opacityBps }) });
    }
    if (target !== 'layer' || typeof layer !== 'string' || !HANDLE.test(layer) || integer(indexRaw, 0, 255) === null) return null;
    if (action === 'update') {
      if (enabledRaw !== undefined) return null;
      const paramsRaw = value(candidate, 'params'); const params = paramsRaw === undefined ? undefined : parseParams(op, paramsRaw, false);
      if (paramsRaw !== undefined && !params || params === undefined && opacityBps === undefined) return null;
      return freeze({ action, target, layer, effectIndex: indexRaw as number, op, ...(params === undefined ? {} : { params: params as Readonly<Record<string, number | boolean | string>> }), ...(opacityBps === undefined ? {} : { opacityBps }) });
    }
    if (action === 'toggle') {
      if (value(candidate, 'params') !== undefined || opacityBps !== undefined || typeof enabledRaw !== 'boolean') return null;
      return freeze({ action, target, layer, effectIndex: indexRaw as number, op, enabled: enabledRaw });
    }
    if (value(candidate, 'params') !== undefined || opacityBps !== undefined || enabledRaw !== undefined) return null;
    return freeze({ action, target, layer, effectIndex: indexRaw as number, op });
  } catch { return null; }
}

export function agentEffectParamsForNodeV1(value: AgentManageEffectV1): Readonly<Record<string, AdjustmentParamValue>> {
  return (value.params ?? Object.freeze(Object.create(null))) as Readonly<Record<string, AdjustmentParamValue>>;
}
