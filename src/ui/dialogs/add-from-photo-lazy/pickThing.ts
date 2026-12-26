import { thingInPicture, type FinderDownload, type FinderUse, type PressPoint } from '@/ui/canvas/put-behind-lazy/thingInPicture';

import type { OtherPhoto } from './otherPhoto';
import { OPEN_GROUND } from './settleMark';

/** A click on the photo and what it marked, as large as the photo's small copy. */
export interface Click {
  readonly point: PressPoint;
  /** With Option: what is marked goes. */
  readonly away: boolean;
  readonly mark: Float32Array;
}

/** What is chosen after one more click, 0 to 1. Ground stays out once it is known for ground, unless the click was made on it. */
export function chosenAfter(chosen: Float32Array | null, { away, mark, point }: Click, width: number): Float32Array | null {
  if (!chosen) return away ? null : mark;
  const meant = chosen[Math.floor(point.y) * width + Math.floor(point.x)] === OPEN_GROUND;
  const next = chosen.map((share, at) => {
    const more = mark[at]!;
    if (away) return more >= 0.5 ? OPEN_GROUND : Math.min(share, 1 - Math.max(0, more));
    return !(meant && more > 0) && (share < 0 || more < 0) ? OPEN_GROUND : Math.max(share, more);
  });
  return next.some((share) => share >= 0.5) ? next : null;
}

interface ClickOptions {
  /** Without the object finder: take what the photo's colors suggest. */
  readonly guess: boolean;
  readonly onDownload: (progress: FinderDownload) => void;
}

export interface ThingPick {
  /** Looks for what was clicked; its rough outline is shown at once and a better one a moment later. Null when it was stopped, as by the next click. */
  readonly click: (point: PressPoint, away: boolean, options: ClickOptions) => Promise<{ readonly found: boolean; readonly finder: FinderUse } | null>;
  /** What is chosen, once every click has been answered and looked at up close. */
  readonly chosen: () => Promise<Float32Array | null>;
}

/** Collects the clicks on a photo. `show` gets what is chosen so far, null when nothing is. `closed` ends with the photo. */
export function createThingPick(photo: OtherPhoto, show: (chosen: Float32Array | null) => void, closed: AbortSignal): ThingPick {
  const { height, sampleKey, width } = photo;
  /** What the clicks chose whose outline is final, and those that came after. */
  let settled: Float32Array | null = null, open: { click: Click; final: boolean }[] = [];
  let looking = new AbortController();
  const running = new Set<Promise<unknown>>();
  const run = <T>(work: Promise<T>): Promise<T> => {
    running.add(work);
    void work.catch(() => undefined).finally(() => { running.delete(work); });
    return work;
  };
  const sofar = () => open.reduce((chosen, { click }) => chosenAfter(chosen, click, width), settled);
  const publish = () => {
    while (open[0]?.final) { settled = chosenAfter(settled, open[0].click, width); open = open.slice(1); }
    const chosen = sofar();
    if (!chosen) { settled = null; open = []; }
    if (!closed.aborted) show(chosen);
  };

  const lookCloser = async (entry: (typeof open)[number], byFinder: boolean) => {
    const { mark, point } = entry.click;
    try {
      const finer = byFinder && await (await import('@/ui/canvas/segmentation-lazy/askObjectSelector')).refineAskObject({
        sampleKey, mask: mark, points: [point], readAt: photo.read, docWidth: width, docHeight: height, signal: closed,
      });
      entry.click = { ...entry.click, mark: await photo.settle((finer || mark).slice()) };
    } catch { /* The first outline stays. */ }
    entry.final = true;
    publish();
  };

  const click = async (point: PressPoint, away: boolean, { guess, onDownload }: ClickOptions) => {
    looking.abort();
    looking = new AbortController();
    const signal = AbortSignal.any([looking.signal, closed]);
    const answer = await thingInPicture(photo, point, signal, { guess, onDownload: (progress) => { if (!signal.aborted) onDownload(progress); } })
      .catch((error: unknown) => { if (signal.aborted) return null; throw error; });
    if (!answer || signal.aborted) return null;
    const { byFinder, finder, thing } = answer;
    if (!thing) return { finder, found: false };
    const entry = { click: { away, mark: thing, point }, final: false };
    open = [...open, entry];
    publish();
    void run(lookCloser(entry, byFinder));
    return { finder, found: true };
  };

  return {
    click: (...given) => run(click(...given)),
    async chosen() {
      while (running.size > 0) await Promise.allSettled(running);
      return sofar();
    },
  };
}
