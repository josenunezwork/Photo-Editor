/**
 * Provider-facing contract for the first resource-backed Agent raster action.
 *
 * This module intentionally contains no document, pixel, canvas, or resource
 * access.  A later checked executor must resolve `layer` against the current
 * document graph and prove its postconditions before it can flip pixels.
 */

import { MAX_AGENT_DOCUMENT_GRAPH_LAYERS } from './agentDocumentGraphLimits';

const OWN = Object.prototype.hasOwnProperty;
const HANDLE = /^layer-(?:[1-9]|[1-9][0-9]{1,2})$/;

export const AGENT_RASTER_TRANSFORM_TOOL_V1 = 'gimpshop.transform_raster_layer' as const;
export const AGENT_RASTER_TRANSFORM_OPERATIONS_V1 = Object.freeze([
  'flip-horizontal',
  'flip-vertical',
] as const);

export type AgentRasterTransformOperationV1 = typeof AGENT_RASTER_TRANSFORM_OPERATIONS_V1[number];

/** Only opaque graph handles cross the provider boundary; local IDs never do. */
export interface AgentRasterTransformV1 {
  readonly layer: string;
  readonly operation: AgentRasterTransformOperationV1;
}

/** Public limits help a provider stay within the latest observed document graph. */
export const AGENT_RASTER_TRANSFORM_LIMITS_V1 = Object.freeze({
  maxLayerHandle: MAX_AGENT_DOCUMENT_GRAPH_LAYERS,
});

type PlainRecord = Record<string, unknown>;

function plainRecord(source: unknown): PlainRecord | null {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) return null;
  const prototype = Object.getPrototypeOf(source);
  return prototype === Object.prototype || prototype === null ? source as PlainRecord : null;
}

/**
 * Validates every own property descriptor before reading a value. This prevents
 * provider input from using getters, inherited values, symbols, or hidden data
 * to influence the locally-authoritative checked resource executor.
 */
function exactDataRecord(source: unknown, expected: readonly string[]): PlainRecord | null {
  const candidate = plainRecord(source);
  if (!candidate || Object.getOwnPropertySymbols(candidate).length !== 0) return null;
  const names = Object.getOwnPropertyNames(candidate);
  if (names.length !== expected.length || !names.every((name) => expected.includes(name))) return null;
  for (const name of names) {
    const descriptor = Object.getOwnPropertyDescriptor(candidate, name);
    if (!descriptor || !descriptor.enumerable || !OWN.call(descriptor, 'value')) return null;
  }
  return candidate;
}

function ownDataValue(source: PlainRecord, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(source, key);
  return descriptor && descriptor.enumerable && OWN.call(descriptor, 'value') ? descriptor.value : undefined;
}

function layerHandle(value: unknown): string | null {
  if (typeof value !== 'string' || !HANDLE.test(value)) return null;
  const index = Number(value.slice('layer-'.length));
  return index >= 1 && index <= MAX_AGENT_DOCUMENT_GRAPH_LAYERS ? value : null;
}

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>;
}

/**
 * Parses an exact, accessor-safe raster flip proposal. Rotation is deliberately
 * absent until a resource executor can apply, verify, revert, and dispose it.
 */
export function parseAgentRasterTransformV1(source: unknown): AgentRasterTransformV1 | null {
  try {
    const candidate = exactDataRecord(source, ['layer', 'operation']);
    if (!candidate) return null;
    const layer = layerHandle(ownDataValue(candidate, 'layer'));
    const operation = ownDataValue(candidate, 'operation');
    if (!layer || (operation !== 'flip-horizontal' && operation !== 'flip-vertical')) return null;
    return frozen({ layer, operation });
  } catch {
    // Proxy traps and malformed host objects are a closed provider-input failure.
    return null;
  }
}
