/**
 * What must be true at the end of a wish with several steps, written down before any program: the points, how each is checked, and
 * in which stage it is made (stages.ts). A wish of one step has no list, and nobody is asked for one.
 */
import type { ModelAsk } from '@/lib/automation/askChain/types';
import { quoted } from '@/lib/automation/programBox/seenWords';
import { isRecord } from '@/lib/guards';

/** What a script can read off a finished file. Of several in one check one file has all. */
export interface PointCheck {
  readonly size?: readonly [number, number];
  /** Width to height, where no size was named. */
  readonly shape?: readonly [number, number];
  readonly name?: string;
  /** '#rrggbb', or 'clear'. */
  readonly ground?: string;
  /** A flat thing lies or stands level. */
  readonly isLevel?: true;
}
/** `away`: something in a photo goes; `thing`: the goods themselves, cut out, recolored, set straight, repaired; `picture`: all that is laid out around them; `file`: only its name and kind. */
export const WORKS = ['away', 'thing', 'picture', 'file'] as const;
export interface Point { readonly what: string; readonly work: (typeof WORKS)[number]; readonly check: PointCheck }

export const POINTS_PAGE = `A person who runs a small shop says what is to be made of their photos. Before anybody starts you write down what must be true of the finished pictures, one point for each thing that can be ticked off. You make nothing and you judge nothing: what they say about their goods is right.

Each point:
"what": one full sentence that can be understood alone, with their own words, numbers, colors and names, exactly as they wrote them. It names the thing it is about.
"work": who has to do it:
- "away": something in the photo is taken away, and the photo around it stays
- "thing": the goods themselves: cut out, a new color, set straight, repaired, lighter
- "picture": all around them: ground, shadow, place, size, crop, words, prices, several versions
- "file": only the name or the kind of a file
"check": what a script can read off the finished file, only where they said it: "size": [width, height] in pixels; "shape": [4, 5] where they named a shape and no size (a square is [1, 1]); "name": "the-name.jpg"; "ground": "#rrggbb" of a plain ground, plain white is "#ffffff", or "clear"; "level": true for a flat or square thing that is to be set straight. Else {}.

Rules:
- What gets a new ground, or is moved, must first be cut out of its photo. That is a point of its own, "thing", also when they did not say it: "The jar with its lid is cut out whole, and nothing of its old ground is left on it." Several things for one picture: one point for all of them. What they do not want in it is named there as left out; it is not "away".
- A ground and its shadow are one point. All words of one picture are one point, each with its place. A size and the name of the same file are one point.
- Two finished files are two points, each with its own size and name.
- What must stay as it is (a label, a lettering, a cord) belongs to the point that could spoil it.
- Nothing they did not say, no taste, no advice. At most 7 points, in the order in which they are best made.

Answer with one JSON object and nothing else:
{"points": [{"what": "…", "work": "thing", "check": {}}, …]}`;

/** Pieces of a sentence that may each be a step: a wish with fewer is one program, and is not asked about. */
const LEAST_PIECES = 3;
/** Whether a wish may have several steps. Only marks and the shortest words are looked at, so it holds in more than one language. */
export const mayHaveSteps = (wish: string): boolean => wish.replace(/[“"„][^”"“]*[”"“]/gu, 'x').split(/[,;:\n]+|[.!?](?:\s|$)|\s(?:and|then|und|dann|y|luego|et|puis|e|poi)\s/iu).filter((piece) => /\p{L}{2,}/u.test(piece)).length >= LEAST_PIECES;

export const pointsQuestion = (wish: string, files: readonly string[]): Omit<ModelAsk, 'model'> => ({ for: 'steer', page: POINTS_PAGE, pictures: [], words: `The person says: ${quoted(wish)}\n\nTheir files: ${files.map((name) => `“${name}”`).join(', ')}.` });

const pair = (value: unknown): readonly [number, number] | undefined => (Array.isArray(value) && value.length === 2 && value.every((one) => typeof one === 'number' && one > 0 && one <= 30_000) ? [value[0] as number, value[1] as number] : undefined);
function checkIn(raw: unknown, wish: string): PointCheck {
  if (!isRecord(raw)) return {};
  // A number, a name or a color that they never wrote is no reason to send a good picture back.
  const said = wish.toLowerCase(), size = pair(raw.size), shape = pair(raw.shape), name = typeof raw.name === 'string' && said.includes(raw.name.toLowerCase()) ? raw.name : undefined, ground = typeof raw.ground === 'string' ? raw.ground.toLowerCase() : undefined;
  return {
    ...(size?.every((one) => said.includes(one.toString())) ? { size } : {}), ...(shape && !size ? { shape } : {}), ...(name ? { name } : {}),
    ...(ground === 'clear' || (ground && /^#[\da-f]{6}$/u.test(ground) && (ground === '#ffffff' || ground === '#000000' || said.includes(ground))) ? { ground } : {}), ...(raw.level === true ? { isLevel: true as const } : {}),
  };
}
/** Null when the answer holds no list. */
export function pointsIn(answer: string, wish: string): Point[] | null {
  let raw: unknown;
  try { raw = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); } catch { return null; }
  const all = isRecord(raw) && Array.isArray(raw.points) ? raw.points as unknown[] : [];
  const points = all.flatMap((one): Point[] => { const work = isRecord(one) ? WORKS.find((name) => name === one.work) : undefined; return isRecord(one) && work && typeof one.what === 'string' && one.what.trim() ? [{ what: one.what.trim().slice(0, 400), work, check: checkIn(one.check, wish) }] : []; });
  return points.length ? points.slice(0, 7) : null;
}

/** So many points of real work make stages worth their price. */
const LEAST_POINTS = 3;
/** One stage makes so many points of the photo and its things; with more, what goes away goes first. */
const MOST_AT_ONCE = 2;
/** The numbers of the points of each stage, in order; null when one program does it as well. */
export function stagesFor(points: readonly Point[]): number[][] | null {
  const of = (...works: readonly Point['work'][]): number[] => points.flatMap(({ work }, n) => (works.includes(work) ? [n] : [])), hard = of('away', 'thing'), away = of('away'), last = of('picture', 'file');
  if (!hard.length || !of('picture').length || hard.length + of('picture').length < LEAST_POINTS) return null;
  return [...(hard.length > MOST_AT_ONCE && away.length && away.length < hard.length ? [away, of('thing')] : [hard]), last];
}
