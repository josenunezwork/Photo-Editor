/** Reads what a model answered. Whatever does not have the asked form is a sentence back to it, never a guess. */
import { isRecord } from '@/lib/guards';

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

const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,40}$/u, KINDS = ['gone', 'there', 'unchanged', 'text', 'size', 'look'] as const;
function stepFrom(raw: unknown): Step | string {
  if (!isRecord(raw)) return 'A step is a JSON object with "do".';
  const kind = text(raw.do), of = text(raw.of), as = text(raw.as), box = boxFrom(raw.box);
  if (kind !== 'cutout' && kind !== 'mask' && kind !== 'fill') return `There is no step "${kind}". There are cutout, mask, fill, and the ends finish, ask, stop.`;
  if (!of) return `"${kind}" needs "of": the name of a picture.`;
  if (!NAME.test(as)) return `"${kind}" needs "as": a new name of letters and digits.`;
  if (kind === 'cutout') return raw.box !== undefined && raw.box !== null && !box ? 'A box is four numbers: [left, top, right, bottom].' : { do: kind, of, box, thing: text(raw.thing) || as, as };
  if (kind === 'mask') { const outlines = outlinesFrom(raw.outline), plus = names(raw.plus); return outlines.length || plus.length ? { do: kind, of, thing: text(raw.thing) || as, as, outlines, plus, minus: names(raw.minus) } : '"mask" needs "outline", a list of at least three points [x, y], or "plus", names of masks.'; }
  const masks = names(raw.masks ?? raw.mask);
  return masks.length ? { do: kind, of, masks, keep: names(raw.keep), grow: Math.min(40, Math.max(0, typeof raw.grow === 'number' ? Math.round(raw.grow) : 6)), as } : '"fill" needs "masks": the names of what goes.';
}

export function readReply(answer: string): Crossed<Reply> {
  const raw = jsonIn(answer), back = (say: string): Crossed<never> => refused('model to step', say);
  if (!isRecord(raw)) return back('Answer with one JSON object, as the page says.');
  const lines = Array.isArray(raw.doneWhen) ? raw.doneWhen.flatMap((one: unknown): GoalLine[] => {
    const words = isRecord(one) ? text(one.words) : text(one), kind = isRecord(one) ? KINDS.find((known) => known === text(one.kind)) : undefined;
    return words ? [{ kind: kind ?? 'look', words }] : [];
  }).slice(0, 8) : [];
  const kind = text(raw.do), given = kind === 'several' ? (Array.isArray(raw.steps) ? raw.steps as unknown[] : []) : [raw], steps: Step[] = [], isEnd = kind === 'finish' || kind === 'ask' || kind === 'stop';
  if (!isEnd) for (const one of given.slice(0, 10)) { const step = stepFrom(one); if (typeof step === 'string') return back(step); steps.push(step); }
  if (!isEnd && !steps.length) return back('"several" needs "steps", a list of steps.');
  const say = text(raw.say), from = /\d+/u.exec(text(raw.from) || String(typeof raw.from === 'number' ? raw.from : ''))?.[0];
  if ((kind === 'ask' || kind === 'stop') && !say) return back(`"${kind}" needs "say": what the person reads.`);
  return crossed({
    doneWhen: lines.length ? lines : null, from: from === undefined ? null : Number(from), note: text(raw.note).slice(0, 300), steps, end: isEnd ? { do: kind, picture: text(raw.picture) || null, say } : null,
    show: (Array.isArray(raw.show) ? raw.show as unknown[] : []).flatMap((one) => (isRecord(one) && text(one.file) ? [{ file: text(one.file), box: boxFrom(one.box) }] : [])).slice(0, 3),
  });
}

export interface MaskLook { readonly isRight: boolean; readonly isSolid: boolean | null; readonly shadow: 'none' | 'cannot tell' | readonly (readonly [number, number])[][]; readonly see: string }
export function readMaskLook(answer: string): MaskLook | null {
  const raw = jsonIn(answer);
  if (!isRecord(raw) || typeof raw.whole !== 'boolean' || typeof raw.only !== 'boolean') return null;
  const outlines = outlinesFrom(raw.shadow);
  return { isRight: raw.whole && raw.only, isSolid: typeof raw.solid === 'boolean' ? raw.solid : null, shadow: outlines.length ? outlines : text(raw.shadow) === 'none' ? 'none' : 'cannot tell', see: text(raw.see).slice(0, 300) };
}
export interface ResultLook { readonly lines: readonly { readonly passed: boolean; readonly see: string }[]; readonly other: string }
/** A line that was not answered, or answered with a doubt, did not pass. */
export function readResultLook(answer: string, asked: number): ResultLook | null {
  const raw = jsonIn(answer);
  if (!isRecord(raw) || !Array.isArray(raw.lines)) return null;
  const said = raw.lines as unknown[];
  return { lines: Array.from({ length: asked }, (_, n) => { const one = said[n]; return isRecord(one) ? { passed: text(one.is) === 'yes', see: text(one.see).slice(0, 300) } : { passed: false, see: 'not answered' }; }), other: text(raw.other).slice(0, 300) };
}
