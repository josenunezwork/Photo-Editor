import { deriveClassicalSubject, deriveLocalSubjectEvidence, localObjectModelMayAnswer, type LocalSubjectEvidence } from '@/lib/automation/generalImage/methodLocalSubject';
import { detectOverlayText } from '@/lib/marketplace/brandMarks';

import { localMethodClippedEdges, METHOD_CLIPPED_CONTACT } from '@/lib/automation/generalImage/methodLocalFraming';
import type { Rect, Size } from '@/lib/marketplace/types';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';

export interface ProjectMethodSubjectFraming {
  readonly sourceSize: Size;
  readonly bounds: Rect;
  readonly clipped?: ReturnType<typeof localMethodClippedEdges>;
}

export function projectMethodSubjectFraming(source: Size, subject: LocalSubjectEvidence, anchorClipped: boolean): ProjectMethodSubjectFraming | undefined {
  const { alpha } = subject;
  const bounds = alpha && wholeProductBounds(alpha, source);
  if (!alpha || !bounds) return undefined;
  const { width, height } = source;
  return { sourceSize: { width, height }, bounds, ...(anchorClipped && subject.borderContact > METHOD_CLIPPED_CONTACT
    ? { clipped: localMethodClippedEdges(alpha, source) } : {}) };
}

export interface ProjectSampleSubject {
  readonly framing?: ProjectMethodSubjectFraming;
  readonly subjectConfidence: number | null;
  readonly subjectRefusal: { readonly reason: string; readonly route: string } | null;
}

export const UNASSESSED_PROJECT_SAMPLE: ProjectSampleSubject = { subjectConfidence: null, subjectRefusal: null };

/** The picker stops where the on-device run would need the object model. */
export function assessProjectSampleSubject(source: Parameters<typeof deriveClassicalSubject>[0], original = false, anchorClipped = false): ProjectSampleSubject {
  if (original) {
    const overlay = detectOverlayText(source, null);
    if (overlay) {
      return {
        subjectConfidence: 0,
        subjectRefusal: {
          reason: overlay.confidence === 'high'
            ? (overlay.kinds.length > 0 && overlay.kinds.every(k => k === 'margin-text') ? 'margin-text' : 'overlay-text')
            : 'possible-overlay-text',
          route: 'mark-evidence',
        },
      };
    }
  }
  const classical = deriveClassicalSubject(source, anchorClipped);
  if (localObjectModelMayAnswer(classical)) return UNASSESSED_PROJECT_SAMPLE;
  const initial = classical.evidence;
  // The run rechecks admitted mattes after mapping them back to its working grid.
  const subject = original && initial.alpha ? deriveLocalSubjectEvidence(source, initial, anchorClipped) : initial;
  const framing = original && projectMethodSubjectFraming(source, subject, anchorClipped);
  return { ...(framing ? { framing } : {}), subjectConfidence: subject.confidence,
    subjectRefusal: subject.reason ? { reason: subject.reason, route: subject.route } : null };
}
