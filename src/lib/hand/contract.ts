import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import type { HandPoint } from './snapPath';

/**
 * What a program may ask the app's hand to do. An AI looks at a picture, points at places in it and says what should
 * happen there. The app does the fine work: it feels for the exact edge or line, moves the real brush at full size and
 * measures what came of it. The list is closed: whatever is not named here is refused, in words the program can act on.
 */
export const HAND_TOOLS = ['paint', 'tint', 'lighten', 'darken', 'heal', 'clone', 'blur', 'sharpen', 'smudge'] as const;
export type HandTool = (typeof HAND_TOOLS)[number];

export const HAND_LIMITS = { strokes: 64, points: 400, allPoints: 4000 } as const;

/** One point of a stroke; `press` thins the brush there, 1 is its full width. */
export interface HandPathPoint extends HandPoint { readonly press: number }

/** One stroke in pixels of the photo, checked. */
export interface HandStroke {
  readonly tool: HandTool;
  readonly path: readonly HandPathPoint[];
  /** The path is an outline, and the work is done inside it. */
  readonly area: boolean;
  /** Move the path onto the nearest edge, or onto the nearest thin line, before starting. */
  readonly hold: 'edge' | 'line' | 'none';
  /** Width of the brush. */
  readonly size: number;
  /** Over how many pixels the work fades out at its rim. */
  readonly soft: number;
  /** Lighten and darken: stops, or with `even` the part of what was measured, 1 being all of it. Everything else: 0 to 1. */
  readonly amount: number;
  readonly color: readonly [number, number, number];
  /** Lighten and darken: measure across the rim how much light is missing, or too much, and give exactly that back. */
  readonly even: boolean;
  /** Clone: what the first point of the path copies. */
  readonly from: HandPoint | null;
  /** Share of the path over which the stroke grows from nothing, and over which it thins out again. */
  readonly taper: readonly [number, number];
  /** Straight lines from point to point instead of one smooth curve. */
  readonly corners: boolean;
  /** Photo pixels for each pixel of the picture this stroke's points were given in. */
  readonly scale: number;
  /** The longer side of the whole photo: how far Blur and Sharpen reach goes by it, also where only a part of it is read. */
  readonly longSide: number;
}

export interface HandPlan { readonly strokes: readonly HandStroke[] }

interface Size { readonly width: number; readonly height: number }

const FIELDS = ['seen', 'area', 'hold', 'size', 'soft', 'amount', 'color', 'even', 'from', 'taper', 'corners'] as const;
const NEEDS_SIZE: ReadonlySet<HandTool> = new Set(['paint', 'tint', 'clone', 'blur', 'sharpen', 'smudge']);
const LIGHT: ReadonlySet<HandTool> = new Set(['lighten', 'darken']);
const isNumber = (value: unknown, least: number, most: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= least && value <= most;

/** The picture a program was shown: which part of the photo, and how large. */
interface Seen { readonly box: readonly [number, number, number, number]; readonly size: readonly [number, number] }
const SEEN = '"seen" is {"box": [x, y, width, height] in the photo, "size": [width, height] of the picture you were shown}.';

function readSeen(raw: unknown): Seen | null {
  const seen = readExactDataRecord(raw, { required: ['box', 'size'] }), b = seen && readDenseDataArray(seen.box, 4), s = seen && readDenseDataArray(seen.size, 2);
  if (!b || !s || b.length !== 4 || s.length !== 2 || !b.every((v) => isNumber(v, 0, 65_535)) || !s.every((v) => isNumber(v, 1, 16_384))) return null;
  const [x, y, w, h] = b as number[], [width, height] = s as number[];
  return w! >= 1 && h! >= 1 ? { box: [x!, y!, w!, h!], size: [width!, height!] } : null;
}

/** A line may run out of the picture and an outline around its border, by half the picture at most: further off, the point belongs to another picture. */
function placed(raw: unknown, { box, size }: Seen, allowPress = true): HandPathPoint | null {
  const p = readDenseDataArray(raw, allowPress ? 3 : 2);
  if (!p || p.length < 2 || (!allowPress && p.length !== 2) || !isNumber(p[0], -size[0] / 2, size[0] * 1.5) || !isNumber(p[1], -size[1] / 2, size[1] * 1.5) || (p.length === 3 && !isNumber(p[2], 0, 1))) return null;
  return { x: box[0] + p[0] * box[2] / size[0], y: box[1] + p[1] * box[3] / size[1], press: p.length === 3 ? p[2] as number : 1 };
}

/** A plan as the photo needs it, or a sentence that says what to change. */
export function readHandPlan(value: unknown, photo: Size): { readonly plan: HandPlan } | { readonly wrong: string } {
  const outer = readExactDataRecord(value, { required: ['strokes'], optional: ['seen'] });
  if (!outer) return { wrong: 'Send an object with "strokes", and "seen" when the points belong to a close-up.' };
  const whole: Seen = { box: [0, 0, photo.width, photo.height], size: [photo.width, photo.height] }, given = outer.seen === undefined ? whole : readSeen(outer.seen);
  if (!given) return { wrong: SEEN };
  const list = readDenseDataArray(outer.strokes, HAND_LIMITS.strokes);
  if (!list?.length) return { wrong: `Send 1 to ${HAND_LIMITS.strokes} strokes.` };
  const strokes: HandStroke[] = [];
  let points = 0;
  for (const [index, raw] of list.entries()) {
    const wrong = (what: string) => ({ wrong: `Stroke ${index + 1}: ${what}` });
    const s = readExactDataRecord(raw, { required: ['tool', 'path'], optional: FIELDS });
    if (!s) return wrong(`needs "tool" and "path"; it may have ${FIELDS.join(', ')} and nothing else.`);
    const seen = s.seen === undefined ? given : readSeen(s.seen);
    if (!seen) return wrong(SEEN);
    const { box, size: shown } = seen, scale = box[2] / shown[0], maxScale = Math.max(scale, box[3] / shown[1]), place = (raw: unknown) => placed(raw, seen);
    const tool = HAND_TOOLS.find((name) => name === s.tool);
    if (!tool) return wrong(`"tool" is one of ${HAND_TOOLS.join(', ')}.`);
    const path = readDenseDataArray(s.path, HAND_LIMITS.points)?.map(place);
    if (!path?.length) return wrong(`"path" is a list of 1 to ${HAND_LIMITS.points} points [x, y].`);
    if (path.includes(null)) return wrong(`point ${path.indexOf(null) + 1} is not [x, y] in the picture (${shown[0]} by ${shown[1]}). A third number, 0 to 1, thins the brush there.`);
    points += path.length;
    if (points > HAND_LIMITS.allPoints) return { wrong: `All strokes together may have ${HAND_LIMITS.allPoints} points.` };
    for (const name of ['area', 'even', 'corners'] as const) if (s[name] !== undefined && typeof s[name] !== 'boolean') return wrong(`"${name}" is true or false.`);
    if (s.hold !== undefined && s.hold !== 'edge' && s.hold !== 'line' && s.hold !== 'none') return wrong('"hold" is "edge", "line" or "none".');
    const area = s.area === true, light = LIGHT.has(tool);
    if (area && tool === 'smudge') return wrong('"smudge" drags along a path and cannot take "area".');
    if (area && path.length < 3) return wrong('an area needs at least 3 points.');
    const size = s.size === undefined ? 0 : s.size as number;
    if (s.size !== undefined && (!isNumber(s.size, 0.5, 4000) || size * maxScale > 4000)) return wrong('"size" is the width of the brush in pixels of the picture (at most 4000 on the photo).');
    if (s.size === undefined && !area && (NEEDS_SIZE.has(tool) || (light && path.length > 0))) return wrong('needs "size", the width of the brush in pixels of the picture.');
    const rawSoft = s.soft === undefined ? (light || tool === 'blur' ? size * 0.4 : Math.min(size * 0.15, 3)) : s.soft as number;
    if (s.soft !== undefined && (!isNumber(s.soft, 0, 2000) || rawSoft * maxScale > 2000)) return wrong('"soft" is the number of pixels over which the work fades out at its rim (at most 2000 on the photo).');
    if (s.amount !== undefined && !(light ? isNumber(s.amount, 0.02, 3) : isNumber(s.amount, 0.02, 1))) return wrong(light ? '"amount" is in stops, 0.02 to 3.' : '"amount" is 0.02 to 1.');
    if (light && s.amount === undefined && s.even !== true) return wrong('needs "amount" in stops, or "even": true to stop by itself once it matches.');
    const color = typeof s.color === 'string' ? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s.color) : null;
    if ((s.color !== undefined || tool === 'paint' || tool === 'tint') && !color) return wrong('"color" is written "#rrggbb".');
    const from = s.from === undefined ? null : placed(s.from, seen, false);
    if ((s.from !== undefined && !from) || (tool === 'clone' && !from)) return wrong('"from" is the point that the first point of the path copies.');
    const taper = s.taper === undefined ? [0, 0] : readDenseDataArray(s.taper, 2);
    if (taper?.length !== 2 || !taper.every((v) => isNumber(v, 0, 1))) return wrong('"taper" is [start, end], each 0 to 1.');
    strokes.push({
      tool, area, path: path as HandPathPoint[],
      hold: s.hold ?? (tool === 'heal' && !area && path.length > 1 ? 'line' : 'none'),
      size: size * scale,
      soft: rawSoft * scale,
      amount: s.amount === undefined ? 1 : s.amount as number,
      color: color ? [parseInt(color[1]!, 16), parseInt(color[2]!, 16), parseInt(color[3]!, 16)] : [0, 0, 0],
      even: s.even === true, from, taper: [taper[0] as number, taper[1] as number], corners: s.corners === true, scale, longSide: Math.max(photo.width, photo.height),
    });
  }
  return { plan: { strokes } };
}

/** What a stroke may say besides its tool and its path. */
export type HandField = (typeof FIELDS)[number];
