import { deriveClassicalSubject, deriveLocalSubjectEvidence, localObjectModelMayAnswer } from '@/lib/automation/generalImage/methodLocalSubject';

export interface ProjectSampleSubject {
  readonly subjectConfidence: number | null;
  readonly subjectRefusal: { readonly reason: string; readonly route: string } | null;
}

export const UNASSESSED_PROJECT_SAMPLE: ProjectSampleSubject = { subjectConfidence: null, subjectRefusal: null };

/** The picker stops where the on-device run would need the object model. */
export function assessProjectSampleSubject(source: Parameters<typeof deriveClassicalSubject>[0], original = false, anchorClipped = false): ProjectSampleSubject {
  const classical = deriveClassicalSubject(source, anchorClipped);
  if (localObjectModelMayAnswer(classical)) return UNASSESSED_PROJECT_SAMPLE;
  const initial = classical.evidence;
  // The run rechecks admitted mattes after mapping them back to its working grid.
  const subject = original && initial.alpha ? deriveLocalSubjectEvidence(source, initial, anchorClipped) : initial;
  return { subjectConfidence: subject.confidence,
    subjectRefusal: subject.reason ? { reason: subject.reason, route: subject.route } : null };
}
