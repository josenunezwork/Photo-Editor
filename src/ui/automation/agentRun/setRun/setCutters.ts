/** Who cuts out the photos of a set in the app: workers side by side, as many as this Mac has the cores and the memory for. */
import { knowCutAside } from '@/lib/automation/askSet/knowCutAside';
import type { SetHands } from '@/lib/automation/askSet/setPorts';
import { places, type SideBySide } from '@/lib/automation/askSet/sideBySide';
import type { SamFinder } from '@/lib/automation/cutTool/samLooks';
import { primeDeviceMemoryFromHost } from '@/lib/platform/deviceMemoryBudget';
import type { ObjectSegmentationReply, ObjectSegmentationRequest } from '@/lib/segmentation/objectSegmentationPort';
import { hasNativeCutter } from '@/ui/canvas/ask-face-lazy/cutterHere';
import { isSubjectObjectModelOnDevice } from '@/ui/canvas/cutout-finder/subjectObjectFinder';
import { nativeSegment } from '@/ui/canvas/segmentation-lazy/desktopNativeSegmentation';
import type { ObjectFinders } from '@/ui/canvas/segmentation-lazy/objectSegmentationFinders';

import { atOnceHere } from './atOnceHere';

/** A cut is with its finder for about half of its time. */
const FINDER_SHARE = 2;

/** The same model in the shell, behind the port that the workers ask. It takes one photo at a time. */
export function nativeFinders(): ObjectFinders {
  const inTurn = places(1), closed = new AbortController();
  const answer = async (request: ObjectSegmentationRequest): Promise<ObjectSegmentationReply> => {
    const { id } = request;
    if (request.kind !== 'object') return { id, error: 'The model of the shell finds things, not people.' };
    const { input } = request, plane = input.length / 3, side = Math.sqrt(plane), rgba = new Uint8Array(plane * 4);
    for (let p = 0; p < plane; p += 1) { for (let c = 0; c < 3; c += 1) rgba[p * 4 + c] = Math.round((input[c * plane + p]! + 0.5) * 255); rgba[p * 4 + 3] = 255; }
    const value = await inTurn(() => nativeSegment('isnet', { width: side, height: side, rgba }, { signal: closed.signal })).catch(() => null);
    return value ? { id, value } : { id, error: 'The cut-out model on this Mac did not answer.' };
  };
  return {
    connect() {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = ({ data }: MessageEvent<ObjectSegmentationRequest>) => { void answer(data).then((reply) => { port1.postMessage(reply); }); };
      return { port: port2, worked: () => undefined, disconnect: () => { port1.close(); } };
    },
    close: () => { closed.abort(); },
  };
}

/** The app's own model runs several at once and comes first; that of the shell works where the app's own was not fetched. */
export async function setCutters(sam: SamFinder | null): Promise<{ readonly atOnce: SideBySide; readonly know: SetHands['know']; readonly close: () => void }> {
  const [{ objectFinders }, isNative] = await Promise.all([import('@/ui/canvas/segmentation-lazy/objectSegmentationFinders'), isSubjectObjectModelOnDevice().then((isHere) => !isHere && hasNativeCutter()), primeDeviceMemoryFromHost()]);
  const atOnce = atOnceHere(), finders = isNative ? nativeFinders() : objectFinders(Math.ceil(atOnce.cuts / FINDER_SHARE));
  return { atOnce, know: knowCutAside({ most: atOnce.cuts, connect: finders.connect, sam }), close: finders.close };
}
