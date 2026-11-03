import type { OpenCollectionRevisionSourceResult } from '@/lib/automation/generalImage/collection/collectionRevisionSourceTypes';
import type { CollectionEditionStore } from '@/lib/automation/generalImage/collection/collectionEditionTypes';
import type { CollectionRevisionSession, CollectionRevisionAdded } from '@/automationRuntime/generalImage/generalImageCollectionRevisionController';
import type { OpenCollectionLearningSourceResult } from '@/lib/automation/generalImage/collection/collectionLearningTypes';
import type { OpenCollectionIndividualSourceResult } from '@/lib/automation/generalImage/collection/collectionIndividualEditTypes';

export type GeneralImageCollectionHandoff =
  | Readonly<{ kind: 'develop-method'; source: Extract<OpenCollectionLearningSourceResult, { status: 'ready' }> }>
  | Readonly<{ kind: 'edit-individually'; source: Extract<OpenCollectionIndividualSourceResult, { status: 'ready' }> }>
  | Readonly<{ kind: 'revise-version'; source: Extract<OpenCollectionRevisionSourceResult, { status: 'ready' }>; session: CollectionRevisionSession; store: CollectionEditionStore; onAdded: (result: CollectionRevisionAdded) => void }>;

export type GeneralImageCollectionRevisionHandoffCallback = (source: Extract<OpenCollectionRevisionSourceResult, { status: 'ready' }>, address: string, store: CollectionEditionStore, onAdded: (result: CollectionRevisionAdded) => void) => void;
