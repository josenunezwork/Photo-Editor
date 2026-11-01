import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { collectionId } from './collectionGuards';
import { parseGeneralImageCollectionExecutionBinding } from './collectionReceiptProtocol';
import { GENERAL_IMAGE_COLLECTION_EXECUTION_SCHEMA as SCHEMA, GENERAL_IMAGE_COLLECTION_EXECUTION_REVISION as REVISION, type GeneralImageCollectionExecuteRequest, type GeneralImageCollectionExecutionCapability } from './collectionExecuteTypes';

export function parseGeneralImageCollectionExecuteRequest(value: unknown): GeneralImageCollectionExecuteRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'collectionBinding'] });
  const collectionBinding = v ? parseGeneralImageCollectionExecutionBinding(v.collectionBinding) : null;
  return v?.version === 'general-image-v13' && collectionId(v.taskId) && collectionBinding
    ? { version: 'general-image-v13', taskId: v.taskId, collectionBinding } : null;
}
export function parseGeneralImageCollectionExecutionCapability(value: unknown): GeneralImageCollectionExecutionCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'executionRevision', 'ready', 'supportedSchemas'] });
  const schemas = v ? readDenseDataArray(v.supportedSchemas, 2) : null;
  if (!v || v.version !== SCHEMA || v.executionRevision !== REVISION || typeof v.ready !== 'boolean' || !schemas || schemas[0] !== 'general-image-method-v1' || !(schemas.length === 1 || schemas.length === 2 && schemas[1] === 'general-image-method-v3')) return null;
  return { version: SCHEMA, executionRevision: REVISION, ready: v.ready, supportedSchemas: schemas.length === 1 ? ['general-image-method-v1'] : ['general-image-method-v1', 'general-image-method-v3'] };
}
/** Route selection precedes dispatch; this predicate grants no retry or execution authority. */
export function supportsGeneralImageCollectionCompactExecution(value: unknown, definition: GeneralImageMethodDefinition): boolean {
  const capability = parseGeneralImageCollectionExecutionCapability(value);
  return !!capability?.ready && definition.artifact.kind === 'python' && capability.supportedSchemas.some(schema => schema === definition.schema);
}
