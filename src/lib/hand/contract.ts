import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { EXACT_NAMES, EXACT_USES, type ExactUse } from './exactUses';
import { cornersOf, grown, nearestOn, type HandRect, type PressedPoint } from './shape';
import { MOST_PARTS } from '@/lib/photoMap/mapLimits';
import { HAND_SIGNS, signPath } from './signs';
import type { HandPoint } from './snapPath';
import { HANDWRITINGS, missingLetters, writtenPath } from './write';

/**
 * What a program may ask the app's hand to do. An AI looks at a picture, points at places in it and says what should
 * happen there. The app does the fine work: it feels for the exact edge or line, moves the real brush at full size and
 * measures what came of it. The list is closed: whatever is not named here is refused, in words the program can act on.
 */
export const HAND_TOOLS = ['paint', 'tint', 'lighten', 'darken', 'level', 'heal', 'clone', 'push', 'blur', 'sharpen', 'smudge', 'select', 'exact'] as const;
export type HandTool = (typeof HAND_TOOLS)[number];

/** What a stroke is drawn with; `fine` is even and clean. */
export const HAND_PENS = ['fine', 'brush', 'marker', 'chalk'] as const;
export type HandPen = (typeof HAND_PENS)[number];

/** Where the light comes from, for a thing that gets its shadow back. */
export const HAND_LIGHTS = ['left', 'right', 'above', 'behind'] as const;
export type HandLightFrom = (typeof HAND_LIGHTS)[number];

/** Real materials for `tint` when coloring a photo naturally: light stays untouched, shadows cool, lights warm. */
export const HAND_NATURALS = ['skin', 'hair', 'wood', 'leaves', 'grass', 'sky', 'brick', 'denim', 'wool', 'paper', 'metal', 'wall', 'water', 'stone'] as const;
export type HandNatural = (typeof HAND_NATURALS)[number];

export const HAND_LIMITS = { strokes: 64, points: 400, allPoints: 4000, letters: 80 } as const;

/** One point of a stroke. */
export interface HandPathPoint extends PressedPoint { readonly press: number }

/** Maps points from a shown image back to pixels of the full photo. */
export interface HandSeen {
  readonly box: readonly [number, number, number, number];
  readonly size: readonly [number, number];
}

/** One stroke in pixels of the photo, checked. */
export interface HandStroke {
  readonly tool: HandTool;
  /** Where it runs. Words and signs have become the strokes that make them. */
  readonly path: readonly HandPathPoint[];
  readonly pen: HandPen;
  /** The path is a word or a sign. */
  readonly drawn: 'write' | 'sign' | null;
  /** The path is an outline, and the work is done inside it. */
  readonly area: boolean;
  /** Touches on a thing that the app finds. With a path the stroke stays on it; without one, the path is empty and the work is done on all of it. */
  readonly thing: readonly HandPoint[];
  /** In place of a path or touches: all of this number on the photo's map (`src/lib/photoMap/`). */
  readonly part?: number;
  /** Touches on what stays as it is. */
  readonly not: readonly HandPoint[];
  /** Move the path onto the nearest edge, or onto the nearest thin line, before starting. */
  readonly hold: 'edge' | 'line' | 'none';
  /** Width of the brush. For a push: how far around the path the photo moves along. For all of a thing: about how long it is, 0 when not said. */
  readonly size: number;
  /** Over how many pixels the work fades out at its rim. */
  readonly soft: number;
  /** So far single hairs, fur or blades of grass stand out of the outline: there it is read strand by strand. 0 for a plain rim. */
  readonly hair: number;
  /** Lighten and darken: stops, or with `even` the part of what was measured, 1 being all of it. Everything else: 0 to 1. */
  readonly amount: number;
  readonly color: readonly [number, number, number];
  /** Tint: real material behavior (cool shadows, warm lights, face zones, leaf variation, bounce light; light unchanged). */
  readonly natural: HandNatural | null;
  /** Lighten and darken: measure across the rim how much light is missing, or too much, and give exactly that back. Tint: the same for color. */
  readonly even: boolean;
  /** Darken, 'white': white stays white; 'shadow': deepen the existing shadow in place without adding a second light. Tint, 'light': only color that is gone comes back. */
  readonly keep: 'white' | 'light' | 'shadow' | null;
  /** Darken: the path is the foot of a thing, and the ground gets the shadow it lacks, away from this light. */
  readonly lightFrom: HandLightFrom | null;
  /** Clone: what the first point of the path copies. */
  readonly from: HandPoint | null;
  /** Push: where the path belongs, a point for each of its points, or two for a straight line. */
  readonly to: readonly HandPoint[];
  /** Push: an outline becomes so much wider and higher. */
  readonly grow: readonly [number, number] | null;
  /** Share of the path over which the stroke grows from nothing, and over which it thins out again. */
  readonly taper: readonly [number, number];
  /** Straight lines from point to point instead of one smooth curve. */
  readonly corners: boolean;
  /** Photo pixels for each pixel of the picture this stroke's points were read from: how roughly they are placed. */
  readonly scale: number;
  /** Photo pixels for each pixel its points and lengths are given in; less than `scale` where a program counts in more pixels than it can see. */
  readonly unit: number;
  /** The longer side of the whole photo: how far Blur and Sharpen reach goes by it, also where only a part of it is read. */
  readonly longSide: number;
  /** One of the app's own tools, which finds its thing by itself: which one, and where on the photo. */
  readonly exact?: { readonly use: ExactUse; readonly box: HandRect };
  /** Optional fields explicitly supplied by the caller (used to report ignored fields). */
  readonly given?: readonly HandField[];
}

export interface HandPlan { readonly strokes: readonly HandStroke[] }

interface Size { readonly width: number; readonly height: number }

/** What the app looks for by itself over the whole photo: "what" and the number of a place in place of a tool and a path (`offerPlaces.ts`). */
export const HAND_FAULTS = ['stain', 'dark face', 'missing shadow', 'lost color', 'thin line'] as const;
export type HandFault = (typeof HAND_FAULTS)[number];
const FIELDS = ['path', 'seen', 'thing', 'not', 'area', 'hold', 'size', 'soft', 'hair', 'amount', 'color', 'natural', 'even', 'keep', 'lightFrom', 'from', 'to', 'grow', 'taper', 'corners', 'pen', 'write', 'hand', 'sign', 'use', 'box', 'part'] as const;
/** What a stroke with one of the app's own tools may say: no more than a person sets there. */
const EXACT_FIELDS: ReadonlySet<string> = new Set(['tool', 'seen', 'use', 'box', 'amount']);
const NEEDS_SIZE: ReadonlySet<HandTool> = new Set(['paint', 'tint', 'clone', 'blur', 'sharpen', 'smudge', 'select']);
/** What can lay on a word, a sign or the mark of a pen. */
const DRAWS: ReadonlySet<HandTool> = new Set(['paint', 'tint', 'lighten', 'darken']);
/** What can work on all of a thing. */
const WHOLE: ReadonlySet<HandTool> = new Set(['heal', 'tint', 'paint', 'lighten', 'darken', 'blur', 'sharpen', 'select']);
const MOST_TOUCHES = 8;
const LIGHT: ReadonlySet<HandTool> = new Set(['lighten', 'darken']);
/** Nobody sees a picture finer than this: a program that gives points in the pixels of a 24-megapixel photo read them from a picture about so long, and is as far off. */
const SEEN_AT_MOST = 1024;
const isNumber = (value: unknown, least: number, most: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= least && value <= most;

/** How much broader than a fine one each pen writes. */
const WIDER: Readonly<Record<HandPen, number>> = { fine: 1, brush: 1.12, marker: 1.5, chalk: 1.3 };

const SEEN = '"seen" is {"box": [x, y, width, height] in the photo, "size": [width, height] of the picture you were shown}.';

/** Parses a `seen` mapping (`box` in photo pixels, `size` of the shown picture), or returns null. */
export function parseHandSeen(raw: unknown): HandSeen | null {
  const seen = readExactDataRecord(raw, { required: ['box', 'size'] }), b = seen && readDenseDataArray(seen.box, 4), s = seen && readDenseDataArray(seen.size, 2);
  if (!b || !s || b.length !== 4 || s.length !== 2 || !b.every((v) => isNumber(v, 0, 65_535)) || !s.every((v) => isNumber(v, 1, 16_384))) return null;
  const [x, y, w, h] = b as number[], [width, height] = s as number[];
  return w! >= 1 && h! >= 1 ? { box: [x!, y!, w!, h!], size: [width!, height!] } : null;
}

/** A line may run out of the picture and an outline around its border, by half the picture at most: further off, the point belongs to another picture. */
function placed(raw: unknown, { box, size }: HandSeen, allowPress = true): HandPathPoint | null {
  const p = readDenseDataArray(raw, allowPress ? 3 : 2);
  if (!p || p.length < 2 || (!allowPress && p.length !== 2) || !isNumber(p[0], -size[0] / 2, size[0] * 1.5) || !isNumber(p[1], -size[1] / 2, size[1] * 1.5) || (p.length === 3 && !isNumber(p[2], 0, 1))) return null;
  return { x: box[0] + p[0] * box[2] / size[0], y: box[1] + p[1] * box[3] / size[1], press: p.length === 3 ? p[2] as number : 1 };
}

/** How far around a pushed edge the photo moves along: at least so far that nothing folds, or is stretched much if nothing is asked. */
function reachOf(path: readonly HandPoint[], to: readonly HandPoint[], asked: number, scale: number): number {
  const most = Math.max(...path.map((p, i) => { const q = to.length > 2 ? to[i]! : nearestOn(p, to[0]!, to[1]!); return Math.hypot(q.x - p.x, q.y - p.y); }));
  return asked ? Math.max(asked, 3 * most) : Math.max(7 * most, 48 * scale);
}

/** A stroke with one of the app's own tools, or what is wrong with it. */
function readExactStroke(s: Readonly<Record<string, unknown>>, seen: HandSeen, photo: Size): Omit<HandStroke, 'scale' | 'unit' | 'longSide'> | string {
  const use = EXACT_NAMES.find((name) => name === s.use), extra = Object.keys(s).find((name) => s[name] !== undefined && !EXACT_FIELDS.has(name));
  if (!use) return `"use" is one of ${EXACT_NAMES.join(', ')}.`;
  if (extra) return `"${extra}" is not for exact: it takes "use", "box" and "amount".`;
  if (s.amount !== undefined && !(EXACT_USES[use].amount && isNumber(s.amount, 0, 1))) return EXACT_USES[use].amount ? '"amount" is 0 (only plain ones) to 1 (faint ones too), 0.5 when not said.' : `"amount" is not for ${use}.`;
  const b = s.box === undefined ? null : readDenseDataArray(s.box, 4), from = b?.length === 4 ? placed([b[0], b[1]], seen, false) : null;
  if (s.box !== undefined && (!from || !isNumber(b![2], 1, 65_535) || !isNumber(b![3], 1, 65_535))) return '"box" is [x, y, width, height] in the picture. Without it the whole photo is searched.';
  const box = from ? { x: from.x, y: from.y, w: b![2] as number * seen.box[2] / seen.size[0], h: b![3] as number * seen.box[3] / seen.size[1] } : { x: 0, y: 0, w: photo.width, h: photo.height };
  return {
    tool: 'exact', exact: { use, box }, amount: s.amount === undefined ? 0.5 : s.amount as number, path: cornersOf(box).map((p) => ({ ...p, press: 1 })),
    pen: 'fine', drawn: null, area: true, thing: [], not: [], hold: 'none', size: 0, soft: 0, hair: 0, color: [0, 0, 0], natural: null, even: false, keep: null, lightFrom: null, from: null, to: [], grow: null, taper: [0, 0], corners: true,
  };
}

/** A plan as the photo needs it, or a sentence that says what to change. */
export function readHandPlan(value: unknown, photo: Size): { readonly plan: HandPlan } | { readonly wrong: string } {
  const outer = readExactDataRecord(value, { required: ['strokes'], optional: ['seen'] });
  if (!outer) return { wrong: 'Send an object with "strokes", and "seen" when the points belong to a close-up.' };
  const whole: HandSeen = { box: [0, 0, photo.width, photo.height], size: [photo.width, photo.height] }, given = outer.seen === undefined ? whole : parseHandSeen(outer.seen);
  if (!given) return { wrong: SEEN };
  const list = readDenseDataArray(outer.strokes, HAND_LIMITS.strokes);
  if (!list?.length) return { wrong: `Send 1 to ${HAND_LIMITS.strokes} strokes.` };
  const strokes: HandStroke[] = [];
  let points = 0;
  for (const [index, raw] of list.entries()) {
    const wrong = (what: string) => ({ wrong: `Stroke ${index + 1}: ${what}` });
    const s = readExactDataRecord(raw, { required: ['tool'], optional: FIELDS });
    if (!s) return wrong(`needs "tool"; it may have ${FIELDS.join(', ')} and nothing else.`);
    const seen = s.seen === undefined ? given : parseHandSeen(s.seen);
    if (!seen) return wrong(SEEN);
    const { box, size: shown } = seen, scale = box[2] / shown[0], maxScale = Math.max(scale, box[3] / shown[1]), seenScale = Math.max(scale, Math.max(box[2], box[3]) / SEEN_AT_MOST), place = (raw: unknown) => placed(raw, seen);
    const tool = HAND_TOOLS.find((name) => name === s.tool);
    if (!tool) return wrong(`"tool" is one of ${HAND_TOOLS.join(', ')}.`);
    if (tool === 'exact') {
      const read = readExactStroke(s, seen, photo);
      if (typeof read === 'string') return wrong(read);
      strokes.push({ ...read, scale: seenScale, unit: scale, longSide: Math.max(photo.width, photo.height), given: FIELDS.filter((field) => s[field] !== undefined) });
      continue;
    }
    if (s.use !== undefined || s.box !== undefined) return wrong('"use" and "box" are for exact.');
    const touches = (raw: unknown) => (raw === undefined ? [] : readDenseDataArray(raw, MOST_TOUCHES)?.map(place) ?? [null]), thing = touches(s.thing), not = touches(s.not);
    if (thing.includes(null) || not.includes(null)) return wrong(`"thing" and "not" are lists of up to ${MOST_TOUCHES} points [x, y]: on the thing, and on what stays as it is.`);
    const path = s.path === undefined ? [] : readDenseDataArray(s.path, HAND_LIMITS.points)?.map(place), part = s.part, whole = path?.length === 0 && (thing.length > 0 || part !== undefined);
    if (part !== undefined && (!isNumber(part, 1, MOST_PARTS) || !Number.isInteger(part) || s.path !== undefined || thing.length + not.length)) return wrong(`"part" is one number of the photo's map, 1 to ${MOST_PARTS}, in place of "path", "thing" and "not".`);
    if (!path || (!path.length && !whole)) return wrong(`needs "path", a list of 1 to ${HAND_LIMITS.points} points [x, y], "thing" for all of a thing, or "part" for a number of the photo's map.`);
    if (path.includes(null)) return wrong(`point ${path.indexOf(null) + 1} is not [x, y] in the picture (${shown[0]} by ${shown[1]}). A third number, 0 to 1, thins the brush there.`);
    points += path.length;
    if (points > HAND_LIMITS.allPoints) return { wrong: `All strokes together may have ${HAND_LIMITS.allPoints} points.` };
    for (const name of ['area', 'even', 'corners'] as const) if (s[name] !== undefined && typeof s[name] !== 'boolean') return wrong(`"${name}" is true or false.`);
    if (s.hold !== undefined && s.hold !== 'edge' && s.hold !== 'line' && s.hold !== 'none') return wrong('"hold" is "edge", "line" or "none".');
    const drawn = s.write !== undefined ? 'write' as const : s.sign !== undefined ? 'sign' as const : null, area = (whole || s.area === true) && !drawn, light = LIGHT.has(tool);
    if ((drawn || s.pen !== undefined) && !DRAWS.has(tool)) return wrong(`"pen", "write" and "sign" are for ${[...DRAWS].join(', ')}.`);
    const pen = s.pen === undefined ? 'fine' : HAND_PENS.find((name) => name === s.pen), hand = s.hand === undefined ? 'friendly' : HANDWRITINGS.find((name) => name === s.hand);
    if (!pen) return wrong(`"pen" is one of ${HAND_PENS.join(', ')}.`);
    if (!hand) return wrong(`"hand" is one of ${HANDWRITINGS.join(', ')}.`);
    if (drawn === 'write') {
      if (typeof s.write !== 'string' || !s.write.trim() || s.write.length > HAND_LIMITS.letters) return wrong(`"write" is one line of 1 to ${HAND_LIMITS.letters} letters.`);
      const missing = missingLetters(s.write, hand);
      if (missing.length) return wrong(`this hand cannot write ${missing.slice(0, 8).join(' ')}, only Latin letters, digits and the usual signs.`);
      if (path.length < 2 && s.size === undefined) return wrong('"write" needs the line it stands on, from its first to its last point, or one point and "size", the height of a capital.');
    }
    const sign = drawn === 'sign' ? HAND_SIGNS.find((name) => name === s.sign) : undefined;
    if (drawn === 'sign' && !sign) return wrong(`"sign" is one of ${HAND_SIGNS.join(', ')}.`);
    if (sign && path.length < 2) return wrong('"sign" needs two points: where an arrow or an underline begins and ends, or two opposite corners of the box around everything else.');
    if (whole && (drawn || s.even === true || !WHOLE.has(tool))) return wrong(`needs "path". All of a thing, without one, is for ${[...WHOLE].join(', ')}, and not with "even".`);
    if (tool === 'push' && thing.length + not.length) return wrong('push goes without "thing" and "not".');
    if (s.hair !== undefined && (!isNumber(s.hair, 1, 400) || drawn || !(area || thing.length + not.length))) return wrong('"hair" is how far single hairs stand out, 1 to 400 pixels of the picture, of an outline or of what "thing" and "not" touch.');
    if (area && tool === 'smudge') return wrong('"smudge" drags along a path and cannot take "area".');
    if (tool === 'level' && !area) return wrong('"level" evens out a place inside an outline: give "area": true.');
    if (area && !whole && path.length < 3) return wrong('an area needs at least 3 points.');
    const to = s.to === undefined ? [] : readDenseDataArray(s.to, HAND_LIMITS.points)?.map(place) ?? [null], grow = s.grow === undefined ? null : readDenseDataArray(s.grow, 2);
    if (tool === 'push') {
      if (path.length < 2) return wrong('"path" is the edge as it lies now, at least 2 points.');
      if (s.grow !== undefined && !(area && grow?.length === 2 && grow.every((v) => isNumber(v, 0.3, 3)))) return wrong('"grow" is [wide, high], each 0.3 to 3, 1 being as it is; it needs the whole outline and "area": true.');
      if (!grow && (to.includes(null) || (to.length !== path.length && to.length !== 2))) return wrong(`needs "to", where the edge belongs: ${path.length} points, one for each point of the path, or 2 points for the straight line between them. Or "grow" with "area": true.`);
    } else if (s.to !== undefined || s.grow !== undefined) return wrong('"to" and "grow" are for push.');
    const lightFrom = HAND_LIGHTS.find((name) => name === s.lightFrom);
    if (s.lightFrom !== undefined && (!lightFrom || tool !== 'darken' || path.length < 2 || area || drawn || thing.length + not.length || s.even === true || (s.keep !== undefined && s.keep !== 'shadow'))) return wrong(`"lightFrom" is one of ${HAND_LIGHTS.join(', ')}, for darken: it lays a shadow under a thing. "path" is then only the line where the thing rests on the ground, from its left end to its right end.`);
    if (s.size !== undefined && !(isNumber(s.size, 0.5, 4000) && s.size * maxScale <= 4000)) return wrong('"size" is the width of the brush in pixels of the picture (at most 4000 on the photo).');
    if (s.size === undefined && !area && !drawn && (NEEDS_SIZE.has(tool) || (light && path.length > 0 && !lightFrom))) return wrong('needs "size", the width of the brush in pixels of the picture.');
    if (s.soft !== undefined && !(isNumber(s.soft, 0, 2000) && s.soft * maxScale <= 2000)) return wrong('"soft" is the number of pixels over which the work fades out at its rim (at most 2000 on the photo).');
    if (s.amount !== undefined && !(light ? isNumber(s.amount, 0.02, 3) : isNumber(s.amount, 0.02, 1))) return wrong(light ? '"amount" is in stops, 0.02 to 3.' : '"amount" is 0.02 to 1.');
    if (light && s.amount === undefined && s.even !== true && !lightFrom && s.keep !== 'white') return wrong('needs "amount" in stops, or "even": true to stop by itself once it matches.');
    const color = typeof s.color === 'string' ? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s.color) : null;
    const around = tool === 'tint' && s.even === true;
    if (around && (!area || whole || drawn || s.natural !== undefined || s.color !== undefined || thing.length + not.length)) return wrong('"even": true with tint takes the color from all around a gray place: "area": true and a "path" around it, without "color", "natural", "thing" or "not".');
    if ((s.color !== undefined || tool === 'paint' || (tool === 'tint' && !around)) && !color) return wrong('"color" is written "#rrggbb".');
    const natural = s.natural === undefined ? null : HAND_NATURALS.find((name) => name === s.natural);
    if (s.natural !== undefined && tool !== 'tint') return wrong('"natural" is for tint.');
    if (s.natural !== undefined && !natural) return wrong(`"natural" is one of ${HAND_NATURALS.join(', ')}.`);
    if (s.keep !== undefined && !(s.keep === 'white' && tool === 'darken' && s.even !== true) && !(s.keep === 'shadow' && tool === 'darken' && lightFrom !== undefined) && !(s.keep === 'light' && tool === 'tint' && !drawn && s.natural === undefined)) return wrong('"keep" is "white" for darken without "even", "shadow" for darken with "lightFrom", or "light" for tint, where color is gone.');
    const from = s.from === undefined ? null : placed(s.from, seen, false);
    if ((s.from !== undefined && !from) || (tool === 'clone' && !from)) return wrong('"from" is the point that the first point of the path copies.');
    const taper = s.taper === undefined ? [0, 0] : readDenseDataArray(s.taper, 2);
    if (taper?.length !== 2 || !taper.every((v) => isNumber(v, 0, 1))) return wrong('"taper" is [start, end], each 0 to 1.');
    const asked = s.size === undefined ? 0 : (s.size as number) * scale, rough = path as HandPathPoint[];
    const own = drawn === 'write' ? writtenPath((s.write as string).trim(), hand, rough, asked) : sign ? signPath(sign, rough, asked) : null;
    const goal = grow ? grown(rough, grow as [number, number]) : to as HandPoint[], size = own ? own.pen * (sign && asked ? 1 : WIDER[pen]) : tool === 'push' ? reachOf(rough, goal, asked, seenScale) : asked;
    strokes.push({
      tool, area, ...(whole && part !== undefined ? { part: part as number } : {}), thing: thing as HandPoint[], not: not as HandPoint[], pen, drawn, path: own ? own.path.map((p) => ({ ...p, press: p.press ?? 1 })) : rough,
      hold: own || whole ? 'none' : s.hold ?? (tool === 'push' || lightFrom ? 'edge' : tool === 'heal' && !area && path.length > 1 ? 'line' : 'none'), size, to: goal, grow: grow as [number, number] | null,
      // What is drawn has a clean rim; light and blur fade out.
      soft: s.soft !== undefined ? (s.soft as number) * scale : tool === 'paint' || own || whole ? 0 : tool === 'level' ? 24 * scale : light || tool === 'blur' ? size * 0.4 : Math.min(size * 0.15, 3 * scale),
      hair: s.hair === undefined ? 0 : s.hair as number * scale,
      amount: s.amount === undefined ? lightFrom ? 1.9 : s.keep === 'white' ? 1.5 : tool === 'level' ? 0.6 : 1 : s.amount as number,
      color: color ? [parseInt(color[1]!, 16), parseInt(color[2]!, 16), parseInt(color[3]!, 16)] : [0, 0, 0],
      natural: natural ?? null,
      even: s.even === true && !own, keep: s.keep === 'white' || s.keep === 'light' || s.keep === 'shadow' ? s.keep : null, lightFrom: lightFrom ?? null, from, taper: own ? [0, 0] : [taper[0] as number, taper[1] as number], corners: own !== null || s.corners === true, scale: seenScale, unit: scale, longSide: Math.max(photo.width, photo.height),
      given: FIELDS.filter((field) => s[field] !== undefined),
    });
  }
  if (strokes.some((s) => s.tool === 'select') && !strokes.every((s) => s.tool === 'select')) return { wrong: '"select" strokes make a plan of their own.' };
  return { plan: { strokes } };
}

/** What a stroke may say besides its tool and its path. */
export type HandField = (typeof FIELDS)[number];
