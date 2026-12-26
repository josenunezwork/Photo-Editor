import { dilate, erode } from '@/lib/marketplace/morphology';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { shareInside, thingInPicture, type FinderDownload, type FinderUse, type PressPoint } from '@/ui/canvas/put-behind-lazy/thingInPicture';

import type { OtherPhoto } from './otherPhoto';
import { OPEN_GROUND } from './settleMark';

/** A click on the photo and what it marked, as large as the photo's small copy. */
export interface Click {
  readonly point: PressPoint;
  /** With Option: what is marked goes. */
  readonly away: boolean;
  readonly mark: Float32Array;
}

/** Of what is left along the outline of something taken away: how wide a strip is no part of it, as a share of the photo's longer side, and how small a piece, as a share of the largest one. */
const STRIP = 0.004, CRUMB = 0.02;

/** What is left of `chosen` without `mark`. No two outlines agree to the pixel, so the strips and crumbs along this one go with it. */
function without(chosen: Float32Array, mark: Float32Array, width: number): Float32Array {
  const height = chosen.length / width, half = Math.max(1, Math.round((Math.max(width, height) * STRIP) / 2)), rim = 2;
  const gone = Uint8Array.from(mark, (share) => Number(share >= 0.5)), along = dilate(gone, width, height, half * 2 + rim);
  const stays = erode(Uint8Array.from(chosen, (share, at) => Number(share >= 0.5 && !gone[at])), width, height, half);
  const { components, labels } = labelComponents(stays, width, height), largest = Math.max(0, ...components.map(({ pixels }) => pixels));
  const crumbs = new Uint8Array(stays.length);
  for (const { box, id, pixels } of components) {
    if (pixels >= largest * CRUMB) continue;
    const cells: number[] = [];
    for (let y = box.y; y < box.y + box.height; y += 1) for (let at = y * width + box.x; at < y * width + box.x + box.width; at += 1) if (labels[at] === id) cells.push(at);
    if (cells.some((at) => along[at])) for (const at of cells) { stays[at] = 0; crumbs[at] = 1; }
  }
  const kept = dilate(stays, width, height, half + rim), crumbled = dilate(crumbs, width, height, half + rim);
  return chosen.map((share, at) => (gone[at] || (!kept[at] && (along[at] || crumbled[at])) ? OPEN_GROUND : Math.min(share, 1 - Math.max(0, mark[at]!))));
}

/** What is chosen after one more click, 0 to 1. Ground stays out once it is known for ground, unless the click was made on it. */
export function chosenAfter(chosen: Float32Array | null, { away, mark, point }: Click, width: number): Float32Array | null {
  if (!chosen) return away ? null : mark;
  const meant = chosen[Math.floor(point.y) * width + Math.floor(point.x)] === OPEN_GROUND;
  const next = away ? without(chosen, mark, width) : chosen.map((share, at) => {
    const more = mark[at]!;
    return !(meant && more > 0) && (share < 0 || more < 0) ? OPEN_GROUND : Math.max(share, more);
  });
  return next.some((share) => share >= 0.5) ? next : null;
}

/** The finder is surer of a single thing than of a group: the candle alone has its wick, on its plate it lacks it. This much of the part must lie in the whole for the two to belong together. */
const OF_THE_WHOLE = 0.9;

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
    const { away, point } = entry.click;
    let { mark: first } = entry.click, closer: Float32Array | null = null;
    try {
      if (byFinder) {
        const { thing: part } = away ? { thing: null } : await thingInPicture(photo, point, closed, { part: true });
        if (part && shareInside(part, first) >= OF_THE_WHOLE) first = first.map((share, at) => Math.max(share, part[at]!));
        closer = await (await import('@/ui/canvas/segmentation-lazy/askObjectSelector')).refineAskObject({
          sampleKey, mask: first, points: [point], readAt: photo.read, docWidth: width, docHeight: height, signal: closed,
        });
      }
      // Ground in what is taken away goes with it.
      entry.click = { ...entry.click, mark: away ? closer ?? first : await photo.settle((closer ?? first).slice(), first) };
    } catch { /* The first outline stays. */ }
    entry.final = true;
    publish();
  };

  const click = async (point: PressPoint, away: boolean, { guess, onDownload }: ClickOptions) => {
    looking.abort();
    looking = new AbortController();
    const signal = AbortSignal.any([looking.signal, closed]);
    // A click takes the whole thing, Option takes away only what lies right there.
    const answer = await thingInPicture(photo, point, signal, { guess, part: away, onDownload: (progress) => { if (!signal.aborted) onDownload(progress); } })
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
