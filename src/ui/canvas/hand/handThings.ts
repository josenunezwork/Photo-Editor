import type { Compositor } from '@/engine/Compositor';
import type { HandPlan } from '@/lib/hand/contract';
import { findThingInPhoto } from '@/lib/hand/findThing';
import { cornersOf, rectAround, type HandCover } from '@/lib/hand/shape';
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import type { HandThing } from '@/lib/hand/thing';
import type { Document } from '@/model/Document';
import { ASK_OBJECT_SELECTOR_EDGE, selectAskObject } from '@/ui/canvas/segmentation-lazy/askObjectSelector';
import { promptSegmentationClient } from '@/ui/canvas/segmentation-lazy/promptSegmentationClient';

/** The finder's marks end up to this share of the photo short of its border. */
const SHORT = 0.0055;

/** The part of a mark that hangs together under a touch, cut out of it: a spoon beside a cup is a thing of its own. */
function touched(mark: Float32Array, width: number, touch: HandPoint): HandCover | null {
  const height = mark.length / width, short = Math.ceil(Math.max(width, height) * SHORT), from: number[] = [], to: number[] = [], row: number[] = [], part: number[] = [];
  const first = (run: number): number => { let i = run; while (part[i] !== i) i = part[i]!; part[run] = i; return i; };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (y >= short && y < height - short && x === short) x = width - short;
    const at = y * width + x, inner = mark[Math.min(height - 1 - short, Math.max(short, y)) * width + Math.min(width - 1 - short, Math.max(short, x))]!;
    if (inner > mark[at]!) mark[at] = inner;
  }
  // Row by row, each run of marked pixels joins those of the row above that it meets.
  for (let y = 0, above = 0; y < height; y += 1) {
    const start = from.length;
    for (let x = 0; x < width; x += 1) if (mark[y * width + x]! >= 0.5) {
      const left = x, me = from.length;
      while (x < width && mark[y * width + x]! >= 0.5) x += 1;
      from.push(left); to.push(x); row.push(y); part.push(me);
      while (above < start && to[above]! < left) above += 1;
      for (let k = above; k < start && from[k]! <= x; k += 1) part[first(k)] = first(me);
    }
    above = start;
  }
  let near = -1, least = Infinity;
  for (let i = 0; i < from.length; i += 1) {
    const d = Math.hypot(Math.max(0, from[i]! - touch.x, touch.x - to[i]!), Math.max(0, row[i]! - touch.y, touch.y - row[i]! - 1));
    if (d < least) { least = d; near = i; }
  }
  if (near < 0) return null;
  const mine = from.map((_, i) => i).filter((i) => first(i) === first(near)), rect = rectAround(mine.flatMap((i) => [{ x: from[i]!, y: row[i]! }, { x: to[i]!, y: row[i]! + 1 }]), 0, { width, height })!, data = new Float32Array(rect.w * rect.h);
  for (const i of mine) data.fill(1, (row[i]! - rect.y) * rect.w + from[i]! - rect.x, (row[i]! - rect.y) * rect.w + to[i]! - rect.x);
  return { rect, data };
}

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
  const { width, height } = photo, sampleKey = `${photo.id}:${photo.revision}:${ASK_OBJECT_SELECTOR_EDGE}`, here = await promptSegmentationClient().isCached(), readAt = (edge: number) => renderer.captureCompositeSampleAsync(photo, edge, signal);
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
  let sample: HandPhoto | null | undefined;
  const localThing = async (stroke: HandPlan['strokes'][number]): Promise<HandThing | null> => {
    // On-device pixel segmentation fallback so `thing` and `not` work without downloading any model.
    if (sample === undefined) sample = await readAt(ASK_OBJECT_SELECTOR_EDGE);
    return sample ? findThingInPhoto(sample, stroke, photo) : null;
  };
  for (const stroke of plan.strokes) {
    const { thing, not, path, size } = stroke;
    if (!(thing.length + not.length)) { things.push(null); continue; }
    if (!here) { things.push(await localThing(stroke)); continue; }
    if (!thing.length) { const off = await find(not, 'click'); things.push(off ? { on: [], off } : await localThing(stroke)); continue; }
    const parts = await find(not, 'part');
    // A part that reaches over to the thing itself says nothing about it: then only what lies right at its touches is taken.
    const off = parts?.filter((part) => !thing.some((p) => holds(part, p))) ?? [];
    let on = parts && await find(thing, off.length === parts.length ? 'click' : 'part');
    // Things that touch each other come as one. The one that was meant is about as large as the program says.
    if (on && !path.length && size > 0 && longer(on) > 1.4 * size) { const one = await find(thing, 'part'); if (one && Math.abs(Math.log(longer(one) / size)) < Math.abs(Math.log(longer(on) / size))) on = one; }
    const found = on && !not.some((p) => on.some((one) => holds(one, p)) && !off.some((one) => holds(one, p))) ? { on, off } : null;
    things.push(found ?? await localThing(stroke));
  }
  return things;
}
