import type { HairStroke } from '@/lib/selection/hairBand';
import type { FoundFold } from '@/tools/paint/healAlong';
import type { HandPlan, HandStroke, HandTool } from './contract';
import { formatIgnoredFieldsNote, ignoredStrokeFields } from './ignoredFields';
import type { ExactAsk } from './exactRun';
import { withoutBurning } from './burnt';
import { playColorBack } from './colorBack';
import { sayTakenBack, spoiledBy } from './neverWorse';
import { playFocus } from './playFocus';
import { playHeal } from './playHeal';
import { playLevel } from './level';
import { playLight } from './playLight';
import { playPen } from './playPen';
import { playSelect } from './playSelect';
import type { MatchedLight, MatchLightOptions, RoughStroke } from './matchLight';
import type { NaturalTintOptions } from './naturalTint';
import { layPatch, OUTSIDE, rounded, type HandPatch } from './patch';
import { outsideStroke, rectsOverlap, strokeReadRect } from './readPlaces';
import type { HandCover } from './shape';
import type { HandPhoto, HandPoint } from './snapPath';
import { confined, type HandThing } from './thing';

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
  /** What still stands out where it worked, measured in the photo before and after (`lookAgain.ts`). */
  readonly check?: readonly string[];
  /** Fields supplied on this stroke that did nothing for this tool or shape. */
  readonly ignored?: readonly string[];
}

export interface HandWork { readonly patch: HandPatch | null; readonly report: HandReport }

/** What the hand borrows from the healing brush, the fill, the hair refiner and Color an Old Photo; all may work elsewhere, in a worker. */
export interface HandPorts {
  /** Fills the pixels marked 1 in `state` from the others; those marked 2 are neither filled nor copied from. `isThing` says that a whole thing stood there: a model may help with what lay behind it. */
  readonly fill: (pixels: Uint8ClampedArray, state: Uint8Array, width: number, height: number, signal: AbortSignal, isThing?: boolean) => Promise<Uint8ClampedArray | null>;
  /** The large model (`largeFill`) helps with whole things: it looks at a wider surround. */
  readonly isLarge?: boolean;
  /** Refines hair strands along a cover mask; optional for headless callers without hair strokes. */
  readonly hair?: (mask: Float32Array, width: number, height: number, photo: HandPhoto, strokes: readonly HairStroke[], signal: AbortSignal) => Promise<Float32Array | null>;
  /** How much a healed place shows of its repair (`findTraces`); optional, without it no line is healed twice. */
  readonly traces?: (photo: HandPhoto, patch: HandPatch, signal: AbortSignal) => Promise<number | null>;
  /** Detects a paper fold or scratch along `way`; optional so `hand.worker` delegates to `restoreOldPhoto.worker`. */
  readonly fold?: (photo: { readonly width: number; readonly height: number; readonly data: Uint8Array }, way: readonly HandPoint[], radius: number, signal: AbortSignal) => Promise<FoundFold | null>;
  /** Moves an edge to where it belongs (`playPush`); optional so `hand.worker` delegates to `handPush.worker`. */
  readonly push?: (photo: HandPhoto, stroke: HandStroke, scale: number, signal: AbortSignal) => Promise<HandAnswer | null>;
  /** Finds the shape of a shadow, a stain or a glare under rough strokes and what light it takes (`matchLight`). Null where there is none. */
  readonly match: (photo: HandPhoto, strokes: readonly RoughStroke[], options: MatchLightOptions, signal: AbortSignal) => Promise<MatchedLight | null>;
  /** Colors what lies under `cover` as its material would be (`renderNaturalTintPatch`). Null where nothing opaque lies there. */
  readonly natural: (photo: HandPhoto, cover: HandCover, options: NaturalTintOptions, signal: AbortSignal) => Promise<HandPatch | null>;
  /** Runs one of the app's own tools where it lives, in a worker of its own, and says what came of it. */
  readonly exact?: (ask: ExactAsk, signal: AbortSignal) => Promise<HandAnswer | null>;
}

/** `thing`: what a stroke without a path works on. */
export interface HandTask { readonly photo: HandPhoto; readonly stroke: HandStroke; readonly scale: number; readonly ports: HandPorts; readonly signal: AbortSignal; readonly thing?: HandThing | null }
/** What each family of tools hands back; `playHand` makes the report out of it. */
export interface HandAnswer { readonly say: string; readonly patch: HandPatch | null; readonly path: readonly HandPoint[]; readonly numbers?: Readonly<Record<string, number>>; readonly spotFound?: boolean; readonly lineFound?: boolean }

export { rounded };

const playExact = async ({ photo, stroke: { exact, amount, path }, ports, signal }: HandTask): Promise<HandAnswer> =>
  await ports.exact?.({ ...exact!, photo, amount }, signal) ?? { say: 'This tool did not run: use strokes.', patch: null, path };
const playPush = async ({ photo, stroke, scale, ports, signal }: HandTask): Promise<HandAnswer> =>
  await ports.push?.(photo, stroke, scale, signal) ?? { say: 'Moving an edge did not run.', patch: null, path: stroke.path };

/** The numbers that are lengths. */
const LENGTHS: ReadonlySet<string> = new Set(['moved', 'width', 'thingWide', 'thingHigh']);

const FAMILIES: Readonly<Record<HandTool, (task: HandTask) => HandAnswer | Promise<HandAnswer>>> = {
  heal: playHeal, lighten: (task) => withoutBurning(task, playLight), darken: playLight, level: playLevel, blur: playFocus, sharpen: playFocus, smudge: playFocus, paint: playPen, tint: (task) => (task.stroke.even ? playColorBack(task) : playPen(task)), clone: playPen, push: playPush, select: playSelect, exact: playExact,
};

const NO_PART = 'This number is not on the photo\'s map, or the photo has no map yet: editor.select.photo-map makes it.';
const NO_THING = 'The app could not find what "thing" or "not" touches. Leave them out and draw the outline of the place instead: "path" around it with "area": true and "hold": "edge".';

/** Plays every stroke of `plan`. `photo` stays as it is; `things` are what its strokes touch, by their numbers; `onStroke` hears of each stroke as it is done. */
export async function playHand(photo: HandPhoto, plan: HandPlan, ports: HandPorts, { signal = new AbortController().signal, things = [], strengths, onStroke }: {
  readonly signal?: AbortSignal;
  readonly things?: readonly (HandThing | null)[];
  readonly strengths?: readonly number[];
  readonly onStroke?: (work: HandWork, index: number) => void;
} = {}): Promise<{ readonly works: readonly HandWork[]; readonly photo: HandPhoto }> {
  let now: HandPhoto = photo, copied = false;
  const pending: { readonly patch: HandPatch; readonly share: number; readonly tint: string | null }[] = [], works: HandWork[] = [];
  const flush = (): HandPhoto => {
    if (pending.length) {
      if (!copied) { now = { width: photo.width, height: photo.height, data: photo.data.slice() }; copied = true; }
      for (const { patch, share } of pending) layPatch(now, patch, share);
      pending.length = 0;
    }
    return now;
  };
  for (const [index, stroke] of plan.strokes.entries()) {
    signal.throwIfAborted();
    const share = Math.min(1, Math.max(0, strengths?.[index] ?? 1));
    if (!(share > 0)) {
      const work: HandWork = { patch: null, report: { tool: stroke.tool, done: false, say: 'Turned off.', path: stroke.path, numbers: {} } };
      works.push(work);
      onStroke?.(work, index);
      continue;
    }
    const found = things[index] ?? null, whole = !stroke.path.length, place = strokeReadRect(stroke, now, found);
    const tint = stroke.tool === 'tint' ? `${stroke.color.join()} ${stroke.natural ?? ''}` : null;
    // Overlapping strokes of one tint read the photo from before them, or the overlap would be dyed twice.
    if (place && pending.some((one) => rectsOverlap(one.patch.rect, place) && (!tint || one.tint !== tint))) flush();
    const { say: did, patch: all, path, numbers = {}, spotFound, lineFound } = !found && stroke.part ? { say: NO_PART, patch: null, path: [] } : !found && stroke.thing.length + stroke.not.length ? { say: NO_THING, patch: null, path: whole ? stroke.thing : stroke.path }
      : !place ? { say: OUTSIDE, patch: null, path: stroke.path }
      : await FAMILIES[stroke.tool]({ photo: now, stroke, scale: stroke.scale, ports, signal, thing: whole || stroke.tool === 'level' ? found : null });
    const laid = all && found && !whole ? await confined(now, all, found, stroke, ports, signal) : all;
    const spoiled = laid && spoiledBy(now, laid, stroke), patch = spoiled ? null : laid;
    const ignored = ignoredStrokeFields(stroke, { spotFound, lineFound });
    const baseSay = spoiled ? sayTakenBack(spoiled, stroke) : all && !patch ? 'None of it lies where the stroke may work: look at "thing" and "not" again.' : did === OUTSIDE ? outsideStroke(index) : did;
    const report: HandReport = {
      tool: stroke.tool, done: patch !== null, say: baseSay + formatIgnoredFieldsNote(ignored), path,
      // Lengths come back in the pixels the program counts in.
      numbers: stroke.unit < stroke.scale ? Object.fromEntries(Object.entries(numbers).map(([name, v]) => [name, LENGTHS.has(name) ? rounded(v * stroke.scale / stroke.unit, 1) : v])) : numbers,
      ...(ignored.length ? { ignored: ignored.map((item) => item.field) } : {}),
    };
    const work = { patch, report };
    if (patch && stroke.tool !== 'select') pending.push({ patch, share, tint });
    works.push(work);
    onStroke?.(work, index);
  }
  return { works, get photo() { return flush(); } };
}
