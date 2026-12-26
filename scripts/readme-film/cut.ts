// Turns recorded takes into one timeline: which picture shows when, where the camera looks, and which caption lies over it.
// Pure; reel.ts has it drawn.

export interface TakeFrames {
  /** Folder that holds the frame files. */
  readonly dir: string;
  readonly frames: readonly { readonly file: string; readonly t: number }[];
  readonly marks: readonly { readonly label: string; readonly t: number }[];
  /** Its pictures fill the whole frame, as the opening's do; the app's stand in a window. */
  readonly full?: boolean;
}

/** Where the pointer was at a moment, in seconds. */
export interface Step { readonly t: number; readonly x: number; readonly y: number }

/**
 * A busy machine loses pictures. Where the pointer went on meanwhile it jumps on film, and the take is filmed again.
 * A page that was held shows the leap one picture after the wait.
 */
export function pointerJumps({ frames, marks }: TakeFrames, way: readonly Step[]): string[] {
  const times = frames.map(({ t }) => t).sort((a, b) => a - b);
  return times.slice(1).flatMap((t, index) => {
    const before = times[index]!;
    const mark = marks.filter((entry) => entry.t <= before).at(-1);
    const gone = way.filter((step) => step.t > before && step.t <= (times[index + 2] ?? t));
    if (!mark || t - before < 0.09 || gone.length === 0) return [];
    const from = way.filter((step) => step.t <= before).at(-1) ?? gone[0]!;
    const pixels = Math.hypot(gone.at(-1)!.x - from.x, gone.at(-1)!.y - from.y);
    return pixels > 30 ? [`${Math.round(pixels)} px at ${mark.label}+${(before - mark.t).toFixed(1)}`] : [];
  });
}

/** A part of the page in CSS pixels; its height follows from the picture's shape. */
export interface View { readonly x: number; readonly y: number; readonly width: number }

/**
 * How the camera comes to the next take: at once; past the edge of this window to the next one on the desk; or by
 * opening the frame that stands on the opening's last picture until it is the app's window.
 */
export type Enter = 'cut' | 'travel' | 'unfold';

export interface Segment {
  readonly take: string;
  /** Marks in the take; both may add seconds, as in `run+0.5`. After the take's end its last picture stays. */
  readonly from: string;
  readonly to: string;
  /**
   * How long this plays when the work took longer, so that a clip keeps its rhythm on a slow machine too. Twice as fast or
   * more is written on the caption: there the app was waited for.
   */
  readonly seconds?: number;
  readonly caption?: string;
  /** The app's own icon beside the caption: a name in icons.json. */
  readonly icon?: string;
  /** What the camera shows, the whole page when left out. */
  readonly view?: View;
  /** `travel` where the take changes in a clip whose camera travels, else `cut`. */
  readonly enter?: Enter;
}

export interface Scene {
  /** It starts this early over the end of the scene before: while the camera is on its way, both play. */
  readonly from: number;
  readonly to: number;
  readonly enter: Enter;
  readonly full: boolean;
  readonly pictures: readonly { readonly at: number; readonly path: string }[];
  /** Where time is skipped. The picture before melts into the next one when the camera travels. */
  readonly skips: readonly number[];
  readonly shots: readonly { readonly at: number; readonly view: View | null; readonly glide: boolean }[];
}

export interface Caption { readonly text: string; readonly icon: string | null; readonly speed: string; readonly from: number; readonly to: number }

export interface Timeline { readonly scenes: readonly Scene[]; readonly captions: readonly Caption[]; readonly seconds: number }

/** How long the camera takes to come to the next take. */
export const ENTER_SECONDS: Readonly<Record<Enter, number>> = { cut: 0, travel: 0.8, unfold: 0.95 };
/** The camera sets out this early for the next view, so that it is nearly there when the work goes on. */
const LEAD = 0.3;

function markTime(take: TakeFrames, name: string, spec: string): number {
  const [, label, offset] = /^(.*?)([+-]\d+(?:\.\d+)?)?$/.exec(spec)!;
  const mark = take.marks.find((entry) => entry.label === label);
  if (!mark) throw new Error(`Take "${name}" has no mark "${label}".`);
  return mark.t + Number(offset ?? 0);
}

type Writable<T> = { -readonly [K in keyof T]: T[K] };
type Open = Writable<Omit<Scene, 'pictures' | 'skips' | 'shots'>> & { pictures: { at: number; path: string }[]; skips: number[]; shots: { at: number; view: View | null; glide: boolean }[] };

/** `travels`: the camera moves between takes and views; without it every cut is hard, which keeps a .webp small. */
export function planCut(takes: Readonly<Record<string, TakeFrames>>, segments: readonly Segment[], travels: boolean): Timeline {
  const scenes: Open[] = [];
  const captions: Writable<Caption>[] = [];
  let last = null as { take: string; to: number } | null;
  let now = 0;
  for (const segment of segments) {
    const take = takes[segment.take];
    if (!take) throw new Error(`No take "${segment.take}".`);
    const from = markTime(take, segment.take, segment.from);
    const to = markTime(take, segment.take, segment.to);
    if (to <= from) throw new Error(`"${segment.from}" to "${segment.to}" in take "${segment.take}" is empty.`);
    const speed = Math.max(1, (to - from) / (segment.seconds ?? Infinity));
    const runsOn = last?.take === segment.take && Math.abs(last.to - from) < 0.05;
    const view = segment.view ?? null;
    let start = now;
    let shown = now;
    if (last?.take !== segment.take || segment.enter !== undefined) {
      const enter = segment.enter ?? (travels && last !== null ? 'travel' : 'cut');
      const move = last === null ? 0 : ENTER_SECONDS[enter];
      start = now - move;
      shown = start + move * 0.6;
      const before = captions.at(-1);
      if (before && move > 0) before.to = Math.min(before.to, start + 0.12);
      scenes.push({ from: start, to: start, enter, full: take.full ?? false, pictures: [], skips: [], shots: [{ at: start, view, glide: false }] });
    } else {
      const scene = scenes.at(-1)!;
      if (!runsOn) scene.skips.push(start);
      scene.shots.push({ at: travels ? start - LEAD : start, view, glide: travels || runsOn });
    }
    last = { take: segment.take, to };
    const scene = scenes.at(-1)!;
    // Frames can arrive out of order; left that way, their times overlap and the picture falls behind the captions.
    const taken = [...take.frames].sort((a, b) => a.t - b.t);
    // The page sends a frame only when it changes, so the first frame shown is the last one sent before the cut.
    const first = Math.max(0, taken.filter((frame) => frame.t <= from).length - 1);
    for (let index = first; index < taken.length && (index === first || taken[index]!.t < to); index += 1) {
      scene.pictures.push({ at: start + Math.max(0, taken[index]!.t - from) / speed, path: `${take.dir}/${taken[index]!.file}` });
    }
    now = start + (to - from) / speed;
    scene.to = now;
    if (segment.caption !== undefined) {
      const caption = { text: segment.caption, icon: segment.icon ?? null, speed: speed >= 2 ? `${Math.round(speed).toString()}x` : '', from: shown, to: now };
      const before = captions.at(-1);
      if (before?.text === caption.text && before.speed === caption.speed && Math.abs(before.to - start) < 0.001) before.to = now;
      else captions.push(caption);
    }
  }
  return { scenes, captions, seconds: now };
}
