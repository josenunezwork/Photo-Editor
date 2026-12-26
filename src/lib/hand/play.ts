import type { HandPlan, HandStroke, HandTool } from './contract';
import { layPatch, type HandPatch } from './patch';
import type { HandPhoto, HandPoint } from './snapPath';
import type { HandThing } from './thing';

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

/** `thing`: what a stroke without a path works on. */
export interface HandTask { readonly photo: HandPhoto; readonly stroke: HandStroke; readonly scale: number; readonly ports: HandPorts; readonly signal: AbortSignal; readonly thing?: HandThing | null }
/** What each family of tools hands back; `playHand` makes the report out of it. */
export interface HandAnswer { readonly say: string; readonly patch: HandPatch | null; readonly path: readonly HandPoint[]; readonly numbers?: Readonly<Record<string, number>> }

export const rounded = (value: number, digits = 2): number => Number(value.toFixed(digits));

/** Each family of tools comes with its first stroke: a line drawn with the pen does not wait for the healing brush. */
const light = async (task: HandTask) => (await import('./playLight')).playLight(task), focus = async (task: HandTask) => (await import('./playFocus')).playFocus(task), pen = async (task: HandTask) => (await import('./playPen')).playPen(task);
const FAMILIES: Readonly<Record<HandTool, (task: HandTask) => Promise<HandAnswer>>> = {
  heal: async (task) => (await import('./playHeal')).playHeal(task), lighten: light, darken: light, blur: focus, sharpen: focus, smudge: focus, paint: pen, tint: pen, clone: pen,
  push: async (task) => (await import('./playPush')).playPush(task), select: async (task) => (await import('./playSelect')).playSelect(task),
};

const NO_THING = 'The app could not find what "thing" or "not" touches. Leave them out and draw the outline of the place instead: "path" around it with "area": true and "hold": "edge".';

/** Plays every stroke of `plan`. `photo` stays as it is; `things` are what its strokes touch, by their numbers; `onStroke` hears of each stroke as it is done. */
export async function playHand(photo: HandPhoto, plan: HandPlan, ports: HandPorts, { signal = new AbortController().signal, things = [], onStroke }: {
  readonly signal?: AbortSignal;
  readonly things?: readonly (HandThing | null)[];
  readonly onStroke?: (work: HandWork, index: number) => void;
} = {}): Promise<{ readonly works: readonly HandWork[]; readonly photo: HandPhoto }> {
  const now = { width: photo.width, height: photo.height, data: photo.data.slice() }, works: HandWork[] = [];
  for (const [index, stroke] of plan.strokes.entries()) {
    signal.throwIfAborted();
    const found = things[index] ?? null, whole = !stroke.path.length;
    const { say: did, patch: all, path, numbers = {} } = !found && stroke.thing.length + stroke.not.length ? { say: NO_THING, patch: null, path: whole ? stroke.thing : stroke.path }
      : await FAMILIES[stroke.tool]({ photo: now, stroke, scale: stroke.scale, ports, signal, thing: whole ? found : null });
    const patch = all && found && !whole ? await (await import('./thing')).confined(now, all, found, stroke) : all, say = all && !patch ? 'None of it lies where the stroke may work: look at "thing" and "not" again.' : did;
    const work = { patch, report: { tool: stroke.tool, done: patch !== null, say, path, numbers } };
    if (patch && stroke.tool !== 'select') layPatch(now, patch);
    works.push(work);
    onStroke?.(work, index);
  }
  return { works, photo: now };
}
