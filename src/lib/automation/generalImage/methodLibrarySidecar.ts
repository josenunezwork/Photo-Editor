/** Advisory sidecars remain separate from immutable method and qualification bytes. */
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import type { ExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageMethodLearningObservations, type GeneralImageMethodLearningBinding, type GeneralImageMethodLearningObservation } from './methodLearning';

export interface GeneralImageMethodLearningSidecar {
  readonly observations: readonly GeneralImageMethodLearningObservation[];
  readonly warning: 'invalid-observations' | null;
  readonly signature: string | null;
}
const BUDGET = { maxDepth: 8, maxNodes: 256, maxStringCodeUnits: 8000, maxUtf8Bytes: 24000 };
const EMPTY = Object.freeze([]) as readonly GeneralImageMethodLearningObservation[];

/** A bounded graph signature keeps cyclic invalid sidecars comparable for explicit removal. */
function sidecarSignature(value: unknown): string | null {
  try { return canonicalStableJson(value, BUDGET); } catch { /* Invalid JSON may still be bounded structured-clone data. */ }
  try {
    const seen = new Map<object, number>();
    const graph: unknown[] = [];
    let nodes = 0;
    let stringUnits = 0;
    const visit = (item: unknown, depth: number): unknown => {
      if (++nodes > BUDGET.maxNodes || depth > BUDGET.maxDepth) throw new Error('Sidecar exceeds structural budget.');
      if (typeof item === 'string') {
        stringUnits += item.length;
        if (stringUnits > BUDGET.maxStringCodeUnits) throw new Error('Sidecar exceeds string budget.');
      }
      if (item === null || typeof item === 'string' || typeof item === 'boolean'
        || typeof item === 'number' && Number.isFinite(item)) return item;
      if (typeof item !== 'object') throw new Error('Sidecar contains unsupported data.');
      const prior = seen.get(item);
      if (prior !== undefined) return { ref: prior };
      const array = Array.isArray(item);
      const prototype = Object.getPrototypeOf(item);
      if (prototype !== null && prototype !== (array ? Array.prototype : Object.prototype)
        || Object.getOwnPropertySymbols(item).length) throw new Error('Sidecar contains unsupported data.');
      const ownKeys = Object.getOwnPropertyNames(item);
      if (ownKeys.length - (array ? 1 : 0) > BUDGET.maxNodes - nodes) throw new Error('Sidecar exceeds structural budget.');
      const keys = ownKeys.filter(key => !array || key !== 'length').sort();
      const index = graph.length;
      seen.set(item, index);
      graph.push(null);
      const entries = keys.map(key => {
        stringUnits += key.length;
        if (stringUnits > BUDGET.maxStringCodeUnits) throw new Error('Sidecar exceeds string budget.');
        const descriptor = Object.getOwnPropertyDescriptor(item, key);
        if (!descriptor || !descriptor.enumerable || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) throw new Error('Sidecar contains unsupported data.');
        return [key, visit(descriptor.value, depth + 1)];
      });
      graph[index] = array ? ['array', Object.getOwnPropertyDescriptor(item, 'length')?.value, entries] : ['object', entries];
      return { ref: index };
    };
    const root = visit(value, 0);
    return `graph:${canonicalStableJson([root, graph], { ...BUDGET, maxDepth: 12, maxNodes: 2048, maxStringCodeUnits: 12000 })}`;
  } catch { return null; }
}

/** Malformed advisory data cannot hide a valid saved definition or issue qualification. */
export function readMethodLibrarySidecar(row: ExactDataRecord, binding: GeneralImageMethodLearningBinding): GeneralImageMethodLearningSidecar {
  if (!Object.prototype.hasOwnProperty.call(row, 'learningObservations')) return { observations: EMPTY, warning: null, signature: 'absent' };
  const observations = parseGeneralImageMethodLearningObservations(row.learningObservations, binding);
  const signature = sidecarSignature(row.learningObservations);
  // Invalid observations remain inert; clearing them requires a comparable stored snapshot.
  return observations && signature !== null ? { observations, warning: null, signature: `valid:${signature}` }
    : { observations: EMPTY, warning: 'invalid-observations', signature: signature === null ? null : `invalid:${signature}` };
}

export function methodLibraryBaseBytes(row: ExactDataRecord): string {
  const { learningObservations: _observations, ...base } = row;
  return JSON.stringify(base);
}
