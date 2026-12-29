import type { CreativeSourceStampV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';

export function creativeSourceStampIsValidV1(source: CreativeSourceStampV1): boolean {
  return Boolean(source) && typeof source.documentId === 'string' && source.documentId.length > 0
    && typeof source.snapshotId === 'string' && source.snapshotId.length > 0
    && [source.revision, source.generation, source.resourceGeneration].every(value => Number.isSafeInteger(value) && value >= 0);
}
