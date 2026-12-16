import { analyzePhotoForBrandMarks, type BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import {
  deriveClassicalSubject,
  deriveLocalSubjectEvidence,
  localObjectModelMayAnswer,
  validateLocalMethodMarkEvidence,
  type LocalSubjectEvidence,
  type ValidatedLocalMethodMark,
} from '@/lib/automation/generalImage/methodLocalSubject';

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
export function assessProjectSampleSubject(
  source: Parameters<typeof deriveClassicalSubject>[0],
  original = false,
  anchorClipped = false,
  markSet?: BrandMarkSet | null,
  rawClassical?: ReturnType<typeof deriveClassicalSubject>,
): ProjectSampleSubject {
  let workingSource = source;
  let validatedMark: ValidatedLocalMethodMark | null = null;
  if (original) {
    const analysis = analyzePhotoForBrandMarks(
      { width: source.width, height: source.height, rgba: source.rgba },
      markSet ?? { templates: [], photos: 0 },
    );
    if (analysis.overlayText) {
      const overlay = analysis.overlayText;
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
    if (analysis.mark) {
      const validated = validateLocalMethodMarkEvidence(
        { width: source.width, height: source.height, rgba: source.rgba },
        'sample-subject',
        {
          width: source.width,
          height: source.height,
          pixelDigest: 'sample-subject',
          mark: {
            template: analysis.mark.template,
            corner: analysis.mark.corner,
            templateBox: analysis.mark.templateBox,
            templatePatchRgba: analysis.mark.templatePatchRgba,
            templatePatchInk: analysis.mark.templatePatchInk,
            box: analysis.mark.box,
            ink: analysis.mark.ink,
            onPlainBackground: analysis.mark.onPlainBackground,
            touchesProduct: analysis.mark.touchesProduct,
            hasUnexplainedInk: analysis.mark.hasUnexplainedInk,
            confidence: analysis.mark.confidence,
          },
        },
      );
      if (validated.ok && validated.mark) {
        validatedMark = validated.mark;
        if (!validated.mark.onPlainBackground && !validated.mark.hasUnexplainedInk) {
          return {
            subjectConfidence: 0,
            subjectRefusal: { reason: 'mark-not-on-plain-background', route: 'mark-evidence' },
          };
        }
        if (validated.mark.onPlainBackground && validated.mark.cleanedRgba) {
          workingSource = { ...source, rgba: validated.mark.cleanedRgba };
        }
      }
    }
  }
  const classical = (workingSource === source ? rawClassical : undefined) ?? deriveClassicalSubject(workingSource, anchorClipped);
  // Whether given-back plates are enough depends on the Look's background, which the picker does not know.
  if (localObjectModelMayAnswer(classical) || classical.evidence.platesGivenBack) return UNASSESSED_PROJECT_SAMPLE;
  const initial = classical.evidence;
  // The run rechecks admitted mattes after mapping them back to its working grid.
  const subject = original && initial.alpha ? deriveLocalSubjectEvidence(workingSource, initial, anchorClipped) : initial;
  if (!subject.reason && validatedMark && !validatedMark.onPlainBackground) {
    return {
      subjectConfidence: 0,
      subjectRefusal: { reason: 'mark-not-on-plain-background', route: 'mark-evidence' },
    };
  }
  const framing = original && projectMethodSubjectFraming(workingSource, subject, anchorClipped);
  return { ...(framing ? { framing } : {}), subjectConfidence: subject.confidence,
    subjectRefusal: subject.reason ? { reason: subject.reason, route: subject.route } : null };
}
