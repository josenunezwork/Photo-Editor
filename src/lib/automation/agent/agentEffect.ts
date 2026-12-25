import { LEVELS_CHANNELS, OP_DEFINITIONS, getOpDefinition, opUsesSeed, type ParamSpec } from '@/engine/ops/registry';
import type { AdjustmentOpType, AdjustmentParamValue, LevelsChannelState, LevelsMap } from '@/model/AdjustmentNode';

export type AgentEffectActionV1 = 'add' | 'update' | 'remove' | 'toggle';
export type AgentEffectTargetV1 = 'document' | 'layer';
export type AgentEffectParamV1 = number | boolean | string | number[] | LevelsMap;
export interface AgentEffectDocumentBindingV1 { readonly documentId: string; readonly revision: number; }
export interface AgentManageEffectV1 {
  readonly action: AgentEffectActionV1;
  readonly target: AgentEffectTargetV1;
  readonly layer?: string;
  readonly effectIndex?: number;
  readonly op: AgentEffectOpV1;
  readonly params?: Readonly<Record<string, AgentEffectParamV1>>;
  readonly opacityBps?: number;
  /** Required desired state for `toggle`; this is never an inversion command. */
  readonly enabled?: boolean;
}

const OWN = Object.prototype.hasOwnProperty;
const HANDLE = /^layer-(?:[1-9][0-9]{0,2})$/;
const COLOR = /^#[0-9a-f]{6}$/;
const MAX_PARAMS = 32;
const SCALAR_KINDS = new Set<ParamSpec['kind']>(['slider', 'angle', 'choice', 'checkbox', 'color']);

function fixedNumericArray(spec: ParamSpec): spec is Extract<ParamSpec, { kind: 'slider' | 'angle' }> {
  return (spec.kind === 'slider' || spec.kind === 'angle')
    && Array.isArray(spec.defaultValue) && spec.defaultValue.every((entry) => typeof entry === 'number');
}
function supportsParam(spec: ParamSpec): boolean {
  return spec.name !== 'seed' && (SCALAR_KINDS.has(spec.kind)
    ? !Array.isArray(spec.defaultValue) || fixedNumericArray(spec)
    : spec.kind === 'levels');
}

/** Registry-derived, frozen public ops: complex maps and procedural hidden seeds stay local. */
export const AGENT_EFFECT_OPS_V1 = Object.freeze(OP_DEFINITIONS
  // 3D LUT payloads are local binary assets selected through a browser picker;
  // a model must never name, upload, or fabricate that asset reference.
  // Gradient Map is a local-authored ramp. The agent may still add, toggle,
  // remove, or set node opacity for the default node; its `gradient` payload
  // remains deliberately unparsable by the generic scalar grammar below.
  // A step that finds its own area (Smooth Skin) would cover the whole photo, here and in a replayed recording.
  .filter((definition) => definition.type !== '3d-lut' && !definition.findsItsArea
    && !opUsesSeed(definition)
    && (definition.type === 'gradient-map' || definition.params.every(supportsParam)))
  .map((definition) => definition.type)) as readonly AdjustmentOpType[];
export type AgentEffectOpV1 = typeof AGENT_EFFECT_OPS_V1[number];
const SUPPORTED = new Set<string>(AGENT_EFFECT_OPS_V1);

const VIGNETTE_PLACEMENT_PARAMS: readonly string[] = Object.freeze(['centerX', 'centerY', 'radiusX', 'radiusY']);
/**
 * The settings an unplanned `add` must state in the goal. Vignette placement (centre and ellipse
 * radii) is one all-or-none group whose defaults draw the centred, full-frame vignette the op drew
 * before the fields existed: an add that carries none of them is the effect a goal has always
 * described, and an add that carries any of them owes all four, each stated like any other setting.
 * Mirrors the Ask vignette value (`assignmentValidation`) and the look snapshot upgrade.
 */
export function agentEffectAddStatedParamsV1(op: AgentEffectOpV1, carried: Readonly<Record<string, unknown>> = {}): readonly ParamSpec[] {
  const specs = getOpDefinition(op).params;
  if (op !== 'vignette' || VIGNETTE_PLACEMENT_PARAMS.some((name) => Object.hasOwn(carried, name))) return specs;
  return specs.filter((spec) => !VIGNETTE_PLACEMENT_PARAMS.includes(spec.name));
}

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

function denseDataArray(value: unknown, length: number): value is readonly unknown[] {
  if (!Array.isArray(value) || value.length !== length || Object.getOwnPropertySymbols(value).length !== 0 || Object.keys(value).length !== length) return false;
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !descriptor.enumerable || !OWN.call(descriptor, 'value')) return false;
  }
  return true;
}
function parseNumericArray(raw: unknown, spec: Extract<ParamSpec, { kind: 'slider' | 'angle' }>): number[] | null {
  if (!Array.isArray(spec.defaultValue) || !denseDataArray(raw, spec.defaultValue.length)) return null;
  const parsed: number[] = [];
  for (const entry of raw) { const next = number(entry, spec.min, spec.max); if (next === null) return null; parsed.push(next); }
  return Object.freeze(parsed) as number[];
}
const LEVELS_FIELDS = ['lowInput', 'highInput', 'gamma', 'lowOutput', 'highOutput', 'clampInput', 'clampOutput'] as const;
function parseLevelsChannel(raw: unknown): Readonly<LevelsChannelState> | null {
  const channel = exact(raw, LEVELS_FIELDS, LEVELS_FIELDS.length, LEVELS_FIELDS.length);
  if (!channel) return null;
  const lowInput = number(value(channel, 'lowInput'), 0, 1); const highInput = number(value(channel, 'highInput'), 0, 1);
  const gamma = number(value(channel, 'gamma'), 0.1, 10); const lowOutput = number(value(channel, 'lowOutput'), 0, 1); const highOutput = number(value(channel, 'highOutput'), 0, 1);
  const clampInput = value(channel, 'clampInput'); const clampOutput = value(channel, 'clampOutput');
  if (lowInput === null || highInput === null || gamma === null || lowOutput === null || highOutput === null || typeof clampInput !== 'boolean' || typeof clampOutput !== 'boolean') return null;
  return Object.freeze({ lowInput, highInput, gamma, lowOutput, highOutput, clampInput, clampOutput });
}
function parseLevelsMap(raw: unknown): LevelsMap | null {
  const map = exact(raw, LEVELS_CHANNELS, LEVELS_CHANNELS.length, LEVELS_CHANNELS.length);
  if (!map) return null;
  const output = Object.create(null) as LevelsMap;
  for (const channel of LEVELS_CHANNELS) { const parsed = parseLevelsChannel(value(map, channel)); if (!parsed) return null; output[channel] = parsed; }
  return Object.freeze(output) as LevelsMap;
}
function parseParams(op: AgentEffectOpV1, source: unknown, required: boolean): Readonly<Record<string, AgentEffectParamV1>> | null {
  const specs = getOpDefinition(op).params;
  const candidate = exact(source, specs.map((spec) => spec.name), required && specs.length > 0 ? 1 : 0, Math.min(MAX_PARAMS, specs.length));
  if (!candidate) return null;
  const output: Record<string, AgentEffectParamV1> = Object.create(null);
  for (const key of Object.keys(candidate)) {
    const spec = specs.find((entry) => entry.name === key);
    const raw = value(candidate, key);
    if (!spec) return null;
    if (spec.kind === 'slider' || spec.kind === 'angle') { const parsed = Array.isArray(spec.defaultValue) ? parseNumericArray(raw, spec) : number(raw, spec.min, spec.max); if (parsed === null) return null; output[key] = parsed; }
    else if (spec.kind === 'choice') { if (typeof raw !== 'string' || !spec.options.some((option) => option.value === raw)) return null; output[key] = raw; }
    else if (spec.kind === 'checkbox') { if (typeof raw !== 'boolean') return null; output[key] = raw; }
    else if (spec.kind === 'color') { if (typeof raw !== 'string' || !COLOR.test(raw)) return null; output[key] = raw; }
    else if (spec.kind === 'levels') { const parsed = parseLevelsMap(raw); if (!parsed) return null; output[key] = parsed; }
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
      const paramsRaw = value(candidate, 'params'); const params = paramsRaw === undefined ? undefined : parseParams(op, paramsRaw, true);
      if ((paramsRaw !== undefined && !params) || (params === undefined && opacityBps === undefined)) return null;
      return freeze({ action, target, layer, effectIndex: indexRaw as number, op, ...(params === undefined ? {} : { params: params as Readonly<Record<string, AgentEffectParamV1>> }), ...(opacityBps === undefined ? {} : { opacityBps }) });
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
