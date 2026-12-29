export interface TakeFrames {
  readonly dir: string;
  readonly frames: readonly { readonly file: string; readonly t: number }[];
  readonly marks: readonly { readonly label: string; readonly t: number }[];
  readonly full?: boolean;
}

export interface Step { readonly t: number; readonly x: number; readonly y: number }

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

export interface View { readonly x: number; readonly y: number; readonly width: number }

export type Enter = 'cut' | 'travel' | 'unfold';

export interface Segment {
  readonly take: string;
  readonly from: string;
  readonly to: string;
  readonly seconds?: number;
  readonly caption?: string;
  readonly icon?: string;
  readonly view?: View;
  readonly enter?: Enter;
}

export interface Scene {
  readonly from: number;
  readonly to: number;
  readonly enter: Enter;
  readonly full: boolean;
  readonly pictures: readonly { readonly at: number; readonly path: string }[];
  readonly skips: readonly number[];
  readonly shots: readonly { readonly at: number; readonly view: View | null; readonly glide: boolean }[];
}

export interface Caption { readonly text: string; readonly icon: string | null; readonly speed: string; readonly from: number; readonly to: number }

export interface Timeline { readonly scenes: readonly Scene[]; readonly captions: readonly Caption[]; readonly seconds: number }

export const ENTER_SECONDS: Readonly<Record<Enter, number>> = { cut: 0, travel: 0.8, unfold: 0.95 };
const LEAD = 0.3;

function markTime(take: TakeFrames, name: string, spec: string): number {
  const [, label, offset] = /^(.*?)([+-]\d+(?:\.\d+)?)?$/.exec(spec)!;
  const mark = take.marks.find((entry) => entry.label === label);
  if (!mark) throw new Error(`Take "${name}" has no mark "${label}".`);
  return mark.t + Number(offset ?? 0);
}

type Writable<T> = { -readonly [K in keyof T]: T[K] };
type Open = Writable<Omit<Scene, 'pictures' | 'skips' | 'shots'>> & { pictures: { at: number; path: string }[]; skips: number[]; shots: { at: number; view: View | null; glide: boolean }[] };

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
    const taken = [...take.frames].sort((a, b) => a.t - b.t);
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
