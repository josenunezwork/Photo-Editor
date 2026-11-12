import type { GeneralImageCollectionExecutionBinding } from './collectionTypes';

export const GENERAL_IMAGE_COLLECTION_EXECUTION_SCHEMA = 'general-image-collection-execution-v1' as const;
export const GENERAL_IMAGE_COLLECTION_EXECUTION_REVISION = 'original-python-execution-v1' as const;
export interface GeneralImageCollectionExecuteRequest {
  readonly version: 'general-image-v14';
  readonly taskId: string;
  readonly collectionBinding: GeneralImageCollectionExecutionBinding;
}
/** V3 support includes the original issued preparation and effective-mask execution gates. */
export interface GeneralImageCollectionExecutionCapability {
  readonly version: typeof GENERAL_IMAGE_COLLECTION_EXECUTION_SCHEMA;
  readonly executionRevision: typeof GENERAL_IMAGE_COLLECTION_EXECUTION_REVISION;
  readonly ready: boolean;
  readonly supportedSchemas: readonly ['general-image-method-v1'] | readonly ['general-image-method-v1', 'general-image-method-v3'];
}
