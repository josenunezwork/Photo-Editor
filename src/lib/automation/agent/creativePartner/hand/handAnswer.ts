import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import type { OpenAiAutomationFunctionTool } from '@/lib/automation/provider/responsesProtocol';
import { HAND_LIMITS, HAND_PENS, readHandPlan, type HandField, type HandPlan, type HandTool } from '@/lib/hand/contract';
import type { HandLook } from '@/lib/hand/look';
import type { HandRect } from '@/lib/hand/shape';
import { HAND_SIGNS } from '@/lib/hand/signs';
import { HANDWRITINGS } from '@/lib/hand/write';
import { HAND_PLACES, placeWithin } from './handPlaces';

/**
 * What a model may answer while Ask works by hand. The list is closed: strokes that `readHandPlan` accepts, places it
 * wants to see closer, or a verdict on what the strokes did. Everything else is refused, with a sentence it can act on.
 */
export const HAND_ACTIONS = {
  /** The whole photo: strokes, or first some places it wants to see closer. */
  look: ['strokes', 'places', 'unfit'],
  /** The places it asked for, or the same picture again after an answer that could not be used. */
  place: ['strokes', 'unfit'],
  /** Looking at the first try: it is good, or here are better strokes. */
  mend: ['good', 'strokes'],
  /** The last look: which of the two tries stays. */
  choose: ['first', 'second'],
} as const;
export type HandStep = keyof typeof HAND_ACTIONS;

/** The longest line on the card, in letters. */
const MOST_WORDS = 48;
/** What the reader of a service's reply lets through in one list. */
const MOST_POINTS = 120;

export type HandSeen = HandLook['seen'];
/** A plan as it is played and as the model gets it back: every stroke names the picture that its points were read from. */
export interface HandPlanInput { readonly strokes: readonly Readonly<Record<string, unknown>>[] }
/** One line on the card: a few words of the model's, or none, and the strokes that belong to it, counted from 0. */
export interface HandAnswerLine { readonly say: string | null; readonly strokes: readonly number[] }

export type HandAnswer =
  | { readonly action: 'strokes'; readonly input: HandPlanInput; readonly plan: HandPlan; readonly lines: readonly HandAnswerLine[] }
  | { readonly action: 'places'; readonly places: readonly HandRect[] }
  | { readonly action: 'unfit' | 'good' | 'first' | 'second' };

interface Size { readonly width: number; readonly height: number }

const numbers = (count: number) => ({ type: 'array', minItems: count, maxItems: count, items: { type: 'number' } });
const SEEN = { type: 'object', additionalProperties: false, required: ['box', 'size'], properties: { box: numbers(4), size: numbers(2) } };
/**
 * What a model may use of the hand: each tool, and what a stroke may say, with its form. The hand can learn more than
 * that. A new tool or field of its is a new power for a model, so it is decided here: given, or `null` (`draft-hand-ask`).
 */
const TOOLS: Readonly<Record<HandTool, true | null>> = { paint: true, tint: true, lighten: true, darken: true, heal: true, clone: true, blur: true, sharpen: true, smudge: true };
const FIELDS: Readonly<Record<HandField, object | null>> = {
  seen: SEEN, area: { type: 'boolean' }, hold: { type: 'string', enum: ['edge', 'line', 'none'] }, size: { type: 'number' }, soft: { type: 'number' },
  amount: { type: 'number' }, color: { type: 'string' }, even: { type: 'boolean' }, from: numbers(2), taper: numbers(2), corners: { type: 'boolean' },
  pen: { type: 'string', enum: HAND_PENS }, write: { type: 'string', maxLength: HAND_LIMITS.letters }, hand: { type: 'string', enum: HANDWRITINGS }, sign: { type: 'string', enum: HAND_SIGNS },
};
const given = <T>(list: Readonly<Record<string, T | null>>) => Object.entries(list).filter((one): one is [string, T] => one[1] !== null);
const GIVEN_TOOLS: readonly unknown[] = given(TOOLS).map(([tool]) => tool);
const STROKE = {
  type: 'object', additionalProperties: false, required: ['tool', 'path'],
  properties: {
    tool: { type: 'string', enum: GIVEN_TOOLS },
    path: { type: 'array', minItems: 1, maxItems: MOST_POINTS, items: { type: 'array', minItems: 2, maxItems: 3, items: { type: 'number' } } },
    ...Object.fromEntries(given(FIELDS)),
  },
};

/** The same in words: a model hears it before it answers, and again when an answer goes beyond it. */
export const HAND_GIVEN = `"tool" is one of ${GIVEN_TOOLS.join(', ')}. A stroke may have ${Object.keys(STROKE.properties).join(', ')}, and nothing else, with at most ${MOST_POINTS} points in its path.`;

export const HAND_ANSWER_TOOL = 'answer_by_hand';

/** The one tool a model answers with, holding only what the step allows. */
export function handAnswerTool(step: HandStep): OpenAiAutomationFunctionTool {
  const actions: readonly string[] = HAND_ACTIONS[step], strokes = actions.includes('strokes'), places = actions.includes('places');
  return {
    type: 'function', name: HAND_ANSWER_TOOL, strict: false,
    description: 'Your whole answer. Call it exactly once.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['action'],
      properties: {
        action: { type: 'string', enum: [...actions] },
        ...(strokes ? {
          seen: SEEN,
          strokes: { type: 'array', minItems: 1, maxItems: HAND_LIMITS.strokes, items: STROKE },
          lines: {
            type: 'array', maxItems: HAND_LIMITS.strokes,
            items: { type: 'object', additionalProperties: false, required: ['say', 'strokes'], properties: { say: { type: 'string', maxLength: MOST_WORDS }, strokes: { type: 'array', items: { type: 'integer' } } } },
          },
        } : {}),
        ...(places ? { places: { type: 'array', minItems: 1, maxItems: HAND_PLACES, items: numbers(4) } } : {}),
      },
    },
  };
}

/**
 * A model's words as the card may show them: a few words of plain text, or nothing. A number stays only when the person
 * wrote it, and nothing that reads like a link, a mark-up or a tag gets through.
 */
export function handWords(value: unknown, wish: string): string | null {
  if (typeof value !== 'string' || value.length > MOST_WORDS * 4) return null;
  const text = value.normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ').trim().replace(/[\s.!…]+$/u, '');
  if (text.length < 3 || text.length > MOST_WORDS || !/^["“‘']?\p{L}/u.test(text) || /[<>{}[\]\\|`*_#@=~^/]|\p{L}\.\p{L}/u.test(text)) return null;
  if ((text.match(/\d+/gu) ?? []).some((digits) => !wish.includes(digits))) return null;
  return text.replace(/\p{L}/u, (letter) => letter.toUpperCase());
}

const same = (a: HandSeen, b: HandSeen) => a.box.every((v, i) => v === b.box[i]) && a.size.every((v, i) => v === b.size[i]);

/** The picture a stroke's points were read from: the one it names, or the only one there was. */
function seenOf(raw: unknown, shown: readonly HandSeen[], known: readonly HandSeen[]): HandSeen | null {
  if (raw === undefined) return shown.every((seen) => same(seen, shown[0]!)) ? shown[0] ?? null : null;
  const named = readExactDataRecord(raw, { required: ['box', 'size'] }), box = named && readDenseDataArray(named.box, 4), size = named && readDenseDataArray(named.size, 2);
  return known.find((seen) => box?.length === 4 && size?.length === 2 && seen.box.every((v, i) => v === box[i]) && seen.size.every((v, i) => v === size[i])) ?? null;
}

function readLines(raw: unknown, count: number, wish: string): readonly HandAnswerLine[] {
  const taken = new Set<number>(), lines: HandAnswerLine[] = [];
  for (const one of readDenseDataArray(raw, HAND_LIMITS.strokes) ?? []) {
    const line = readExactDataRecord(one, { required: ['say', 'strokes'] }), say = line && handWords(line.say, wish);
    const strokes = (line && readDenseDataArray(line.strokes, HAND_LIMITS.strokes) || []).map((n) => Number(n) - 1).filter((n) => Number.isInteger(n) && n >= 0 && n < count && !taken.has(n));
    if (!say || !strokes.length) continue;
    for (const n of strokes) taken.add(n);
    lines.push({ say, strokes: [...new Set(strokes)].sort((a, b) => a - b) });
  }
  for (let n = 0; n < count; n += 1) if (!taken.has(n)) lines.push({ say: null, strokes: [n] });
  return lines.sort((a, b) => a.strokes[0]! - b.strokes[0]!);
}

function readPlace(raw: unknown, { box, size }: HandSeen, photo: Size): HandRect | null {
  const p = readDenseDataArray(raw, 4);
  if (p?.length !== 4 || !p.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  const [x, y, w, h] = p as number[], kx = box[2] / size[0], ky = box[3] / size[1];
  if (x! < -4 || y! < -4 || w! <= 0 || h! <= 0 || x! + w! > size[0] + 4 || y! + h! > size[1] + 4) return null;
  return placeWithin({ x: box[0] + x! * kx, y: box[1] + y! * ky, w: w! * kx, h: h! * ky }, photo);
}

/**
 * Reads an answer. `shown` are the pictures of this question, `known` all pictures of this wish: a stroke kept from an
 * earlier try still names the picture that it was placed in.
 */
export function readHandAnswer(raw: unknown, step: HandStep, { photo, shown, known = shown, wish }: {
  readonly photo: Size; readonly shown: readonly HandSeen[]; readonly known?: readonly HandSeen[]; readonly wish: string;
}): { readonly answer: HandAnswer } | { readonly wrong: string } {
  const actions: readonly string[] = HAND_ACTIONS[step], outer = readExactDataRecord(raw, { required: ['action'], optional: ['seen', 'strokes', 'lines', 'places'] });
  if (!outer || typeof outer.action !== 'string' || !actions.includes(outer.action)) return { wrong: `"action" is one of ${actions.join(', ')}, with nothing in the answer that the tool does not name.` };
  if (outer.action === 'places') {
    const places = readDenseDataArray(outer.places, HAND_PLACES)?.map((place) => (shown[0] ? readPlace(place, shown[0], photo) : null));
    if (!places?.length || places.includes(null)) return { wrong: `"places" is a list of 1 to ${HAND_PLACES} boxes [x, y, width, height] inside the picture.` };
    return { answer: { action: 'places', places: places as HandRect[] } };
  }
  if (outer.action !== 'strokes') return { answer: { action: outer.action as 'unfit' | 'good' | 'first' | 'second' } };
  const list = readDenseDataArray(outer.strokes, HAND_LIMITS.strokes), strokes: Record<string, unknown>[] = [];
  if (!list?.length) return { wrong: `"strokes" is a list of 1 to ${HAND_LIMITS.strokes} strokes.` };
  // Points without a picture's size may also be meant in pixels of the photo itself, as the hand reads them everywhere.
  const pictures = [...known, { box: [0, 0, photo.width, photo.height], size: [photo.width, photo.height] } as const];
  for (const [index, one] of list.entries()) {
    const own = one !== null && typeof one === 'object' ? one as Record<string, unknown> : {}, seen = seenOf(own.seen ?? outer.seen, shown, pictures);
    if (!GIVEN_TOOLS.includes(own.tool) || !Object.keys(own).every((name) => Object.hasOwn(STROKE.properties, name))) return { wrong: `Stroke ${index + 1} goes beyond what you may use. ${HAND_GIVEN}` };
    if (!seen) return { wrong: `Stroke ${index + 1}: "seen" is not one of the pictures you were shown. Copy it from the picture that you read its points from.` };
    strokes.push({ ...own, seen });
  }
  const input: HandPlanInput = { strokes }, read = readHandPlan(input, photo);
  return 'wrong' in read ? read : { answer: { action: 'strokes', input, plan: read.plan, lines: readLines(outer.lines, strokes.length, wish) } };
}
