import type { BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { deriveClassicalSubject, resampleAlphaArea } from '@/lib/automation/generalImage/methodLocalSubject';
import { quickOutlineAnswer } from '@/lib/marketplace/outlineFromPhoto';
import { readPaper, standsWithoutModel } from '@/lib/marketplace/plainPaper';
import { parseHexBackgroundColor } from '@/lib/selection/subjectBackgroundFill';
import { assessProjectSampleSubject, UNASSESSED_PROJECT_SAMPLE, type ProjectSampleSubject } from './projectMethodSampleSubject';

/** What of a look decides which pixels the run separates, and whether it then wants the product drawn closer. */
export interface LookSubjectRules {
  readonly anchorClipped: boolean;
  /** Left out for a look that lays no background, or when the photo is read for no look in particular. */
  readonly background?: string;
}

/**
 * The picker's answer about an original, for one look. On its background the run asks the object model for a closer outline
 * wherever the quick one keeps old backdrop and on plain colored paper, so such a photo gets no answer here, like any other that
 * may need the model.
 */
export function assessProjectSampleForLook(
  source: Parameters<typeof deriveClassicalSubject>[0],
  { anchorClipped, background }: LookSubjectRules,
  markSet?: BrandMarkSet | null,
  prepared?: ReturnType<typeof deriveClassicalSubject>,
): ProjectSampleSubject {
  if (!background) return assessProjectSampleSubject(source, true, anchorClipped, markSet, prepared);
  const classical = prepared ?? deriveClassicalSubject(source, anchorClipped);
  const subject = assessProjectSampleSubject(source, true, anchorClipped, markSet, classical);
  if (subject.subjectRefusal || subject.subjectConfidence === null) return subject;
  const newGround = parseHexBackgroundColor(background), answer = quickOutlineAnswer(source, classical, newGround), { working } = classical;
  const paper = answer && !answer.held && !classical.hasAlpha && !anchorClipped ? readPaper(working, newGround) : null;
  const asksModel = answer?.held || (paper && !standsWithoutModel(paper, resampleAlphaArea(answer!.mask, source.width, source.height, working.width, working.height)));
  return asksModel ? UNASSESSED_PROJECT_SAMPLE : subject;
}
