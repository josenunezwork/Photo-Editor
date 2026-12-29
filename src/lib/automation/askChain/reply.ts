/** Reads what a model answered. Whatever does not have the asked form is a sentence back to it, never a guess. */
import { isRecord } from '@/lib/guards';
import { dimensionText } from '@/lib/shell/copyFormat';

import { placeIn, type View } from './shown';
import { crossed, refused, type Box, type Crossed, type GoalLine, type Step } from './types';

export interface Reply {
  readonly doneWhen: readonly GoalLine[] | null;
  readonly from: number | null;
  readonly note: string;
  readonly steps: readonly Step[];
  readonly show: readonly { readonly file: string; readonly box: Box | null }[];
  readonly end: { readonly do: 'finish' | 'ask' | 'stop'; readonly picture: string | null; readonly say: string } | null;
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
/** "None" is what a model says when there is nothing to say. */
const complaint = (value: unknown): string => { const said = text(value).slice(0, 300); return /^(?:none|nothing|no|nope|n\/a|null|-+|empty|nothing else)?[.!]?$/iu.test(said) ? '' : said; };
const isYes = (value: unknown): boolean | null => (value === true || (typeof value === 'string' && /^(?:yes|true)$/iu.test(value.trim())) ? true : value === false || (typeof value === 'string' && /^(?:no|false)$/iu.test(value.trim())) ? false : null);
const names = (value: unknown): string[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]).map(text).filter(Boolean);
const boxFrom = (value: unknown): Box | null => (Array.isArray(value) && value.length === 4 && value.every((one) => typeof one === 'number' && Number.isFinite(one)) ? { left: value[0] as number, top: value[1] as number, right: value[2] as number, bottom: value[3] as number } : null);
/** Outlines as lists of [x, y]; one alone may come without the outer list. */
export function outlinesFrom(value: unknown): [number, number][][] {
  if (!Array.isArray(value) || !value.length) return [];
  const isPoint = (one: unknown): one is [number, number] => Array.isArray(one) && one.length === 2 && one.every((part) => typeof part === 'number' && Number.isFinite(part));
  return ((isPoint(value[0]) ? [value] : value) as unknown[]).filter((line): line is [number, number][] => Array.isArray(line) && line.length >= 3 && line.every(isPoint));
}
export function jsonIn(answer: string): unknown {
  const fenced = /```(?:json)?[^\S\n]*\n([\s\S]*?)```/u.exec(answer)?.[1], from = answer.indexOf('{'), to = answer.lastIndexOf('}');
  for (const one of [fenced, from >= 0 && to > from ? answer.slice(from, to + 1) : undefined]) if (one) try { return JSON.parse(one) as unknown; } catch { /* The next form. */ }
  return null;
}

/** Which of the pictures a place was read in: the one it names, else the first that shows all of `of`. */
export type FindView = (on: number | null, of: string, from?: number | null, /** The number of another picture is let pass, and the place is one of the whole of `of`. */ isLoose?: boolean) => View | string;
/** The number of a picture, as a number or in words; undefined when something else was said, null when nothing was. */
function numberIn(value: unknown): number | null | undefined {
  if (value === undefined || value === null || value === '') return null;
  const said = typeof value === 'number' ? value : typeof value === 'string' ? Number(/^\D*(\d+)\D*$/u.exec(value)?.[1] ?? NaN) : NaN;
  return Number.isInteger(said) && said > 0 ? said : undefined;
}
/** Corners, or an outline, in pixels of the frame. */
function placed(raw: Record<string, unknown>, of: string, find: FindView, points: readonly (readonly [number, number])[]): [number, number][] | string {
  const on = numberIn(raw.on);
  if (on === undefined) return `"on" is the number of one of the pictures you see, not ${JSON.stringify(raw.on).slice(0, 40)}.`;
  const seen = find(on, of);
  return typeof seen === 'string' ? seen : placeIn(seen, points) ?? `That place lies outside of the picture you name, which is ${dimensionText(seen.pixels.width, seen.pixels.height, '')} as you see it. Give pixels of the picture as you see it, and its number as "on".`;
}
function placedBox(raw: Record<string, unknown>, of: string, find: FindView): Box | null | string {
  if (raw.box === undefined || raw.box === null) return null;
  const box = boxFrom(raw.box);
  if (!box) return 'A box is four numbers: [left, top, right, bottom].';
  const at = placed(raw, of, find, [[box.left, box.top], [box.right, box.bottom]]);
  return typeof at === 'string' ? at : { left: at[0]![0], top: at[0]![1], right: at[1]![0], bottom: at[1]![1] };
}

function outlinesIn(raw: Record<string, unknown>, of: string, find: FindView, given = raw.outline): [number, number][][] | string {
  const out: [number, number][][] = [];
  for (const line of outlinesFrom(given)) { const at = placed(raw, of, find, line); if (typeof at === 'string') return at; out.push(at); }
  return out;
}

const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,40}$/u, KINDS = ['gone', 'there', 'unchanged', 'text', 'size', 'look'] as const;
/** Signs that no name has are left out of it; whoever gave it reads the name in the list of states. */
const nameFrom = (said: string): string => said.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/gu, ' ').replace(/^[ ._-]+/u, '').slice(0, 40).trim();
function stepFrom(raw: unknown, find: FindView, programs: string[]): Step | string {
  if (!isRecord(raw)) return 'A step is a JSON object with "do".';
  // Without a name it is called what it is.
  const kind = text(raw.do), of = text(raw.of), as = nameFrom(text(raw.as) || text(raw.thing) || kind);
  if (kind === 'program') {
    const program = text(raw.program) || (programs.shift() ?? '');
    if (!NAME.test(as)) return '"program" needs "as": a new name of letters and digits.';
    return program ? { do: kind, of, program, as } : 'After the JSON object the program comes in a block that begins with ```js and ends with ```.';
  }
  if (kind === 'draw') {
    const words = text(raw.words);
    return !of ? '"draw" needs "of": the photo that is to be changed.' : !NAME.test(as) ? '"draw" needs "as": a new name of letters and digits.' : words ? { do: kind, of, see: names(raw.see), keep: names(raw.keep), words: words.slice(0, 800), as } : '"draw" needs "words": what is to be done, in one to three sentences.';
  }
  if (kind !== 'cutout' && kind !== 'mask' && kind !== 'fill' && kind !== 'paint') return `There is no step "${kind}". There are only those on the page, and the ends finish, ask, stop.`;
  if (!of) return `"${kind}" needs "of": the name of a picture.`;
  if (!NAME.test(as)) return `"${kind}" needs "as": a new name of letters and digits.`;
  // Somebody looks at a mask before it is used, so a number that belongs to another picture may be let pass: places in the list of states have none.
  const near: FindView = (on, one, from) => find(on, one, from, true);
  if (kind === 'cutout') { const box = placedBox(raw, of, near); return typeof box === 'string' ? box : { do: kind, of, box, thing: text(raw.thing) || as, as }; }
  if (kind === 'mask') {
    const outlines = outlinesIn(raw, of, near), plus = names(raw.plus);
    if (typeof outlines === 'string') return outlines;
    return outlines.length || plus.length ? { do: kind, of, thing: text(raw.thing) || as, as, outlines, plus, minus: names(raw.minus) } : '"mask" needs "outline", a list of at least three points [x, y], or "plus", names of masks.';
  }
  const masks = names(raw.masks ?? raw.mask), outlines = outlinesIn(raw, of, find), bits = outlinesIn(raw, of, find, raw.bits);
  if (typeof outlines === 'string') return outlines;
  if (typeof bits === 'string') return bits;
  if (kind === 'paint') {
    const words = text(raw.words);
    if (!words) return '"paint" needs "words": what is to be done there, in one or two sentences.';
    return masks.length || outlines.length || bits.length ? { do: kind, of, masks, outlines: [...outlines, ...bits], keep: names(raw.keep), words: words.slice(0, 600), as } : '"paint" needs "masks" or "outline": where.';
  }
  return masks.length || outlines.length || bits.length ? { do: kind, of, masks, outlines, bits, keep: names(raw.keep), as } : '"fill" needs "masks", the names of what goes, or "outline" or "bits" around it.';
}

/** A step put as an object into "do" is that step: there is only one thing it can mean. */
const unwrapped = (raw: unknown): unknown => (isRecord(raw) && isRecord(raw.do) ? { ...raw, ...raw.do } : raw);
export function readReply(answer: string, find: FindView): Crossed<Reply> {
  // A program stands behind the object; braces in it are none of the object's.
  const programs = [...answer.matchAll(/```(?:js|javascript)[^\S\n]*\n([\s\S]*?)```/gu)].map(([, body]) => body!.trim()), raw = unwrapped(jsonIn(answer.replace(/```(?:js|javascript)[^\S\n]*\n[\s\S]*?(?:```|$)/gu, ''))), back = (say: string): Crossed<never> => refused('model to step', say);
  if (!isRecord(raw)) return back('Answer with one JSON object, as the page says.');
  /** A picture that a step before this one will make lies as the one it is made of. */
  const from0 = new Map<string, string>(), said = /\d+/u.exec(text(raw.from) || String(typeof raw.from === 'number' ? raw.from : ''))?.[0], from = said === undefined ? null : Number(said), findNow: FindView = (on, of, _, isLoose) => find(on, from0.get(of) ?? of, from, isLoose);
  const lines = Array.isArray(raw.doneWhen) ? raw.doneWhen.flatMap((one: unknown): GoalLine[] => {
    const words = isRecord(one) ? text(one.words) : text(one), kind = isRecord(one) ? KINDS.find((known) => known === text(one.kind)) : undefined;
    return words ? [{ kind: kind ?? 'look', words }] : [];
  }).slice(0, 8) : [];
  const all = (text(raw.do) === 'several' ? (Array.isArray(raw.steps) ? raw.steps as unknown[] : []) : [raw]).slice(0, 11).map(unwrapped), others = all.filter((one) => !isRecord(one) || text(one.do) !== 'look'), /** Among others a look is no step, only what is to be shown after them. */ parts = others.length ? others : all.slice(0, 1), last = parts.at(-1), steps: Step[] = [];
  if (!isRecord(last)) return back('"several" needs "steps", a list of steps.');
  const show = (all[0] === raw || all.length === 1 ? [raw, ...(all[0] === raw ? [] : all)] : [raw, ...all]).flatMap((one) => (isRecord(one) && Array.isArray(one.show) ? one.show as unknown[] : []));
  // It only wants to see something closer: that is an answer, too.
  const isLook = parts.length === 1 && (text(last.do) === 'look' || (!text(last.do) && show.length > 0));
  const kind = text(last.do), isEnd = kind === 'finish' || kind === 'ask' || kind === 'stop';
  for (const one of isEnd ? parts.slice(0, -1) : isLook ? [] : parts) {
    const step = stepFrom(one, findNow, programs);
    if (typeof step === 'string') return { ...refused('model to step', step), ...(isRecord(one) && text(one.of) ? { of: text(one.of) } : {}) };
    if (step.do === 'fill' || step.do === 'paint' || step.do === 'draw') from0.set(step.as, from0.get(step.of) ?? step.of);
    steps.push(step);
  }
  const say = text(last.say);
  if ((kind === 'ask' || kind === 'stop') && !say) return back(`"${kind}" needs "say": what the person reads.`);
  return crossed({
    doneWhen: lines.length ? lines : null, from, note: text(raw.note).slice(0, 300), steps, end: isEnd ? { do: kind, picture: text(last.picture) || null, say } : null,
    show: show.flatMap((one) => { const file = isRecord(one) ? text(one.picture) || text(one.file) : '', box = file ? placedBox(one as Record<string, unknown>, file, findNow) : null; return file && typeof box !== 'string' ? [{ file, box }] : []; }).slice(0, 2),
  });
}

export interface MaskLook { readonly isRight: boolean; readonly isSolid: boolean | null; readonly shadow: 'none' | 'cannot tell' | readonly (readonly [number, number])[][]; readonly see: string }
export function readMaskLook(answer: string): MaskLook | null {
  const raw = jsonIn(answer);
  if (!isRecord(raw)) return null;
  const isWhole = isYes(raw.whole), isAlone = isYes(raw.only), outlines = outlinesFrom(raw.shadow);
  if (isWhole === null || isAlone === null) return null;
  return { isRight: isWhole && isAlone, isSolid: isYes(raw.solid), shadow: outlines.length ? outlines : /^none\b/iu.test(text(raw.shadow)) ? 'none' : 'cannot tell', see: text(raw.see).slice(0, 300) };
}
/** `at`: a place in the picture with that number, in its pixels. */
export interface Seen { readonly see: string; readonly at: { readonly on: number; readonly box: Box } | null }
export interface ResultLook { readonly lines: readonly (Seen & { readonly passed: boolean })[]; readonly other: Seen | null }
const seenAt = (raw: Record<string, unknown>): Seen['at'] => { const box = boxFrom(raw.box), on = numberIn(raw.on); return box && on ? { on, box } : null; };
/** A complaint in whatever form it came; null when there is none, undefined when there is something nobody can read. */
function complaintIn(raw: unknown): Seen | null | undefined {
  if (raw === null || raw === undefined || raw === false) return null;
  if (typeof raw === 'string') { const see = complaint(raw); return see ? { see, at: null } : null; }
  if (Array.isArray(raw)) { const all = raw.map(complaintIn), first = all.find((one) => one); return first ?? (all.includes(undefined) ? undefined : null); }
  if (!isRecord(raw)) return undefined;
  const own = ['see', 'issue', 'fault', 'what', 'problem', 'description'].map((name) => raw[name]).find((one) => typeof one === 'string'), see = complaint(own);
  return see ? { see, at: seenAt(raw) } : own !== undefined || !Object.values(raw).some((one) => typeof one === 'string' && complaint(one)) ? null : undefined;
}
/** Of each changed place: whether it was wanted. Null when not all were answered. */
/** `but`: places in the pair, in its pixels, that should have stayed though the change around them is wanted. */
export interface ChangeLook { readonly see: string; readonly isWanted: boolean; readonly but: readonly { readonly what: string; readonly box: Box }[] }
export function readChanges(answer: string, asked: number): ChangeLook[] | null {
  const raw = jsonIn(answer);
  if (!isRecord(raw) || !Array.isArray(raw.places) || raw.places.length < asked) return null;
  const all = (raw.places as unknown[]).slice(0, asked).map((one) => (isRecord(one) && isYes(one.wanted) !== null ? { see: text(one.see).slice(0, 160), isWanted: isYes(one.wanted)!, but: (Array.isArray(one.but) ? one.but as unknown[] : []).flatMap((part) => { const box = boxFrom(isRecord(part) ? part.box : part); return box ? [{ what: isRecord(part) ? text(part.what ?? part.thing).slice(0, 60) : '', box }] : []; }).slice(0, 6) } : null));
  return all.includes(null) ? null : all as ChangeLook[];
}
/** The faults of a hunt; an empty list when it found none, null when it did not answer that. */
export function readHunt(answer: string): Seen[] | null {
  const raw = jsonIn(answer);
  if (!isRecord(raw) || !Array.isArray(raw.faults)) return null;
  const all = (raw.faults as unknown[]).filter((one) => !isRecord(one) || isYes(one.shows) !== false).map(complaintIn);
  return all.includes(undefined) ? null : all.filter((one): one is Seen => Boolean(one)).slice(0, 3);
}
/** A line that was not answered, or answered with a doubt, did not pass. */
export function readResultLook(answer: string, asked: number): ResultLook | null {
  const raw = jsonIn(answer);
  if (!isRecord(raw) || !Array.isArray(raw.lines)) return null;
  const said = raw.lines as unknown[], other = complaintIn(raw.other);
  if (other === undefined) return null;
  return { lines: Array.from({ length: asked }, (_, n) => { const one = said[n]; return isRecord(one) ? { passed: isYes(one.is) === true || (isYes(one.is) === false && isYes(one.shows) === false), see: text(one.see).slice(0, 300), at: seenAt(one) } : { passed: false, see: 'not answered', at: null }; }), other };
}
