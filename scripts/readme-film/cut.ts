// Turns recorded takes into one timeline: which frame shows for how long, and which caption lies over it.
// Pure, so the timing is unit-tested; film.ts gives the result to ffmpeg.

export interface TakeFrames {
  /** Folder that holds the frame files. */
  readonly dir: string;
  readonly frames: readonly { readonly file: string; readonly t: number }[];
  readonly marks: readonly { readonly label: string; readonly t: number }[];
}

export type Segment =
  | {
      readonly take: string;
      /** Marks in the take; `from` may add seconds, as in `run+0.5`. */
      readonly from: string;
      readonly to: string;
      /** 4 plays four seconds in one. Any speed but 1 is written on the caption. */
      readonly speed?: number;
      readonly caption?: string;
    }
  | { readonly card: string; readonly seconds: number };

export interface Timeline {
  readonly frames: readonly { readonly path: string; readonly seconds: number }[];
  readonly captions: readonly { readonly text: string; readonly from: number; readonly to: number }[];
  readonly seconds: number;
}

function markTime(take: TakeFrames, name: string, spec: string): number {
  const [, label, offset] = /^(.*?)([+-]\d+(?:\.\d+)?)?$/.exec(spec)!;
  const mark = take.marks.find((entry) => entry.label === label);
  if (!mark) throw new Error(`Take "${name}" has no mark "${label}".`);
  return mark.t + Number(offset ?? 0);
}

export function planCut(takes: Readonly<Record<string, TakeFrames>>, segments: readonly Segment[], cardPath: (card: string) => string): Timeline {
  const frames: { path: string; seconds: number }[] = [];
  const captions: { text: string; from: number; to: number }[] = [];
  let now = 0;
  for (const segment of segments) {
    if ('card' in segment) {
      frames.push({ path: cardPath(segment.card), seconds: segment.seconds });
      now += segment.seconds;
      continue;
    }
    const take = takes[segment.take];
    if (!take) throw new Error(`No take "${segment.take}".`);
    const speed = segment.speed ?? 1;
    const from = markTime(take, segment.take, segment.from);
    const to = markTime(take, segment.take, segment.to);
    if (to <= from) throw new Error(`"${segment.from}" to "${segment.to}" in take "${segment.take}" is empty.`);
    // Frames can arrive out of order; left that way, their times overlap and the picture falls behind the captions.
    const shots = [...take.frames].sort((a, b) => a.t - b.t);
    // The page sends a frame only when it changes, so the first frame shown is the last one sent before the cut.
    const first = Math.max(0, shots.filter((frame) => frame.t <= from).length - 1);
    for (let index = first; index < shots.length && shots[index]!.t < to; index += 1) {
      const start = Math.max(from, shots[index]!.t);
      const end = Math.min(to, shots[index + 1]?.t ?? to);
      if (end > start) frames.push({ path: `${take.dir}/${shots[index]!.file}`, seconds: (end - start) / speed });
    }
    const length = (to - from) / speed;
    if (segment.caption !== undefined) {
      const text = speed === 1 ? segment.caption : `${segment.caption} (${speed}x)`;
      const last = captions.at(-1);
      if (last && last.text === text && Math.abs(last.to - now) < 0.001) last.to = now + length;
      else captions.push({ text, from: now, to: now + length });
    }
    now += length;
  }
  return { frames, captions, seconds: now };
}

/** The list ffmpeg's concat demuxer reads. The last file is named twice, or its duration is ignored. */
export function concatList(timeline: Timeline): string {
  const quote = (path: string) => `file '${path.replaceAll("'", "'\\''")}'`;
  const lines = timeline.frames.flatMap((frame) => [quote(frame.path), `duration ${frame.seconds.toFixed(6)}`]);
  const last = timeline.frames.at(-1);
  return ['ffconcat version 1.0', ...lines, ...(last ? [quote(last.path)] : []), ''].join('\n');
}
