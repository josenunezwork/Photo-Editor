/** What code knows of one photo of a project before anybody is asked: its ground and light, its thing, what is written, how sharp it is. Free, from a small copy and a mask that is found ahead. */
import { isTextPhoto } from '@/lib/automation/agent/creativePartner/photoSet/consistencyMeasurement';
import { regions } from '@/lib/automation/agent/creativePartner/regions/paperOfPhoto';
import { cut, scaled } from '@/lib/automation/askChain/picture';
import type { Pixels, Size } from '@/lib/automation/askChain/types';
import { luma, measureSetPhoto } from '@/lib/automation/askSet/measure';
import type { Rgb, SetFacts } from '@/lib/automation/askSet/types';
import { rimColor } from '@/lib/automation/askSet/unlike';
import { colorsIn } from '@/lib/automation/programBox/kit/colorsIn';
import { smallCopyOf, type SmallCopy } from '@/lib/automation/programBox/kit/doubles';

/** `even`: one color. `soft`: it runs from light to dark. `busy`: things, cloth, wood, a room. */
export type GroundKind = 'even' | 'soft' | 'busy';
export interface ThingGist {
  /** Of the photo, 0 to 1. */
  readonly share: number;
  /** Width by height. */
  readonly shape: number;
  /** Large parts that hang together: 1 for one thing. */
  readonly pieces: number;
  /** Around the largest of these parts, in shares of the photo: a mug without the spoon beside it. */
  readonly main: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
  /** It goes on beyond the photo there. */
  readonly beyond: readonly ('left' | 'top' | 'right' | 'bottom')[];
  readonly colors: readonly { readonly name: string; readonly color: string; readonly share: number }[];
  /** 0 to 255, the middle of it, and how far that is from the ground: near 0 is pale on pale or dark on dark. */
  readonly light: number;
  readonly apart: number;
  /** Of what the mask holds, the share it is not sure of: hair, glass, a clear stand. */
  readonly unsure: number;
}
export interface PhotoGist extends Size {
  readonly name: string;
  readonly facts: SetFacts | null;
  readonly ground: { readonly kind: GroundKind; readonly color: Rgb; /** The share of it that is no plain ground. */ readonly rough: number; /** The photo is one color all around its edge, and yet much stands in it that the mask does not hold. */ readonly isMissed: boolean } | null;
  readonly thing: ThingGist | null;
  /** Mostly writing or a drawn page: a screenshot, a label sheet, an advert. */
  readonly isWritten: boolean;
  /** Its strongest edges: about 0.6 and more is sharp, under 0.35 soft. */
  readonly sharp: number;
  /** All of the photo, 0 to 255. */
  readonly light: number;
  readonly copy: SmallCopy;
}

const EDGE = 480, SOLID = 128, FEW = 0.002;
/** A neighbor this many steps on that differs by more than STEP is no plain ground. */
const NEAR = 3, STEP = 6, BUSY = 0.12, ROUGH = 0.03, MISSED = 0.05;
/** A part of a thing is one of several from this share of the largest on. */
const PART = 0.12;

/** How steep the strongest edges are: the step over two pixels against the step over eight. On the photo as it is, where a small copy hides a blur. */
export function sharpnessOf(photo: Pixels): number {
  const wide = Math.min(photo.width, 1400), high = Math.min(photo.height, 1400), left = (photo.width - wide) >> 1, top = (photo.height - high) >> 1, part = cut(photo, { left, top, right: left + wide, bottom: top + high }), { data } = part, light = new Float32Array(wide * high);
  for (let p = 0; p < light.length; p += 1) light[p] = luma([data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!]);
  const steep: { readonly far: number; readonly near: number }[] = [];
  const add = (p: number, step: number): void => { const far = Math.abs(light[p + step * 4]! - light[p - step * 4]!); if (far >= 24) steep.push({ far, near: Math.abs(light[p + step]! - light[p - step]!) }); };
  for (let y = 4; y < high - 4; y += 3) for (let x = 4; x < wide - 4; x += 3) { const p = y * wide + x; add(p, 1); add(p, wide); }
  if (steep.length < 60) return 1;
  // Of the strongest tenth the steepest quarter: a photo with a blurred background is sharp where its thing is.
  const strong = steep.sort((a, b) => b.far - a.far).slice(0, Math.max(60, Math.ceil(steep.length / 10))).map(({ far, near }) => near / far).sort((a, b) => b - a);
  return Math.min(1, strong[strong.length >> 2]!);
}

function groundOf(small: Pixels, cover: Uint8Array, facts: SetFacts | null): PhotoGist['ground'] {
  if (!facts) return null;
  const { data, height, width } = small, rim = rimColor(small);
  const lit = (p: number): number => luma([data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!]), isGround = (p: number): boolean => cover[p]! < 25;
  let all = 0, rough = 0;
  for (let y = 0; y < height - NEAR; y += 2) for (let x = 0; x < width - NEAR; x += 2) {
    const p = y * width + x, right = p + NEAR, down = p + NEAR * width;
    if (!isGround(p) || !isGround(right) || !isGround(down)) continue;
    all += 1;
    if (Math.abs(lit(p) - lit(right)) > STEP || Math.abs(lit(p) - lit(down)) > STEP) rough += 1;
  }
  // One color all around: what is rough inside it is a thing, or a part of one, that the mask let go.
  const share = all ? rough / all : 0, isPlain = rim !== null && Math.max(...rim.map((v, c) => Math.abs(v - facts.ground[c]!))) < 12, isMissed = isPlain && share > MISSED;
  return { kind: isPlain ? (facts.isEven || isMissed ? 'even' : 'soft') : share > BUSY ? 'busy' : facts.isEven && share < ROUGH ? 'even' : 'soft', color: facts.ground, rough: share, isMissed };
}

function thingOf(small: Pixels, cover: Uint8Array, facts: SetFacts | null): ThingGist | null {
  const { data, height, width } = small, own = new Uint8ClampedArray(data.length), lights: number[] = [];
  let solid = 0, unsure = 0;
  for (let p = 0; p < cover.length; p += 1) {
    if (cover[p]! >= SOLID) { solid += 1; own.set(data.subarray(p * 4, p * 4 + 3), p * 4); own[p * 4 + 3] = 255; if (p % 3 === 0) lights.push(luma([data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!])); }
    if (cover[p]! > 40 && cover[p]! < 215) unsure += 1;
  }
  if (solid < cover.length * FEW) return null;
  const parts = regions((p) => cover[p]! >= SOLID, cover.keys(), width, cover.length).sort((a, b) => b.length - a.length), most = parts[0]!.length, at = facts?.box, rim = 0.006;
  const light = lights.sort((a, b) => a - b)[lights.length >> 1]!, main = { left: width, top: height, right: 0, bottom: 0 };
  for (const p of parts[0]!) { const x = p % width, y = Math.floor(p / width); main.left = Math.min(main.left, x); main.top = Math.min(main.top, y); main.right = Math.max(main.right, x + 1); main.bottom = Math.max(main.bottom, y + 1); }
  return {
    main: { left: main.left / width, top: main.top / height, right: main.right / width, bottom: main.bottom / height },
    share: solid / cover.length, shape: at ? ((at.right - at.left) * width) / ((at.bottom - at.top) * height) : width / height, pieces: parts.filter(({ length }) => length >= most * PART).length,
    beyond: at ? [...(at.left <= rim ? ['left' as const] : []), ...(at.top <= rim ? ['top' as const] : []), ...(at.right >= 1 - rim ? ['right' as const] : []), ...(at.bottom >= 1 - rim ? ['bottom' as const] : [])] : [],
    colors: colorsIn({ width, height, data: own, left: 0, top: 0 }).colors.slice(0, 3).map(({ color, name, share }) => ({ color, name, share })),
    light, apart: facts ? Math.abs(light - luma(facts.ground)) : 0, unsure: unsure / solid,
  };
}

/** `coverOf` gives the mask of the thing in the size it is asked for; null where nothing was found or no finder is there. */
export function gistOf(name: string, photo: Pixels, coverOf: ((size: Size) => Uint8Array) | null): PhotoGist {
  const small = scaled(photo, EDGE), cover = coverOf?.(small) ?? new Uint8Array(small.width * small.height), facts = measureSetPhoto(small, cover), look = scaled(small, 320);
  let sum = 0;
  for (let p = 0; p < small.data.length; p += 16) sum += luma([small.data[p]!, small.data[p + 1]!, small.data[p + 2]!]);
  return {
    name, width: photo.width, height: photo.height, facts, ground: groundOf(small, cover, facts), thing: thingOf(small, cover, facts),
    isWritten: isTextPhoto({ width: look.width, height: look.height, data: new Uint8Array(look.data) }), sharp: sharpnessOf(photo), light: sum / (small.data.length / 16),
    copy: smallCopyOf(name, { ...small, left: 0, top: 0 }),
  };
}
