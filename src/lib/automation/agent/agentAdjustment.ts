import { getOpDefinition, hasOp } from '@/engine/ops/registry';
import type { AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';

/**
 * The intentionally small provider wire contract for adding a non-destructive
 * adjustment. It excludes spatial, procedural, text, resize, selection, and
 * map-shaped operations. A provider can only name an opaque layer handle.
 */
export const AGENT_ADJUSTMENT_OPS_V1 = [
  'brightness-contrast',
  'exposure',
  'vibrance',
  'color-temperature',
  'sharpen',
] as const satisfies readonly AdjustmentOpType[];

export type AgentAdjustmentOpV1 = typeof AGENT_ADJUSTMENT_OPS_V1[number];
export type AgentAdjustmentTargetV1 = 'document' | 'layer';

export interface AgentAdjustmentDocumentBindingV1 {
  readonly documentId: string;
  readonly revision: number;
}

export interface AgentAddAdjustmentV1 {
  readonly action: 'add';
  readonly target: AgentAdjustmentTargetV1;
  readonly layer?: string;
  readonly op: AgentAdjustmentOpV1;
  readonly params: Readonly<Record<string, number | boolean | string>>;
  readonly opacityBps?: number;
}

const own = Object.prototype.hasOwnProperty;
const MAX_HANDLE_LENGTH = 64;
const MAX_PARAMETER_COUNT = 8;
const HANDLE = /^layer-(?:[1-9][0-9]{0,2})$/;
const SUPPORTED = new Set<string>(AGENT_ADJUSTMENT_OPS_V1);

type UnknownRecord = Record<string, unknown>;

function record(source: unknown): UnknownRecord | null {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) return null;
  const prototype = Object.getPrototypeOf(source);
  return prototype === Object.prototype || prototype === null ? source as UnknownRecord : null;
}

/** Read only own data properties, without triggering accessors/prototypes. */
function data(source: unknown, key: string): unknown {
  const candidate = record(source);
  if (!candidate || !own.call(candidate, key)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(candidate, key);
  return descriptor && own.call(descriptor, 'value') && descriptor.enumerable ? descriptor.value : undefined;
}

function exactRecord(source: unknown, allowed: readonly string[], minimum: number, maximum: number): UnknownRecord | null {
  const candidate = record(source);
  if (!candidate || Object.getOwnPropertySymbols(candidate).length !== 0) return null;
  const keys = Object.keys(candidate);
  if (keys.length < minimum || keys.length > maximum || !keys.every((key) => allowed.includes(key))) return null;
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(candidate, key);
    if (!descriptor || !own.call(descriptor, 'value') || !descriptor.enumerable) return null;
  }
  return candidate;
}

function safeInteger(source: unknown, minimum: number, maximum: number): number | null {
  return typeof source === 'number' && Number.isSafeInteger(source) && source >= minimum && source <= maximum ? source : null;
}

function finite(source: unknown, minimum: number, maximum: number): number | null {
  return typeof source === 'number' && Number.isFinite(source) && source >= minimum && source <= maximum ? source : null;
}

function opaqueHandle(source: unknown): string | null {
  return typeof source === 'string' && source.length <= MAX_HANDLE_LENGTH && HANDLE.test(source) ? source : null;
}

function scalarParams(op: AgentAdjustmentOpV1, source: unknown): Readonly<Record<string, number | boolean | string>> | null {
  const candidate = exactRecord(source, getOpDefinition(op).params.map((spec) => spec.name), 1, MAX_PARAMETER_COUNT);
  if (!candidate) return null;
  const output: Record<string, number | boolean | string> = Object.create(null);
  for (const key of Object.keys(candidate)) {
    const spec = getOpDefinition(op).params.find((entry) => entry.name === key);
    if (!spec || (spec.kind !== 'slider' && spec.kind !== 'angle' && spec.kind !== 'choice' && spec.kind !== 'checkbox' && spec.kind !== 'color')) return null;
    const candidateValue = data(candidate, key);
    if (spec.kind === 'slider' || spec.kind === 'angle') {
      const parsed = finite(candidateValue, spec.min, spec.max);
      if (parsed === null) return null;
      output[key] = parsed;
    } else if (spec.kind === 'choice') {
      if (typeof candidateValue !== 'string' || !spec.options.some((option) => option.value === candidateValue)) return null;
      output[key] = candidateValue;
    } else if (spec.kind === 'checkbox') {
      if (typeof candidateValue !== 'boolean') return null;
      output[key] = candidateValue;
    } else {
      // None of the current V1 entries exposes a color, but retain a strict
      // registry-backed branch if a chosen future entry does.
      if (typeof candidateValue !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(candidateValue)) return null;
      output[key] = candidateValue.toLowerCase();
    }
  }
  return Object.freeze(output);
}

/** Parse an untrusted provider function argument without getters or extra keys. */
export function parseAgentAddAdjustmentV1(source: unknown): AgentAddAdjustmentV1 | null {
  try {
    const candidate = exactRecord(source, ['action', 'target', 'layer', 'op', 'params', 'opacityBps'], 4, 6);
    if (!candidate || data(candidate, 'action') !== 'add') return null;
    const target = data(candidate, 'target');
    const rawLayer = data(candidate, 'layer');
    const op = data(candidate, 'op');
    const opacityBpsRaw = data(candidate, 'opacityBps');
    if ((target !== 'document' && target !== 'layer') || typeof op !== 'string' || !SUPPORTED.has(op) || !hasOp(op)) return null;
    if (target === 'layer' ? !opaqueHandle(rawLayer) : rawLayer !== undefined) return null;
    const opacityBps = opacityBpsRaw === undefined ? undefined : safeInteger(opacityBpsRaw, 1, 10_000);
    if (opacityBps === null) return null;
    const params = scalarParams(op as AgentAdjustmentOpV1, data(candidate, 'params'));
    if (!params) return null;
    return Object.freeze(Object.assign(Object.create(null), {
      action: 'add' as const,
      target,
      ...(target === 'layer' ? { layer: rawLayer as string } : {}),
      op: op as AgentAdjustmentOpV1,
      params,
      ...(opacityBps !== undefined ? { opacityBps } : {}),
    }));
  } catch {
    return null;
  }
}

/** Converts only a checked V1 parameter record into the editor node value type. */
export function agentAdjustmentParamsForNodeV1(value: AgentAddAdjustmentV1): Readonly<Record<string, AdjustmentParamValue>> {
  return value.params as Readonly<Record<string, AdjustmentParamValue>>;
}
