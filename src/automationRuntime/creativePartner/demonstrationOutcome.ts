import type { CreativeAssignmentRefusalV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { DemonstrationRefusalV1 } from '@/lib/automation/agent/creativePartner/demonstration/demonstrationSpanClassifier';

/** Volatile Follow This Edit failure identity. It never crosses the assignment wire. */
export type DemonstrationFailureV1 = Readonly<{ origin: 'demonstration'; reason: DemonstrationRefusalV1 }>
  | Readonly<{ origin: 'assignment'; reason: CreativeAssignmentRefusalV1 }>;

export type DemonstrationPreparationOutcomeV1 = Readonly<{ code: 'proposed' | 'already-satisfied' | 'stopped' }>
  | Readonly<{ code: 'refused'; failure: DemonstrationFailureV1 }>;

export const demonstrationFailureV1 = (reason: DemonstrationRefusalV1): DemonstrationFailureV1 => Object.freeze({ origin: 'demonstration', reason });
export const assignmentFailureV1 = (reason: CreativeAssignmentRefusalV1): DemonstrationFailureV1 => Object.freeze({ origin: 'assignment', reason });
