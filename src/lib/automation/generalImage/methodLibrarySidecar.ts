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

/** Malformed advisory data cannot hide a valid saved definition or issue qualification. */
export function readMethodLibrarySidecar(row: ExactDataRecord, binding: GeneralImageMethodLearningBinding): GeneralImageMethodLearningSidecar {
  if (!Object.prototype.hasOwnProperty.call(row, 'learningObservations')) return { observations: EMPTY, warning: null, signature: 'absent' };
  const observations = parseGeneralImageMethodLearningObservations(row.learningObservations, binding);
  let signature: string | null;
  try { signature = canonicalStableJson(row.learningObservations, BUDGET); } catch { signature = null; }
  // Noncanonical payloads admit no observations; only explicit clear-all may remove that invalid state.
  return observations ? { observations, warning: null, signature: `valid:${signature}` }
    : { observations: EMPTY, warning: 'invalid-observations', signature: signature === null ? null : `invalid:${signature}` };
}

export function methodLibraryBaseBytes(row: ExactDataRecord): string {
  const { learningObservations: _observations, ...base } = row;
  return JSON.stringify(base);
}
