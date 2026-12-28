import { withoutDoubtedPieces, withPaleUpperParts } from '@/lib/automation/agent/creativePartner/regions/cutoutLastLook';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import type { WorkingSubjectCutout } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import { fitHardCutoutEdge, hasHardOutline } from '@/lib/selection/hardCutoutEdge';
import { finishSubject } from './subjectCutoutWorkerClient';

/** Ask's cut-out with the edge that Select Subject and Cut Out give, looked over in the worker so that the page goes on moving. */
export async function finishAskCutout(work: WorkingSubjectCutout, data: Uint8Array, face: FaceConfidenceGridV1 | null, signal: AbortSignal): Promise<Uint8Array | null> {
  const person = face !== null, { alpha, height, width } = work, photo = { width, height, data };
  const found = hasHardOutline(alpha, width, height) ? fitHardCutoutEdge(alpha, photo) : alpha;
  // The worker takes the pixels it is given for good.
  const read = async () => ({ width, height, data: data.slice() });
  const finished = await finishSubject({ alpha: found, unsure: false, person, hair: face?.hair ?? null }, width, height, { preview: read, full: read, refine: async seed => seed }, signal);
  if (!finished || signal.aborted) return null;
  return person ? finished.alpha : withPaleUpperParts(photo, withoutDoubtedPieces(found, finished.alpha, finished.unsure));
}
