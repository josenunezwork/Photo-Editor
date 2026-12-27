import type { Compositor } from '@/engine/Compositor';
import type { HandPlan } from '@/lib/hand/contract';
import { cornersOf, rectAround, type HandCover } from '@/lib/hand/shape';
import { touched } from '@/lib/hand/touched';
import type { HandPoint } from '@/lib/hand/snapPath';
import type { HandThing } from '@/lib/hand/thing';
import type { Document } from '@/model/Document';
import { ASK_OBJECT_SELECTOR_EDGE, selectAskObject } from '@/ui/canvas/segmentation-lazy/askObjectSelector';
import { promptSegmentationClient } from '@/ui/canvas/segmentation-lazy/promptSegmentationClient';

const holds = ({ rect, data }: HandCover, p: HandPoint): boolean => {
  const x = Math.floor(p.x) - rect.x, y = Math.floor(p.y) - rect.y;
  return x >= 0 && y >= 0 && x < rect.w && y < rect.h && data[y * rect.w + x]! >= 0.5;
};

/**
 * What the strokes of a plan touch with `thing` and `not`; null for one that names nothing, or nothing that could be told
 * apart. The object finder that serves Ask's Point does it, on this device. It is not downloaded for this: a person says
 * yes to that when they point at something themselves.
 */
export async function findHandThings(plan: HandPlan, photo: Document, renderer: Pick<Compositor, 'captureCompositeSampleAsync'>, signal: AbortSignal): Promise<readonly (HandThing | null)[]> {
  // By the name that Ask's Point gives it, the photo is read by the finder once for both.
  const { width, height } = photo, sampleKey = `${photo.id}:${photo.revision}:${ASK_OBJECT_SELECTOR_EDGE}`, here = await promptSegmentationClient().isCached(), readAt = (edge: number) => renderer.captureCompositeSampleAsync(photo, edge, signal, undefined, true);
  /** What lies under each touch, all of it or only the part right there; null when one of them finds nothing. */
  const find = async (points: readonly HandPoint[], mode: 'click' | 'part'): Promise<HandCover[] | null> => {
    const covers: HandCover[] = [];
    for (const point of points) {
      const found = await selectAskObject({
        sampleKey, read: () => readAt(ASK_OBJECT_SELECTOR_EDGE), readAt, docWidth: width, docHeight: height, points: [point], mode, signal,
      }), cover = found.ok ? touched(found.mask, width, point) : null;
      if (!cover) return null;
      covers.push(cover);
    }
    return covers;
  };
  const longer = (covers: readonly HandCover[]): number => { const { w, h } = rectAround(covers.flatMap(({ rect }) => cornersOf(rect)), 0, photo)!; return Math.max(w, h); };
  const things: (HandThing | null)[] = [];
  for (const { thing, not, path, size } of plan.strokes) {
    if (!here || !(thing.length + not.length)) { things.push(null); continue; }
    if (!thing.length) { const off = await find(not, 'click'); things.push(off && { on: [], off }); continue; }
    const parts = await find(not, 'part');
    // A part that reaches over to the thing itself says nothing about it: then only what lies right at its touches is taken.
    const off = parts?.filter((part) => !thing.some((p) => holds(part, p))) ?? [];
    let on = parts && await find(thing, off.length === parts.length ? 'click' : 'part');
    // Things that touch each other come as one. The one that was meant is about as large as the program says.
    if (on && !path.length && size > 0 && longer(on) > 1.4 * size) { const one = await find(thing, 'part'); if (one && Math.abs(Math.log(longer(one) / size)) < Math.abs(Math.log(longer(on) / size))) on = one; }
    things.push(on && !not.some((p) => on.some((one) => holds(one, p)) && !off.some((one) => holds(one, p))) ? { on, off } : null);
  }
  return things;
}
