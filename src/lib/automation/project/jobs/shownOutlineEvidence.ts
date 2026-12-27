import { refineSubjectCutout } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { admitSuppliedOutline, PERSON_OUTLINE_ROUTE } from '@/lib/automation/generalImage/methodLocalSubject';
import type { ShownOutline } from '@/lib/library/shownOutlineStore';

/** The outline a person showed, laid on the photo's own edge at full size and judged as every handed-in outline is. */
export function shownOutlineEvidence(source: Pick<LocalMethodSource, 'width' | 'height' | 'rgba'>, pixelDigest: string, shown: ShownOutline): NonNullable<LocalMethodSource['evidence']> {
  const { width, height } = source;
  const alpha = refineSubjectCutout(source, shown.alpha, shown);
  const { reason, confidence } = admitSuppliedOutline(source, alpha, 2);
  return { width, height, pixelDigest, route: PERSON_OUTLINE_ROUTE, ...(reason ? { refusalReason: reason } : { alpha, confidence, places: shown.places ?? [] }) };
}
