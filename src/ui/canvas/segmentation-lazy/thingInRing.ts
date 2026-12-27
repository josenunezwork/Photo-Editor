/**
 * The thing a ring was drawn round. The people model behind the other candidates knows a person from what is not one, so a
 * lamp or a backpack is "background" to it, and the ring came back as it was drawn. Here the photo round the ring is looked
 * at by the finders behind Select Subject, and what lies whole inside the ring is the thing. All of it on this device.
 */
import type { SubjectFinishPorts } from '@/lib/selection/subjectFinish';

import { finishSubject, runSubjectCutoutWorker, runThingUnderClickWorker } from './subjectCutoutWorkerClient';

/** Longest side of what is looked at. */
const LOOK_EDGE = 1500;
/** Room round the ring in the wide look, as a share of its size: a shadow that ends in there is not taken for the thing. */
const ROOM = 0.5;
/** Smallest and largest share of the ring that can be the thing: less is a speck, more is the ring itself. */
const LEAST = 0.02, MOST = 0.97;
/** Least of a found thing that lies in the ring: otherwise it is another one, or the ring marks a part of it. */
const INSIDE = 0.95;

export interface PhotoInRing { readonly rgba: Uint8Array; readonly width: number; readonly height: number; readonly documentId: string }
interface Part { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

/** A part of the photo, made smaller where it is longer than `LOOK_EDGE`: each pixel the mean of those it stands for. */
function readPart({ rgba, width }: PhotoInRing, { height, left, top, width: across }: Part) {
  const scale = Math.min(1, LOOK_EDGE / Math.max(across, height)), w = Math.max(1, Math.round(across * scale)), h = Math.max(1, Math.round(height * scale)), data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const x0 = left + Math.floor(x * across / w), x1 = Math.max(x0 + 1, left + Math.floor((x + 1) * across / w));
    const y0 = top + Math.floor(y * height / h), y1 = Math.max(y0 + 1, top + Math.floor((y + 1) * height / h)), many = (x1 - x0) * (y1 - y0);
    for (let c = 0; c < 4; c += 1) {
      let sum = 0;
      for (let v = y0; v < y1; v += 1) for (let u = x0; u < x1; u += 1) sum += rgba[(v * width + u) * 4 + c]!;
      data[(y * w + x) * 4 + c] = Math.round(sum / many);
    }
  }
  return { width: w, height: h, data };
}

/** 255 where the thing in the ring is, 0 elsewhere, at the photo's size; null where none was told from its ground. */
export async function thingInRing(photo: PhotoInRing, ring: Uint8Array, signal: AbortSignal): Promise<Uint8Array | null> {
  if (typeof Worker === 'undefined') return null;
  const { documentId, height, width } = photo;
  let left = width, top = height, right = -1, bottom = -1, inRing = 0;
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) if (ring[i] === 255) {
    inRing += 1; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = y;
  }
  const tight: Part = { left, top, width: right - left + 1, height: bottom - top + 1 };
  if (tight.width < 16 || tight.height < 16) return null;
  const roomX = Math.round(tight.width * ROOM), roomY = Math.round(tight.height * ROOM), wideLeft = Math.max(0, left - roomX), wideTop = Math.max(0, top - roomY);
  const wide: Part = { left: wideLeft, top: wideTop, width: Math.min(width, right + 1 + roomX) - wideLeft, height: Math.min(height, bottom + 1 + roomY) - wideTop };

  /** What was found in a part, at its place in the photo, where nearly all of it lies in the ring. */
  const inTheRing = (alpha: Uint8Array | null | undefined, w: number, h: number, part: Part): Uint8Array | null => {
    if (alpha?.length !== w * h) return null;
    const out = new Uint8Array(width * height), at = (x: number, y: number) => alpha[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]!;
    let inside = 0, all = 0;
    for (let y = 0; y < part.height; y += 1) for (let x = 0; x < part.width; x += 1) {
      const u = (x + 0.5) * w / part.width - 0.5, v = (y + 0.5) * h / part.height - 0.5, u0 = Math.floor(u), v0 = Math.floor(v), a = u - u0, b = v - v0;
      if ((at(u0, v0) * (1 - a) + at(u0 + 1, v0) * a) * (1 - b) + (at(u0, v0 + 1) * (1 - a) + at(u0 + 1, v0 + 1) * a) * b < 127.5) continue;
      const i = (y + part.top) * width + x + part.left;
      all += 1;
      if (ring[i] === 255) { out[i] = 255; inside += 1; }
    }
    return inside >= inRing * LEAST && inside <= inRing * MOST && (part === tight || inside >= all * INSIDE) ? out : null;
  };
  const portsOf = (part: ReturnType<typeof readPart>): SubjectFinishPorts => {
    const look = () => Promise.resolve({ ...part, data: part.data.slice() });
    return { preview: look, full: look, refine: () => Promise.resolve(null) };
  };
  const subjectOf = async (part: Part): Promise<Uint8Array | null> => {
    const look = readPart(photo, part), { height: h, width: w } = look;
    const found = await runSubjectCutoutWorker({ width: w, height: h, rgba: look.data.slice(), documentId }, signal).catch(() => null);
    signal.throwIfAborted();
    const thing = await finishSubject(found && { alpha: found.alpha, unsure: false, person: Boolean(found.faceGrid), byContrast: found.method === 'contrast' }, w, h, portsOf(look), signal);
    signal.throwIfAborted();
    return inTheRing(thing?.alpha, w, h, part);
  };
  const subject = await subjectOf(wide) ?? await subjectOf(tight);
  if (subject) return subject;
  // One thing among others: the one that stands in the middle of the ring.
  const look = readPart(photo, wide), x = (left + tight.width / 2 - wide.left) / wide.width, y = (top + tight.height / 2 - wide.top) / wide.height;
  const middle = await runThingUnderClickWorker(x, y, false, look.width, look.height, portsOf(look), signal).catch(() => null);
  signal.throwIfAborted();
  return inTheRing(middle?.thing, look.width, look.height, wide);
}
