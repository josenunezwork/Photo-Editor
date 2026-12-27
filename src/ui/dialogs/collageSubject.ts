import { detectMainSubjectFocus } from '@/lib/movingPicture/mainSubjectFocus';
import type { Point, Size } from '@/model/types';

const MAX_EDGE = 120;
const MIDDLE: Point = { x: 0.5, y: 0.5 };

/** Loads a small picture URL and returns the main subject's horizontal position (0 to 1), or null on failure. */
export async function subjectOf(url: string): Promise<number | null> {
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    if (natW <= 0 || natH <= 0) return null;
    const scale = Math.min(1, MAX_EDGE / Math.max(natW, natH));
    const width = Math.max(1, Math.round(natW * scale));
    const height = Math.max(1, Math.round(natH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);
    canvas.width = 0;
    canvas.height = 0;
    return detectMainSubjectFocus({ width, height, data }).x;
  } catch {
    return null;
  }
}

export interface SubjectQueue {
  readonly peek: (key: string) => number | null | undefined;
  readonly enqueue: (key: string, url: string, onFound: (x: number) => void) => void;
  readonly resolve: (key: string, url: string | null) => Promise<number | null>;
  readonly dispose: () => void;
}

/** Runs `subjectOf` sequentially with a task yield between items so many open tabs never stall the UI, while letting submit await any photo immediately. */
export function createSubjectQueue(detect: (url: string) => Promise<number | null> = subjectOf): SubjectQueue {
  const cache = new Map<string, number | null>();
  const pending = new Map<string, Promise<number | null>>();
  const queued = new Map<string, { url: string; onFound: (x: number) => void }>();
  let pumping = false;
  let disposed = false;

  const start = (key: string, url: string, onFound?: (x: number) => void): Promise<number | null> => {
    const active = pending.get(key);
    if (active) return active;
    const task = detect(url).then((x) => {
      pending.delete(key);
      cache.set(key, x);
      if (!disposed && x !== null) onFound?.(x);
      return x;
    });
    pending.set(key, task);
    return task;
  };

  const pump = async () => {
    if (pumping) return;
    pumping = true;
    try {
      while (!disposed && queued.size > 0) {
        const next = queued.entries().next().value;
        if (!next) break;
        const [key, { url, onFound }] = next;
        queued.delete(key);
        if (cache.has(key) || pending.has(key)) continue;
        await start(key, url, onFound);
        if (!disposed && queued.size > 0) await new Promise((resolve) => { setTimeout(resolve, 0); });
      }
    } finally {
      pumping = false;
    }
  };

  return {
    peek: (key) => cache.get(key),
    enqueue: (key, url, onFound) => {
      if (disposed || cache.has(key) || pending.has(key) || queued.has(key)) return;
      queued.set(key, { url, onFound });
      void pump();
    },
    resolve: async (key, url) => {
      if (cache.has(key)) return cache.get(key) ?? null;
      const active = pending.get(key);
      if (active) return active;
      const waiting = queued.get(key);
      if (waiting) queued.delete(key);
      if (!url) return null;
      return start(key, url, waiting?.onFound);
    },
    dispose: () => {
      disposed = true;
      queued.clear();
    },
  };
}

/** Converts a subject's horizontal position `x` (0 to 1) in `photo` to the covering-placement share for `frame`. */
export function shareFor(x: number, photo: Size, frame: Size): Point {
  if (photo.w <= 0 || photo.h <= 0 || frame.w <= 0 || frame.h <= 0 || !Number.isFinite(x)) return MIDDLE;
  const scale = Math.max(frame.w / photo.w, frame.h / photo.h);
  const long = photo.w * scale;
  const spare = long - frame.w;
  if (spare <= 0.5) return MIDDLE;
  return { x: Math.min(1, Math.max(0, (x * long - frame.w / 2) / spare)), y: 0.5 };
}
