import type { HandPlan, HandStroke, HandTool } from './contract';
import { playFocus } from './playFocus';
import { playHeal } from './playHeal';
import { playLight } from './playLight';
import { playPen } from './playPen';
import { layPatch, type HandPatch } from './patch';
import { outsideStroke, rectsOverlap, strokeReadRect } from './readPlaces';
import type { HandPhoto, HandPoint } from './snapPath';
import { OUTSIDE } from './strokeCover';

/**
 * Plays a plan on a photo, stroke after stroke: each one sees what the strokes before it left. Nothing here touches the
 * document. What comes back are patches of pixels to lay over the photo, one per stroke, so that each can be shown,
 * weakened, left out or kept on its own, and a few measured words about each for whoever planned it.
 */
export interface HandReport {
  readonly tool: HandTool;
  readonly done: boolean;
  /** What happened, for the program that planned the stroke. */
  readonly say: string;
  /** Where the stroke really ran, after feeling for the edge or line. */
  readonly path: readonly HandPoint[];
  /** Lengths are in pixels of the picture the program saw, light in stops. */
  readonly numbers: Readonly<Record<string, number>>;
}

export interface HandWork { readonly patch: HandPatch | null; readonly report: HandReport }

/** What the hand borrows from the healing brush and the fill; both may work elsewhere, in a worker. */
export interface HandPorts {
  /** Fills the pixels marked 1 in `state` from the others; those marked 2 are neither filled nor copied from. */
  readonly fill: (pixels: Uint8ClampedArray, state: Uint8Array, width: number, height: number, signal: AbortSignal) => Promise<Uint8ClampedArray | null>;
}

export interface HandTask { readonly photo: HandPhoto; readonly stroke: HandStroke; readonly scale: number; readonly ports: HandPorts; readonly signal: AbortSignal }
/** What each family of tools hands back; `playHand` makes the report out of it. */
export interface HandAnswer { readonly say: string; readonly patch: HandPatch | null; readonly path: readonly HandPoint[]; readonly numbers?: Readonly<Record<string, number>> }

export const rounded = (value: number, digits = 2): number => Number(value.toFixed(digits));

const FAMILIES: Readonly<Record<HandTool, (task: HandTask) => HandAnswer | Promise<HandAnswer>>> = {
  heal: playHeal, lighten: playLight, darken: playLight, blur: playFocus, sharpen: playFocus, smudge: playFocus, paint: playPen, tint: playPen, clone: playPen,
};

/** Plays every stroke of `plan`. `photo` stays as it is; `onStroke` hears of each stroke as it is done. */
export async function playHand(photo: HandPhoto, plan: HandPlan, ports: HandPorts, { signal = new AbortController().signal, onStroke }: {
  readonly signal?: AbortSignal;
  readonly onStroke?: (work: HandWork, index: number) => void;
} = {}): Promise<{ readonly works: readonly HandWork[]; readonly photo: HandPhoto }> {
  let now: HandPhoto = photo, copied = false;
  const pending: HandPatch[] = [], works: HandWork[] = [];
  const flush = (): HandPhoto => {
    if (pending.length) {
      if (!copied) { now = { width: photo.width, height: photo.height, data: photo.data.slice() }; copied = true; }
      for (const patch of pending) layPatch(now, patch);
      pending.length = 0;
    }
    return now;
  };
  for (const [index, stroke] of plan.strokes.entries()) {
    signal.throwIfAborted();
    const readRect = strokeReadRect(stroke, now);
    if (!readRect) {
      const work: HandWork = { patch: null, report: { tool: stroke.tool, done: false, say: outsideStroke(index), path: stroke.path, numbers: {} } };
      works.push(work);
      onStroke?.(work, index);
      continue;
    }
    if (pending.some((patch) => rectsOverlap(patch.rect, readRect))) flush();
    const { say, patch, path, numbers = {} } = await FAMILIES[stroke.tool]({ photo: now, stroke, scale: stroke.scale, ports, signal });
    const work = { patch, report: { tool: stroke.tool, done: patch !== null, say: say === OUTSIDE ? outsideStroke(index) : say, path, numbers } };
    if (patch) pending.push(patch);
    works.push(work);
    onStroke?.(work, index);
  }
  return { works, get photo() { return flush(); } };
}
