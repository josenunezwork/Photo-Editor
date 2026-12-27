import { refineSubjectCutout } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { admitSuppliedOutline, CAPABILITY_MAX_PRODUCT_SET_PIECES, PERSON_OUTLINE_ROUTE } from '@/lib/automation/generalImage/methodLocalSubject';
import type { ShownOutline } from '@/lib/library/shownOutlineStore';
import { fitHardCutoutEdge } from '@/lib/selection/hardCutoutEdge';

/** The outline a person showed, laid on the photo's own edge at full size and judged as every handed-in outline is. */
export function shownOutlineEvidence(source: Pick<LocalMethodSource, 'width' | 'height' | 'rgba'>, pixelDigest: string, shown: ShownOutline): NonNullable<LocalMethodSource['evidence']> {
  const { width, height } = source;
  // A photo no larger than the window's copy keeps the drawn outline, all or nothing: its edge is made as soft as the photo's.
  const alpha = fitHardCutoutEdge(refineSubjectCutout(source, shown.alpha, shown), { width, height, data: source.rgba });
  const { reason, confidence } = admitSuppliedOutline(source, alpha, CAPABILITY_MAX_PRODUCT_SET_PIECES);
  return { width, height, pixelDigest, route: PERSON_OUTLINE_ROUTE, ...(reason ? { refusalReason: reason } : { alpha, confidence, places: shown.places ?? [] }) };
}
