/**
 * Deliberately separate lazy host entry. Importing the inert Studio grammar
 * must not pull editor-store publication proof into an ordinary workbench.
 */
export * from './publicationActivation';
export type {
  StudioEditorPublicationReservationTokenV1,
  StudioEditorPublicationWitnessTokenV1,
} from '@/state/studioEditorPublicationWitness';
