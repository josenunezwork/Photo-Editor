import type { OpenCollectionLearningSourceResult } from '@/lib/automation/generalImage/collection/collectionLearningTypes';
import type { OpenCollectionIndividualSourceResult } from '@/lib/automation/generalImage/collection/collectionIndividualEditTypes';

export type GeneralImageCollectionHandoff =
  | Readonly<{ kind: 'develop-method'; source: Extract<OpenCollectionLearningSourceResult, { status: 'ready' }> }>
  | Readonly<{ kind: 'edit-individually'; source: Extract<OpenCollectionIndividualSourceResult, { status: 'ready' }> }>;
