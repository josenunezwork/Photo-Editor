/** Strict, non-spatial wire contract for the Agent selection algebra tool. */
export const AGENT_SELECTION_OPERATIONS_V1 = [
  'select-all', 'clear', 'invert', 'feather', 'grow', 'shrink', 'border',
] as const;

export type AgentSelectionOperationV1 = typeof AGENT_SELECTION_OPERATIONS_V1[number];

export interface AgentSelectionDocumentBindingV1 {
  readonly documentId: string;
  readonly revision: number;
}

export interface AgentManageSelectionV1 {
  readonly operation: AgentSelectionOperationV1;
  readonly radius?: number;
}

const own = Object.prototype.hasOwnProperty;
const radiusOperations = new Set<AgentSelectionOperationV1>(['feather', 'grow', 'shrink', 'border']);
const operations = new Set<string>(AGENT_SELECTION_OPERATIONS_V1);
type UnknownRecord = Record<string, unknown>;

function exactRecord(source: unknown, allowed: readonly string[], min: number, max: number): UnknownRecord | null {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) return null;
  if (Object.getPrototypeOf(source) !== Object.prototype && Object.getPrototypeOf(source) !== null) return null;
  if (Object.getOwnPropertySymbols(source).length !== 0) return null;
  const keys = Object.keys(source);
  if (keys.length < min || keys.length > max || !keys.every((key) => allowed.includes(key))) return null;
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(source, key);
    if (!descriptor || !own.call(descriptor, 'value') || !descriptor.enumerable) return null;
  }
  return source as UnknownRecord;
}

function data(source: UnknownRecord, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(source, key);
  return descriptor && own.call(descriptor, 'value') && descriptor.enumerable ? descriptor.value : undefined;
}

/** Parses only own enumerable data properties, never getters or inherited input. */
export function parseAgentManageSelectionV1(source: unknown): AgentManageSelectionV1 | null {
  try {
    const candidate = exactRecord(source, ['operation', 'radius'], 1, 2);
    if (!candidate) return null;
    const rawOperation = data(candidate, 'operation');
    if (typeof rawOperation !== 'string' || !operations.has(rawOperation)) return null;
    const operation = rawOperation as AgentSelectionOperationV1;
    const rawRadius = data(candidate, 'radius');
    if (radiusOperations.has(operation)) {
      // The browser Selection implementation is deliberately CPU-only today;
      // this keeps even accepted requests within a Photoshop-useful, bounded
      // radius range before execution applies its image-size work budget.
      if (typeof rawRadius !== 'number' || !Number.isSafeInteger(rawRadius) || rawRadius < 1 || rawRadius > 512) return null;
      return Object.freeze(Object.assign(Object.create(null), { operation, radius: rawRadius }));
    }
    if (rawRadius !== undefined) return null;
    return Object.freeze(Object.assign(Object.create(null), { operation }));
  } catch {
    return null;
  }
}
