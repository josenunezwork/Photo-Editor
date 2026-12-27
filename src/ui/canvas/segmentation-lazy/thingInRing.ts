/**
 * The thing a ring was drawn round. The people model behind the other candidates knows a person from what is not one, so a
 * lamp or a backpack is "background" to it, and the ring came back as it was drawn. Here the part of the photo round the ring
 * is looked at as a photo of its own, by the finder behind Select Subject: what the ring runs over is the ground, and what
 * stands on it is the thing. All of it on this device.
 */
import type { SubjectFinishPorts } from '@/lib/selection/subjectFinish';

import { finishSubject, runSubjectCutoutWorker } from './subjectCutoutWorkerClient';

/** Longest side of the part that is looked at. */
const LOOK_EDGE = 1500;
/** Smallest and largest share of the ring that can be the thing: less is a speck, more is the ring itself. */
const LEAST = 0.02, MOST = 0.97;

export interface PhotoInRing { readonly rgba: Uint8Array; readonly width: number; readonly height: number; readonly documentId: string }

/** 255 where the thing in the ring is, 0 elsewhere, at the photo's size; null where none was told from its ground. */
export async function thingInRing({ documentId, height, rgba, width }: PhotoInRing, ring: Uint8Array, signal: AbortSignal): Promise<Uint8Array | null> {
  if (typeof Worker === 'undefined') return null;
  let left = width, top = height, right = -1, bottom = -1, inRing = 0;
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) if (ring[i] === 255) {
    inRing += 1; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = y;
  }
  const partWidth = right - left + 1, partHeight = bottom - top + 1;
  if (partWidth < 16 || partHeight < 16) return null;
  const scale = Math.min(1, LOOK_EDGE / Math.max(partWidth, partHeight)), w = Math.max(1, Math.round(partWidth * scale)), h = Math.max(1, Math.round(partHeight * scale));
  const part = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const x0 = left + Math.floor(x * partWidth / w), x1 = Math.max(x0 + 1, left + Math.floor((x + 1) * partWidth / w));
    const y0 = top + Math.floor(y * partHeight / h), y1 = Math.max(y0 + 1, top + Math.floor((y + 1) * partHeight / h)), many = (x1 - x0) * (y1 - y0);
    for (let c = 0; c < 4; c += 1) {
      let sum = 0;
      for (let v = y0; v < y1; v += 1) for (let u = x0; u < x1; u += 1) sum += rgba[(v * width + u) * 4 + c]!;
      part[(y * w + x) * 4 + c] = Math.round(sum / many);
    }
  }
  const look = () => Promise.resolve({ width: w, height: h, data: part.slice() });
  const ports: SubjectFinishPorts = { preview: look, full: look, refine: () => Promise.resolve(null) };
  const found = await runSubjectCutoutWorker({ width: w, height: h, rgba: part.slice(), documentId }, signal).catch(() => null);
  signal.throwIfAborted();
  const thing = await finishSubject(found && { alpha: found.alpha, unsure: false, person: Boolean(found.faceGrid), byContrast: found.method === 'contrast' }, w, h, ports, signal);
  signal.throwIfAborted();
  if (thing?.alpha.length !== w * h) return null;
  const out = new Uint8Array(width * height), at = (x: number, y: number) => thing.alpha[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]!;
  let area = 0;
  for (let y = top; y <= bottom; y += 1) for (let x = left; x <= right; x += 1) {
    const i = y * width + x;
    if (ring[i] !== 255) continue;
    const u = (x - left + 0.5) * w / partWidth - 0.5, v = (y - top + 0.5) * h / partHeight - 0.5, u0 = Math.floor(u), v0 = Math.floor(v), a = u - u0, b = v - v0;
    if ((at(u0, v0) * (1 - a) + at(u0 + 1, v0) * a) * (1 - b) + (at(u0, v0 + 1) * (1 - a) + at(u0 + 1, v0 + 1) * a) * b >= 127.5) { out[i] = 255; area += 1; }
  }
  return area >= inRing * LEAST && area <= inRing * MOST ? out : null;
}
