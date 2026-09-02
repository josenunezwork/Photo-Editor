/** Closed, provider-safe contract for reversible active-layer mask authoring. */
export const AGENT_LAYER_MASK_OPERATIONS_V1 = Object.freeze([
  'add-white-mask', 'add-black-mask', 'add-mask-from-selection', 'set-mask-enabled',
] as const);
export type AgentLayerMaskOperationV1 = typeof AGENT_LAYER_MASK_OPERATIONS_V1[number];
export type AgentManageLayerMaskV1 = Readonly<{ operation: 'add-white-mask' | 'add-black-mask' | 'add-mask-from-selection' }> | Readonly<{ operation: 'set-mask-enabled'; enabled: boolean }>;

const OWN = Object.prototype.hasOwnProperty;
const OPERATIONS = new Set<string>(AGENT_LAYER_MASK_OPERATIONS_V1);
type RecordValue = Record<string, unknown>;
function record(value: unknown): RecordValue | null { if (!value || typeof value !== 'object' || Array.isArray(value)) return null; const prototype = Object.getPrototypeOf(value); return prototype === Object.prototype || prototype === null ? value as RecordValue : null; }
function exact(value: unknown, keys: readonly string[]): RecordValue | null { const candidate = record(value); if (!candidate || Object.getOwnPropertySymbols(candidate).length !== 0) return null; const actual = Object.keys(candidate); if (actual.length !== keys.length || !actual.every((key) => keys.includes(key))) return null; return actual.every((key) => { const descriptor = Object.getOwnPropertyDescriptor(candidate, key); return Boolean(descriptor?.enumerable && OWN.call(descriptor, 'value')); }) ? candidate : null; }
function data(value: RecordValue | null, key: string): unknown { const descriptor = value && Object.getOwnPropertyDescriptor(value, key); return descriptor?.enumerable && OWN.call(descriptor, 'value') ? descriptor.value : undefined; }
function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>; }

/** Parses only own enumerable data properties; getters, inherited keys, and extras fail closed. */
export function parseAgentManageLayerMaskV1(value: unknown): AgentManageLayerMaskV1 | null {
  try {
    const operation = data(record(value), 'operation');
    if (typeof operation !== 'string' || !OPERATIONS.has(operation)) return null;
    if (operation === 'set-mask-enabled') { const candidate = exact(value, ['operation', 'enabled']); const enabled = data(candidate, 'enabled'); return candidate && typeof enabled === 'boolean' ? frozen({ operation, enabled }) : null; }
    return exact(value, ['operation']) ? frozen({ operation: operation as 'add-white-mask' | 'add-black-mask' | 'add-mask-from-selection' }) : null;
  } catch { return null; }
}
