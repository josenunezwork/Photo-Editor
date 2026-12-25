// Turns recorded takes into one timeline: which frame shows for how long, and which caption lies over it.
// Pure, so the timing is unit-tested; film.ts gives the result to ffmpeg.

export interface TakeFrames {
  /** Folder that holds the frame files. */
  readonly dir: string;
  readonly frames: readonly { readonly file: string; readonly t: number }[];
  readonly marks: readonly { readonly label: string; readonly t: number }[];
}

/** A part of the page in CSS pixels; its height follows from the picture's shape. */
export interface View { readonly x: number; readonly y: number; readonly width: number }

export type Segment =
  | {
      readonly take: string;
      /** Marks in the take; `from` may add seconds, as in `run+0.5`. */
      readonly from: string;
      readonly to: string;
      /** 4 plays four seconds in one. Any speed but 1 is written on the caption. */
      readonly speed?: number;
      readonly caption?: string;
      /** What the camera shows, the whole page when left out. Where a take runs on without a cut, the camera glides there. */
      readonly view?: View;
    }
  | { readonly card: string; readonly seconds: number };

export interface Timeline {
  readonly frames: readonly { readonly path: string; readonly seconds: number }[];
  readonly captions: readonly { readonly text: string; readonly from: number; readonly to: number }[];
  readonly shots: readonly { readonly at: number; readonly view: View | null; readonly glide: boolean }[];
  readonly cards: readonly { readonly from: number; readonly to: number }[];
  readonly seconds: number;
}

function markTime(take: TakeFrames, name: string, spec: string): number {
  const [, label, offset] = /^(.*?)([+-]\d+(?:\.\d+)?)?$/.exec(spec)!;
  const mark = take.marks.find((entry) => entry.label === label);
  if (!mark) throw new Error(`Take "${name}" has no mark "${label}".`);
  return mark.t + Number(offset ?? 0);
}

export function planCut(takes: Readonly<Record<string, TakeFrames>>, segments: readonly Segment[]): Timeline {
  const frames: { path: string | null; seconds: number }[] = [];
  const cards: { from: number; to: number }[] = [];
  const captions: { text: string; from: number; to: number }[] = [];
  const shots: { at: number; view: View | null; glide: boolean; card: boolean }[] = [];
  let last = null as { take: string; to: number } | null;
  let now = 0;
  for (const segment of segments) {
    if ('card' in segment) {
      frames.push({ path: null, seconds: segment.seconds });
      shots.push({ at: now, view: null, glide: false, card: true });
      cards.push({ from: now, to: now + segment.seconds });
      last = null;
      now += segment.seconds;
      continue;
    }
    const take = takes[segment.take];
    if (!take) throw new Error(`No take "${segment.take}".`);
    const speed = segment.speed ?? 1;
    const from = markTime(take, segment.take, segment.from);
    const to = markTime(take, segment.take, segment.to);
    if (to <= from) throw new Error(`"${segment.from}" to "${segment.to}" in take "${segment.take}" is empty.`);
    shots.push({ at: now, view: segment.view ?? null, card: false, glide: last?.take === segment.take && Math.abs(last.to - from) < 0.05 });
    last = { take: segment.take, to };
    // Frames can arrive out of order; left that way, their times overlap and the picture falls behind the captions.
    const taken = [...take.frames].sort((a, b) => a.t - b.t);
    // The page sends a frame only when it changes, so the first frame shown is the last one sent before the cut.
    const first = Math.max(0, taken.filter((frame) => frame.t <= from).length - 1);
    for (let index = first; index < taken.length && taken[index]!.t < to; index += 1) {
      const start = Math.max(from, taken[index]!.t);
      const end = Math.min(to, taken[index + 1]?.t ?? to);
      if (end > start) frames.push({ path: `${take.dir}/${taken[index]!.file}`, seconds: (end - start) / speed });
    }
    const length = (to - from) / speed;
    if (segment.caption !== undefined) {
      const text = speed === 1 ? segment.caption : `${segment.caption} (${speed}x)`;
      const shown = captions.at(-1);
      if (shown && shown.text === text && Math.abs(shown.to - now) < 0.001) shown.to = now + length;
      else captions.push({ text, from: now, to: now + length });
    }
    now += length;
  }
  // Under a card lies the picture that follows it, or the last one before it, so the card can fade over it.
  const beside = <T>(list: readonly T[], index: number, real: (entry: T) => boolean): T | undefined => list.slice(index).find(real) ?? list.slice(0, index).filter(real).at(-1);
  return {
    captions, cards, seconds: now,
    frames: frames.map((frame, index) => ({ seconds: frame.seconds, path: frame.path ?? beside(frames, index, (entry) => entry.path !== null)!.path! })),
    shots: shots.map(({ at, view, glide, card }, index) => ({ at, glide, view: card ? beside(shots, index, (shot) => !shot.card)!.view : view })),
  };
}

/** The list ffmpeg's concat demuxer reads. The last file is named twice, or its duration is ignored. */
export function concatList(timeline: Timeline): string {
  const quote = (path: string) => `file '${path.replaceAll("'", "'\\''")}'`;
  const lines = timeline.frames.flatMap((frame) => [quote(frame.path), `duration ${frame.seconds.toFixed(6)}`]);
  const last = timeline.frames.at(-1);
  return ['ffconcat version 1.0', ...lines, ...(last ? [quote(last.path)] : []), ''].join('\n');
}
