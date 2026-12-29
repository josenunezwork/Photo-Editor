import { isExactDataRecord } from '@/lib/automation/guards';
import {
  type CreativeSourceStampV1,
} from './creativeSessionTypes';

export function creativeIdentifierIsValidV1(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/u.test(value);
}
export function creativeCounterIsValidV1(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER;
}

/** Exact-key input validation never calls accessors or returns foreign objects. */
export function parseCreativeSourceStampV1(value: unknown): CreativeSourceStampV1 | null {
  try {
    if (!isExactDataRecord(value) || !exactKeys(value, ['documentId', 'revision', 'generation', 'resourceGeneration', 'snapshotId'])) return null;
    const { documentId, revision, generation, resourceGeneration, snapshotId } = value;
    if (!creativeIdentifierIsValidV1(documentId) || !creativeIdentifierIsValidV1(snapshotId)
      || !creativeCounterIsValidV1(revision) || !creativeCounterIsValidV1(generation) || !creativeCounterIsValidV1(resourceGeneration)) return null;
    return Object.freeze({ documentId, revision, generation, resourceGeneration, snapshotId });
  } catch { return null; }
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}
