/**
 * Many photos as one value: what code knows of each, what is usual among them and which stand out, and verbs that hand out what they would do, for a
 * host to carry out photo by photo. It is a list like any other, and `slice`, `filter` and `concat` give a set again.
 *
 * What the app itself reckons of a set stands a layer above the kit (askSet/measure.ts, projectGist/groups.ts, askSet/kit.ts), so nothing here may
 * import it, not even a type: whoever makes a set hands those answers in with its kit (`stepsOf`, `groupsOf`, `mostLarger`), and none of that maths
 * is written a second time here.
 */
import { groupsOf as byKey } from '@/lib/automation/programBox/manyNames';
import { unitOf, type CountedAs } from '@/lib/automation/programBox/seenUnit';
import { middleOf } from './byColor';
import type { OwnColor } from './colorsIn';
import { groupDoubles, smallCopyOf, type SmallCopy } from './doubles';
import type { Size } from './lineFront';
import { pixelsOf } from './lineGiven';
import { MOST_AT_ONCE } from './setPlan';
import { colorText, inHex, inRange, readColor, type Picture } from './pictures';
import { apart } from './tones';

/** So many of those in which a thing was found have to lie within what a person sees side by side: only then does one that lies further stand out, and only then have they a size in common. */
const AGREE = 0.75;
/** Steps of what a person just sees, from which one is called odd: at one step itself a mere hair would part the good from the odd. */
const CLEARLY = 2;
/** Of the width of its picture. A handle at one side moves the middle of a mug by up to a tenth, and the mug stands where the others stand. */
const BESIDE = 0.12;
/** Fewer have no odd one. */
const FEWEST = 4;
/** Nearer than this, as the kit tells colors apart (tones.ts), two grounds are one. */
const ONE_COLOR = 6;
/** A side that is so much longer than the other, as a logarithm, is seen; less is a pixel more or less. */
const SQUARE = 0.02;
/** A file is saved as one of these (`savePicture`, commands.ts). */
const FORMATS = ['jpg', 'png', 'webp', 'tif'] as const;

/** The facts in which a photo can stand out, each with the traits of `offIn` (askSet/measure.ts) that tell it. */
const SEEN_IN = { fills: ['size'], foot: ['foot'], box: ['middle'], ground: ['ground'], shadow: ['shadow', 'side'], tint: ['tint'] } as const satisfies Readonly<Record<string, readonly string[]>>;
export type SeenFact = keyof typeof SEEN_IN;
const SEEN_FACTS = Object.keys(SEEN_IN) as SeenFact[], traitsOf = (fact: SeenFact): readonly string[] => SEEN_IN[fact];

/** One photo of a set: a line, which says which file it is of. */
export interface PhotoOfSet { readonly name: string }
export interface NamedWhy { readonly name: string; readonly why: string }
/** A place as it was seen: left, top, right, bottom. */
export type SeenBox = readonly [left: number, top: number, right: number, bottom: number];
/** Of the photo, never of the thing: code does not know a ring from a mug. */
export type PhotoKind = 'plain' | 'soft' | 'scene' | 'writing' | 'nothing found';

/** What code knows of a photo without a cut: it never waits for one. Shares go from 0 to 1. */
export interface UncutFacts {
  readonly name: string;
  /** Of its file, in its own pixels. */ readonly width: number; readonly height: number;
  /** 0 black to 1 white, all of the photo. */ readonly brightness: number;
  /** About 0.6 and more is sharp, under 0.35 soft. */ readonly sharpness: number;
  /** The color at its rim, '#rrggbb'; null where that is not one color. */ readonly ground: string | null;
  /** Of its file in kB, where that is known. */ readonly weight?: number;
}
/** A row of a set's table: also what needs the mask of the thing, null where none was found. */
export interface PhotoFacts extends UncutFacts {
  readonly kind: PhotoKind;
  /** Around the thing, a place like any other. */ readonly box: SeenBox | null;
  /** Its share of the picture's width or height, whichever is larger; the share of the height at which it stands; how much darker the ground gets beside it. */
  readonly fills: number | null; readonly foot: number | null; readonly shadow: number | null;
  /** Of the thing, the largest first. */ readonly colors: readonly OwnColor[];
}

/** What `gistOf` (projectGist/facts.ts) gives, as far as a row is made of it. */
export interface GistOfPhoto {
  readonly name: string; readonly width: number; readonly height: number; readonly sharp: number; readonly light: number; readonly isWritten: boolean;
  readonly facts: { readonly box: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }; readonly foot: number; readonly size: number; readonly shadow: { readonly strength: number } } | null;
  readonly ground: { readonly kind: 'even' | 'soft' | 'busy' } | null;
  readonly thing: { readonly colors: readonly OwnColor[] } | null;
}
const KIND = { even: 'plain', soft: 'soft', busy: 'scene' } as const;
/** Units of a photo as it was seen for each of its own pixels. */
const seenBy = ({ height, width }: { readonly width: number; readonly height: number }, counted: CountedAs): number => 1 / unitOf({ width, height }, counted);

/** `rim`: the color at the edge of the photo, as `rimMiddle` (askSet/unlike.ts) reads it. The gist needs no mask for this much. */
export const uncutFactsOfGist = ({ height, light, name, sharp, width }: Pick<GistOfPhoto, 'name' | 'width' | 'height' | 'sharp' | 'light'>, rim: readonly number[]): UncutFacts => ({ name, width, height, brightness: light / 255, sharpness: sharp, ground: colorText(rim) });
export function factsOfGist(gist: GistOfPhoto, rim: readonly number[], counted: CountedAs = 3): PhotoFacts {
  const { facts, ground, height, isWritten, thing, width } = gist, across = width * seenBy(gist, counted), down = height * seenBy(gist, counted);
  return {
    ...uncutFactsOfGist(gist, rim), kind: isWritten ? 'writing' : !thing ? 'nothing found' : ground ? KIND[ground.kind] : 'scene',
    box: facts && [Math.round(facts.box.left * across), Math.round(facts.box.top * down), Math.round(facts.box.right * across), Math.round(facts.box.bottom * down)],
    fills: facts?.size ?? null, foot: facts?.foot ?? null, shadow: facts?.shadow.strength ?? null, colors: thing?.colors ?? [],
  };
}

/** What askSet/measure.ts says of some photos, in their order. */
export interface SetSteps {
  /** `usualOf` of those in which a thing was found; null where there is none. */
  readonly usual: { readonly size: number; readonly foot: number; readonly center: number; readonly middle: number; readonly ground: readonly number[]; readonly shadow: number; readonly line?: 'foot' | 'center' } | null;
  /** Null where nothing was found. `off`: of `offIn`, in steps that a person sees, over 1 it stands out. `words`: of `standsOut`, by its trait. */
  readonly each: readonly ({ readonly off: Readonly<Record<string, number>>; readonly isOddSize: boolean; readonly words: Readonly<Record<string, string>> } | null)[];
}
/** What `groupsOf` of projectGist/groups.ts says of some photos. */
export interface SetGrouped {
  readonly groups: readonly { readonly letter: string; readonly names: readonly string[]; readonly middle: string; readonly hardest: string; readonly hard: string; readonly words: string }[];
  readonly odd: readonly NamedWhy[];
}

export interface SetUsual {
  readonly count: number;
  /** The size most of them have. */ readonly width: number; readonly height: number;
  /** The middle of each. */ readonly brightness: number; readonly sharpness: number;
  /** As `usualOf` of the app has them; null where no thing was found in any. `center`: the height at which their middles lie. */
  readonly ground: string | null; readonly foot: number | null; readonly center: number | null; readonly shadow: number | null;
  /** Null also where they do not agree on a size: a pen is never as large as a jug, and the middle of both is the size of neither. */
  readonly fills: number | null;
  /** The line on which they agree more. */ readonly stands: 'foot' | 'center';
  /** For each fact the share of them that lies no further from the usual than a person sees side by side. */ readonly even: Readonly<Record<SeenFact, number>>;
}

/**
 * Only what is named gets the same: a value for all, `true` for what is usual in the set, null for each its own. Where nothing is named they are framed
 * alike: ground, size, share filled and the line they stand on, each as it is usual. `foot` or `center`: the line of their feet, or of their middles.
 * `light` changes the photos themselves, so it is never done unasked. `shadow` is that on the new ground: left out, it is the photo's own where the thing stays in its place, and else as strong as usual in the set.
 */
export interface SameHow { readonly ground?: string | true | null; readonly size?: Size | true | null; readonly fills?: number | true | null; readonly foot?: number | true | null; readonly center?: number | true | null; readonly light?: number | true | null; readonly shadow?: number | true | null }
/** What every photo of a set is brought to. Null: each keeps its own. */
export interface SameTarget {
  readonly ground: string | null; readonly size: readonly [width: number, height: number] | null; readonly fills: number | null;
  /** At most one of the two: the line of their feet, or of their middles. */ readonly foot: number | null; readonly center: number | null;
  readonly light: number | null; /** On a new ground. Null: as a new ground has it by itself. Left out where the things stay in their places: that of the photo, and where it cannot be taken along one as strong as usual. */ readonly shadow?: number | null;
}
export interface SamePlan { readonly target: SameTarget; /** Those it would make. */ readonly names: readonly string[]; /** Those it names and does not make. */ readonly alone: readonly NamedWhy[] }

type Limits = number | readonly [least: number, most: number];
type Pixels = readonly [width: number, height: number];
/** A number alone is the least, of `weight` the most. `colors`, `fonts`, `logo`: a brand, of which a photo can show its ground alone. */
export interface SetRules {
  readonly ground?: string | readonly string[]; readonly fills?: Limits; readonly size?: number | Pixels | readonly [least: Pixels, most: Pixels]; readonly sharpness?: Limits;
  /** In kB. */ readonly weight?: Limits; /** Free ground on every side, a share of the shorter one. */ readonly margin?: Limits;
  readonly colors?: readonly string[]; readonly fonts?: readonly string[]; readonly logo?: string;
}
/** `unchecked`: rules that no photo can be held against. */
export interface SetCheck { readonly pass: boolean; readonly fail: readonly NamedWhy[]; readonly unchecked?: readonly string[] }
export interface SheetHow { /** One for each, in its order. */ readonly labels?: readonly (string | number)[]; readonly columns?: number }
export interface SaveHow { readonly format?: (typeof FORMATS)[number]; /** No heavier than so many kB. */ readonly weight?: number; readonly name?: (row: PhotoFacts, n: number) => string }
export type EachWork<L> = (one: L, n: number, row: PhotoFacts) => unknown;

/** What a verb would do with some photos. `same`: known once they are measured. `each`: a function, or a recipe by its name. */
export type SetStage<L> =
  | { readonly verb: 'same'; readonly plan: Promise<SamePlan> }
  | { readonly verb: 'each'; readonly work: string | EachWork<L> }
  | { readonly verb: 'check'; readonly rules: SetRules }
  | { readonly verb: 'save'; readonly how: SaveHow };

/** What a set is made with. Each call is for the lines it names and for no others; `all` are in the order of the set. */
export interface PhotoSetKit<L> {
  /** Whether a verb of a set has changed this one: what is known of its photo is from before. */
  isChanged?(one: L): boolean;
  /** Whether it is only made when the program has ended: then nobody can hold it against a rule before. */
  isLater?(one: L): boolean;
  /** The name of one that has none of its own yet. */
  nameOf?(one: L): string;
  /** Tells the person something. */
  say?(words: string): void;
  /** How the places in its rows are counted (seenUnit.ts); 3 without a word. */
  readonly counted?: CountedAs;
  /** What needs no mask. It never waits for one. */
  uncutOf(one: L): Promise<UncutFacts>;
  /** It waits for the mask of the thing. Asked for all photos at once: it takes its own turns. */
  factsOf(one: L): Promise<PhotoFacts>;
  /** A small copy, to tell it from the others. */
  thumbOf(one: L): Promise<Picture>;
  stepsOf(all: readonly L[]): Promise<SetSteps>;
  groupsOf(all: readonly L[]): Promise<SetGrouped>;
  /** How strong a shadow is usual among all photos there are, where that is known: for a new ground of which nobody said it. */
  usualShadow?(): number | null;
  /** Enlarged more than so many times a photo is named and not made: `MOST_LARGER` of askSet/kit.ts. */
  readonly mostLarger: number;
  /** The stage goes to whoever carries it out, photo by photo. It gives the line of each as it will be then, and a later stage is planned on those. */
  plan(stage: SetStage<L>, all: readonly L[]): readonly L[];
  /** One picture of them all, as a line. */
  sheetOf(all: readonly L[], how: SheetHow): L;
}

/** The words of an options type, in the order they are told. One that is missing here does not compile, so none is refused that the type knows. */
const wordsOf = <T>(all: Readonly<Record<keyof T, true>>): string[] => Object.keys(all);
const shown = (value: unknown): string => (typeof value === 'function' ? 'a function' : typeof value === 'string' ? `'${value}'` : (JSON.stringify(value) ?? String(value))).slice(0, 80);
const told = (value: number): string => (Math.round(value * 100) / 100).toString();
/** What a call was given beside its photos: a word it does not know is refused, never left out in silence. */
function optionsIn(called: string, given: unknown, names: readonly string[], like: string): Readonly<Record<string, unknown>> {
  if (typeof given !== 'object' || given === null || Array.isArray(given)) throw new Error(`${called} takes {${names.join(', ')}}, like ${like}; not ${shown(given)}.`);
  const unknown = Object.keys(given).filter((name) => !names.includes(name));
  if (unknown.length) throw new Error(`${called} takes {${names.join(', ')}}, and not ${unknown.join(', ')}. Like ${like}.`);
  return given as Readonly<Record<string, unknown>>;
}

/** Where the thing lies, in shares of its picture. */
function sharesOf({ box, height, width }: Pick<PhotoFacts, 'box' | 'width' | 'height'>, counted: CountedAs): { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } | null {
  const across = width * seenBy({ width, height }, counted), down = height * seenBy({ width, height }, counted);
  return box && { left: box[0] / across, top: box[1] / down, right: box[2] / across, bottom: box[3] / down };
}
const middle = (values: readonly number[]): number => middleOf(Float64Array.from(values));
const sizeOfMost = (rows: readonly UncutFacts[]): Pixels => { const [first] = byKey(rows, ({ height, width }) => `${width.toString()} ${height.toString()}`)[0]![1]; return [first!.width, first!.height]; };

const NO_USUAL = 'A set without a photo has no usual.';
/** The answer of a kit, which has to be about these rows and no others. */
function stepsFor(rows: readonly PhotoFacts[], steps: SetSteps): SetSteps {
  if (steps.each.length !== rows.length) throw new Error(`The kit of this set told of ${steps.each.length.toString()} photos, and ${rows.length.toString()} were asked about.`);
  return steps;
}
/** The app's own usual, in the words of a row; beside it the size most of them have, and the middle of what needs no mask. */
export function usualOf(rows: readonly PhotoFacts[], steps: SetSteps, counted: CountedAs = 3): SetUsual {
  if (!rows.length) throw new Error(NO_USUAL);
  const [width, height] = sizeOfMost(rows), { usual } = stepsFor(rows, steps), found = steps.each.flatMap((one) => one ?? []), places = rows.flatMap((row) => { const at = sharesOf(row, counted); return at && row.foot !== null ? [{ foot: row.foot, center: (at.top + at.bottom) / 2 }] : []; });
  const far = (of: 'foot' | 'center'): number => (usual && places.length ? middle(places.map((one) => Math.abs(one[of] - usual[of]))) : 0);
  const even = Object.fromEntries(SEEN_FACTS.map((fact) => [fact, found.length ? found.filter(({ off }) => traitsOf(fact).every((trait) => off[trait]! <= 1)).length / found.length : 0])) as Record<SeenFact, number>;
  return {
    count: rows.length, width, height, brightness: middle(rows.map((row) => row.brightness)), sharpness: middle(rows.map((row) => row.sharpness)),
    ground: usual && colorText(usual.ground), foot: usual?.foot ?? null, center: usual?.center ?? null, shadow: usual?.shadow ?? null, fills: usual && even.fills >= AGREE ? usual.size : null,
    stands: far('center') < far('foot') ? 'center' : 'foot', even,
  };
}

const factsSeen = (what: unknown): readonly SeenFact[] => {
  if (what === undefined) return SEEN_FACTS;
  if (!SEEN_FACTS.includes(what as SeenFact)) throw new Error(`odd looks at ${SEEN_FACTS.join(', ')}, or at all of them without a word: those have a step that a person sees side by side. Not at ${shown(what)}.`);
  return [what as SeenFact];
};
/**
 * Those that stand out: off by twice what a person just sees side by side, where three in four are not off at all: one that is a hair further than they are is no odd one. So a set that is tight has no odd
 * one by rounding, and a loose one, pens and jugs, has no odd size. The size itself is judged by the app (`isOddSize`).
 */
export function oddOf(rows: readonly PhotoFacts[], steps: SetSteps, what?: SeenFact, counted: CountedAs = 3): (NamedWhy & { readonly n: number })[] {
  const facts = factsSeen(what), { usual } = stepsFor(rows, steps), found = steps.each.flatMap((one, n) => (one ? [{ ...one, n }] : []));
  if (!usual || found.length < FEWEST) return [];
  // Where other things are around it no shadow was read, and such a photo agrees with none.
  const tells = (trait: string, n: number): boolean => !((trait === 'shadow' || trait === 'side') && rows[n]!.kind === 'scene');
  const isAgreed = (trait: string): boolean => { const telling = found.filter(({ n }) => tells(trait, n)); return telling.length >= FEWEST && telling.filter(({ off }) => off[trait]! <= 1).length >= telling.length * AGREE; };
  const numbers = (fact: SeenFact, trait: string, row: PhotoFacts): string => {
    const at = sharesOf(row, counted), [own, of] = fact === 'fills' ? [`it fills ${told(row.fills!)} of its picture`, told(usual.size)] : fact === 'foot' ? (usual.line === 'center' && at ? [`at ${told((at.top + at.bottom) / 2)} of the height`, told(usual.center)] : [`its foot at ${told(row.foot!)} of the height`, told(usual.foot)])
      : fact === 'box' && at ? [`its middle at ${told((at.left + at.right) / 2)} of the width`, told(usual.middle)] : fact === 'ground' && row.ground !== null ? [row.ground, colorText(usual.ground)] : trait === 'shadow' && row.shadow !== null ? [told(row.shadow), told(usual.shadow)] : ['', ''];
    return own ? ` (${own}, and ${of} is usual)` : '';
  };
  const isHardlyBeside = (row: PhotoFacts): boolean => { const at = sharesOf(row, counted); return at !== null && Math.abs((at.left + at.right) / 2 - usual.middle) < BESIDE; };
  return found.flatMap(({ isOddSize, n, off, words }) => {
    const row = rows[n]!, parts = facts.flatMap((fact) => traitsOf(fact).flatMap((trait) => ((trait === 'size' ? isOddSize : isAgreed(trait) && tells(trait, n) && off[trait]! >= CLEARLY && !(trait === 'middle' && isHardlyBeside(row))) ? [`${words[trait] ?? `another ${fact} than the others`}${numbers(fact, trait, row)}`] : [])));
    // By itself the side of the shadow is only where the lamp stood: no fault, unless somebody asks for the shadows.
    return parts.length && (what !== undefined || parts.some((part) => part !== words.side)) ? [{ n, name: row.name, why: `“${row.name}” stands out: ${parts.join('; ')}.` }] : [];
  });
}

const GROUPS_LIKE = "'kind', 'ground', 'shape' (upright, wide, square) or a function of a row that gives a key, like (row) => row.width >= 2000; without one, the groups that need the same work";
/** The group of those whose ground is not one color. */
const MANY_COLORS = 'many colors';
export type GroupBy<R> = 'kind' | 'ground' | 'shape' | ((row: R, n: number) => unknown);
function keyBy<R extends UncutFacts>(by: GroupBy<R>): (row: R, n: number) => string {
  if (by === 'kind') return (row) => String((row as Partial<PhotoFacts>).kind);
  if (by === 'ground') return (row) => row.ground ?? MANY_COLORS;
  if (by === 'shape') return ({ height, width }) => { const longer = Math.log(width / height); return longer > SQUARE ? 'wide' : longer < -SQUARE ? 'upright' : 'square'; };
  if (typeof by !== 'function') throw new Error(`groups takes ${GROUPS_LIKE}. Not ${shown(by)}.`);
  return (row, n) => { const key = by(row, n); if (!['string', 'number', 'boolean'].includes(typeof key)) throw new Error(`groups: the function gave no key for “${row.name}”. A key is a word or a number.`); return String(key); };
}
/** The places of the rows that have one key, the largest group first. Grounds that are nearly one color are one group, named for the most common of them. */
export function groupsOf<R extends UncutFacts>(rows: readonly R[], by: GroupBy<R>): { readonly name: string; readonly photos: number[] }[] {
  const key = keyBy(by), exact = byKey(rows.map((_, n) => n), (n) => key(rows[n]!, n)).map(([name, photos]) => ({ name, photos }));
  if (by !== 'ground') return exact;
  const heads: { readonly name: string; readonly photos: number[] }[] = [];
  for (const { name, photos } of exact) { const head = name === MANY_COLORS ? undefined : heads.find((one) => one.name !== MANY_COLORS && apart(readColor(one.name), readColor(name)) < ONE_COLOR); if (head) head.photos.push(...photos); else heads.push({ name, photos: [...photos] }); }
  return heads.sort((one, other) => other.photos.length - one.photos.length).map(({ name, photos }) => ({ name, photos: photos.sort((a, b) => a - b) }));
}

/**
 * The pixels of all copies in one new order, those in which the copies differ most first. Two copies are the same when no value of them differs by
 * much, wherever it stands, so the order changes no answer of `groupDoubles`: but two unlike photos now part at their first pixels, and not after
 * the rows of white ground that all of a shop's photos begin with.
 */
function unlikeFirst(copies: readonly SmallCopy[]): SmallCopy[] {
  const count = (copies[0]?.data.length ?? 0) / 4, least = new Uint16Array(count).fill(765), most = new Uint16Array(count);
  for (const { data } of copies) for (let p = 0; p < count; p += 1) { const light = data[p * 4]! + data[p * 4 + 1]! + data[p * 4 + 2]!; if (light < least[p]!) least[p] = light; if (light > most[p]!) most[p] = light; }
  const order = Array.from(least.keys()).sort((one, other) => most[other]! - least[other]! - (most[one]! - least[one]!));
  return copies.map((copy) => { const data = new Uint8ClampedArray(copy.data.length); for (const [to, from] of order.entries()) data.set(copy.data.subarray(from * 4, from * 4 + 4), to * 4); return { ...copy, data }; });
}
/**
 * The places of thumbs that are the same photo, at another size or saved again; never a second shot of the same scene (doubles.ts). `sizes`: of the
 * photos themselves, the largest leads its group. No pair is compared in full: each is held against the first of every group only, and that ends at
 * the first value that differs.
 */
export function alikeOf(thumbs: readonly Pick<Picture, 'width' | 'height' | 'data'>[], sizes: readonly { readonly width: number; readonly height: number }[] = thumbs): number[][] {
  return groupDoubles(unlikeFirst(thumbs.map((thumb, n) => { const { height, width } = sizes[n] ?? thumb; return { ...smallCopyOf(n.toString(), { left: 0, top: 0, ...thumb }), pixels: width * height, shape: Math.log(width / height) }; }))).map((some) => some.map(Number));
}

const RULES = wordsOf<SetRules>({ ground: true, fills: true, size: true, sharpness: true, weight: true, margin: true, colors: true, fonts: true, logo: true }), RULES_LIKE = '{ground: \'#ffffff\', fills: [0.6, 0.9], size: [1500, 1500], sharpness: 0.5, weight: 500, margin: 0.05}, or a brand with its colors';
const NOTHING = 'no thing was found in it';
const isPair = (value: unknown): value is Pixels => Array.isArray(value) && value.length === 2 && value.every((one) => typeof one === 'number' && Number.isFinite(one));
const saidColors = (name: string, given: unknown): string[] => {
  const all = typeof given === 'string' ? [given] : given;
  if (!Array.isArray(all) || !all.length || !all.every((one) => typeof one === 'string')) throw new Error(`check: ${name} takes a color as '#rrggbb', or a list of them, not ${shown(given)}.`);
  return (all as readonly string[]).map((color) => colorText(readColor(color)));
};
function limitsIn(name: string, given: unknown, most: number, says: string): readonly [number, number] {
  const isMost = name === 'weight', [from, to] = typeof given === 'number' ? (isMost ? [0, given] : [given, most]) : isPair(given) ? given : [Number.NaN, Number.NaN];
  if (!(from >= 0 && to <= most && from <= to)) throw new Error(`check: ${name} takes one number, the ${isMost ? 'most' : 'least'}, or [least, most]: ${says}. Not ${shown(given)}.`);
  return [from, to];
}
/** A tenth is a tenth, whatever the last digit of a division says. */
const HAIR = 1e-9;
const beyond = (value: number, [least, most]: readonly [number, number], is: string): string | null => (value < least - HAIR ? `${is}, and ${told(least)} is the least` : value > most + HAIR ? `${is}, and ${told(most)} is the most` : null);
/** The one of these colors that is nearest to a ground, and how far that is. */
const nearTo = (ground: string, first: string, colors: readonly string[]): { readonly color: string; readonly by: number } => colors.reduce((best, color) => { const by = apart(readColor(ground), readColor(color)); return by < best.by ? { color, by } : best; }, { color: first, by: Infinity });
/** `box` and `fills` left out: nobody looked for its thing. `isClear`: it has no ground. */
export type CheckedRow = UncutFacts & Partial<Pick<PhotoFacts, 'box' | 'fills'>> & { readonly isClear?: true };
const NOT_LOOKED = 'was not checked: nobody looked for the thing in it';
/** What is free around the thing, as a share of the shorter side; null where there is no thing. */
function marginOf({ box, height, width }: CheckedRow, counted: CountedAs): number | null {
  const across = width * seenBy({ width, height }, counted), down = height * seenBy({ width, height }, counted);
  return box ? Math.max(0, Math.min(box[0], box[1], across - box[2], down - box[3])) / Math.min(across, down) : null;
}
/** Each rule as a question to a row: what is wrong, or null. Refused here, before any photo is looked at. */
function testsOf(given: unknown, counted: CountedAs = 3): ((row: CheckedRow) => string | null)[] {
  const rules = optionsIn('check', given, RULES, RULES_LIKE), tests: ((row: CheckedRow) => string | null)[] = [], isNear = (row: CheckedRow, colors: readonly string[]): boolean => row.ground !== null && nearTo(row.ground, colors[0]!, colors).by < ONE_COLOR, groundOf = ({ ground, isClear }: CheckedRow): string => (isClear ? 'clear' : ground ?? 'of more than one color');
  if (rules.ground !== undefined) { const colors = saidColors('ground', rules.ground); tests.push((row) => (isNear(row, colors) ? null : `its ground is ${groundOf(row)}, and ${colors.join(' or ')} was asked for`)); }
  if (rules.colors !== undefined && !(Array.isArray(rules.colors) && !rules.colors.length)) {
    const colors = saidColors('colors', rules.colors);
    tests.push((row) => (isNear(row, colors) ? null : `its ground is ${groundOf(row)}, which is none of the brand's colors${row.ground === null ? '' : `; the nearest is ${nearTo(row.ground, colors[0]!, colors).color}`}`));
  }
  if (rules.fills !== undefined) { const limits = limitsIn('fills', rules.fills, 1, 'the share of its picture that the thing fills, from 0 to 1'); tests.push((row) => (row.fills === undefined ? `the share it fills ${NOT_LOOKED}` : row.fills === null ? NOTHING : beyond(row.fills, limits, `it fills ${told(row.fills)} of its picture`))); }
  if (rules.margin !== undefined) { const limits = limitsIn('margin', rules.margin, 0.5, 'the free ground on every side as a share of the shorter one, from 0 to 0.5'); tests.push((row) => { const margin = marginOf(row, counted); return row.box === undefined ? `its margin ${NOT_LOOKED}` : margin === null ? NOTHING : beyond(margin, limits, `its margin is ${told(margin)} of the shorter side`); }); }
  if (rules.sharpness !== undefined) { const limits = limitsIn('sharpness', rules.sharpness, 1, 'from 0 to 1, about 0.6 and more is sharp'); tests.push((row) => beyond(row.sharpness, limits, `its sharpness is ${told(row.sharpness)}`)); }
  if (rules.weight !== undefined) { const limits = limitsIn('weight', rules.weight, 1e6, 'of its file in kB, 500 is half a megabyte'); tests.push((row) => (row.weight === undefined ? 'the weight of its file is not known' : beyond(row.weight, limits, `its file has ${told(row.weight)} kB`))); }
  if (rules.size !== undefined) {
    const { size } = rules, [least, most] = typeof size === 'number' ? [[size, size] as const, null] : isPair(size) ? [size, null] : Array.isArray(size) && size.length === 2 && isPair(size[0]) && isPair(size[1]) ? [size[0], size[1]] as const : [null, null];
    if (!least || ![least, most ?? least].flat().every((side) => side >= 1)) throw new Error(`check: size takes [width, height] in pixels, the least; one number for both; or [[width, height], [width, height]], the least and the most. Not ${shown(size)}.`);
    const is = ({ height, width }: CheckedRow): string => `it is ${width.toString()} by ${height.toString()} pixels`;
    tests.push((row) => (row.width < least[0] || row.height < least[1] ? `${is(row)}, and ${least.join(' by ')} are the least` : most && (row.width > most[0] || row.height > most[1]) ? `${is(row)}, and ${most.join(' by ')} are the most` : null));
  }
  if (!tests.length) throw new Error(`check has nothing to hold a photo against here: it takes ${RULES_LIKE}. Of a brand a photo can show its ground alone; fonts and a logo are checked in a layered file.`);
  return tests;
}
/** Rows against rules, by code. One that fails is named once, with all that is wrong with it. */
export function checkOf(rows: readonly CheckedRow[], rules: SetRules, counted: CountedAs = 3): SetCheck {
  const tests = testsOf(rules, counted), fail = rows.flatMap((row) => { const wrong = [...new Set(tests.flatMap((test) => test(row) ?? []))]; return wrong.length ? [{ name: row.name, why: wrong.join('; ') }] : []; });
  const unchecked = (['fonts', 'logo'] as const).filter((name) => rules[name]?.length);
  return { pass: !fail.length, fail, ...(unchecked.length ? { unchecked } : {}) };
}
/** Whether a rule needs the mask of the thing. */
export const needsCut = ({ fills, margin }: SetRules): boolean => fills !== undefined || margin !== undefined;
/** Stands for the answer about photos that are not made yet. */
const CHECKED_LATER = new Proxy({} as SetCheck, { get: (_, key) => { if (typeof key === 'symbol' || key === 'then') return undefined; throw new Error(`check: these photos are made one by one after this program, and each is held against these rules then: one that fails is named to look at, with its rule. So “${key}” is not known here. Leave it out, or ask photos itself how the photos are as they came.`); } });

const SAME = wordsOf<SameHow>({ ground: true, size: true, fills: true, foot: true, center: true, light: true, shadow: true });
const USUAL = wordsOf<SetUsual>({ count: true, width: true, height: true, brightness: true, sharpness: true, ground: true, foot: true, center: true, shadow: true, fills: true, stands: true, even: true });
const SAME_LIKE = "{ground: '#ececea', size: [1500, 1500]}";
/** What was said, in full: a value, null for each its own, and `true` for what is usual. `isFraming`: nothing was named, so what is not usual among them stays as it is in silence. */
type OrUsual<T> = { readonly [K in keyof T]: T[K] | true };
type Asked = Omit<OrUsual<SameTarget>, 'size' | 'shadow'> & { readonly size: Size | true | null; /** Undefined: nobody said it. */ readonly shadow: number | true | null | undefined; /** The line on which they agree more. */ readonly isOnUsualLine: boolean; readonly isFraming: boolean };
const isSaid = (value: unknown): boolean => value !== undefined && value !== null;
function sameIn(how: unknown): Asked {
  const isUsual = typeof how === 'object' && how !== null && typeof (how as Partial<SetUsual>).even === 'object' && typeof (how as Partial<SetUsual>).count === 'number';
  const given = optionsIn('same', how, isUsual ? [...SAME, ...USUAL] : SAME, `${SAME_LIKE}, or what \`await photos.usual\` gave, whole`), usual = isUsual ? how as SetUsual : null;
  if (!usual && isSaid(given.foot) && isSaid(given.center)) throw new Error('same: a set stands on one line, of its feet (foot) or of its middles (center), not on both.');
  // Nothing named, or only what is to stay: then they are framed alike.
  const isFraming = !usual && !SAME.some((name) => isSaid(given[name])), rest = isFraming ? true : null;
  const share = (name: 'fills' | 'foot' | 'center' | 'light' | 'shadow', value: unknown): number | true | null => (value === undefined || value === null ? null : value === true ? true : inRange(value, 0, 1, `same: ${name}`, 'It is a share: 0.8 is four fifths. true is what is usual in the set.'));
  const framed = (name: 'fills' | 'foot' | 'center'): number | true | null => (given[name] === undefined && name === 'fills' ? rest : share(name, given[name]));
  const color = (value: unknown): string | true | null => (value === undefined ? rest : value === null || value === true ? value : colorText(readColor(typeof value === 'string' ? value : shown(value))));
  if (isSaid(given.size) && given.size !== true) pixelsOf('same', given.size as Size, { width: 1000, height: 1000 });
  const isOnFeet = usual?.stands !== 'center', ground = color(given.ground);
  if (!usual && isSaid(given.shadow) && ground === null) throw new Error('same: a shadow is laid on a new ground, so name that, too: {ground: true, shadow: 0.1}, or a color for the ground. Where each photo keeps its ground, it keeps the shadow on it.');
  return {
    ground, size: given.size === undefined ? (usual ? [usual.width, usual.height] : rest) : given.size as Size | true | null,
    fills: framed('fills'), foot: usual && !isOnFeet ? null : framed('foot'), center: usual && isOnFeet ? null : framed('center'),
    light: given.light === true && usual ? usual.brightness : share('light', given.light), shadow: given.shadow === undefined ? undefined : share('shadow', given.shadow),
    isOnUsualLine: isFraming && given.foot === undefined && given.center === undefined, isFraming,
  };
}
/** The target of a set, and those that are named and not made: where nothing was found, and what would get soft. */
function samePlanOf(rows: readonly PhotoFacts[], asked: Asked, usual: SetUsual | null, usualShadow: number | null, mostLarger: number, counted: CountedAs): SamePlan {
  const or = <T>(said: T | true, own: (of: SetUsual) => T): T => (said === true ? own(usual!) : said), fills = or(asked.fills, (of) => of.fills), ground = or(asked.ground, (of) => of.ground), [width, height] = sizeOfMost(rows);
  if (asked.fills === true && fills === null && !asked.isFraming) throw new Error('same: fills: true takes the size that these photos have in common, and they have none: a small thing and a large one. Say a share, like {fills: 0.7}.');
  const said = asked.size === true ? { width, height } : asked.size === null ? null : pixelsOf('same', asked.size, { width, height }), line = asked.isOnUsualLine ? usual!.stands : null;
  const foot = line ? (line === 'foot' ? usual!.foot : null) : or(asked.foot, (of) => of.foot), center = line ? (line === 'center' ? usual!.center : null) : or(asked.center, (of) => of.center), isFramed = said !== null || fills !== null || foot !== null || center !== null;
  const target: SameTarget = {
    ground, size: said && [said.width, said.height], fills, foot, center, light: or(asked.light, (of) => of.brightness),
    // At full strength a new shadow is darker than those of a shop's photos.
    ...(ground === null ? { shadow: null } : asked.shadow !== undefined ? { shadow: or(asked.shadow, (of) => of.shadow) } : isFramed ? { shadow: usualShadow } : {}),
  };
  const alone = rows.flatMap((row): NamedWhy[] => {
    // Light alone needs no thing.
    if (ground === null && !isFramed) return [];
    if (!row.box) return [{ name: row.name, why: NOTHING }];
    const sized = said ?? row, wide = (row.box[2] - row.box[0]) / seenBy(row, counted), tall = (row.box[3] - row.box[1]) / seenBy(row, counted), share = fills ?? row.fills ?? 1, by = Math.min(share * sized.width / wide, share * sized.height / tall);
    return by > mostLarger ? [{ name: row.name, why: `it is too small: for ${sized.width.toString()} by ${sized.height.toString()} pixels it would be enlarged ${by.toFixed(1)} times, and ${mostLarger.toString()} is the most` }] : [];
  });
  return { target, names: rows.filter(({ name }) => !alone.some((one) => one.name === name)).map(({ name }) => name), alone };
}

/** What was measured for the sets of one kit: each photo once, however often it is asked for. */
interface Measured<L> { readonly uncut: Map<L, Promise<UncutFacts>>; readonly whole: Map<L, Promise<PhotoFacts>> }
const MEASURED = new WeakMap<object, Measured<unknown>>();
const SHARES = ['brightness', 'sharpness', 'fills', 'foot', 'shadow'] as const;
/** What holds of every row, whoever measured it: a share goes from 0 to 1, and a color comes out as '#rrggbb'. */
function heldRow<R extends UncutFacts>(row: R): R {
  const called = `The facts of “${String(row?.name)}”`;
  if (typeof row?.name !== 'string' || !(row.width >= 1) || !(row.height >= 1)) throw new Error(`${called} need its name, and its width and height in pixels.`);
  for (const share of SHARES) { const value = (row as Partial<PhotoFacts>)[share]; if (value !== null && (value !== undefined || share === 'brightness' || share === 'sharpness')) inRange(value, 0, 1, `${called}: ${share}`); }
  if (row.ground !== null && (typeof row.ground !== 'string' || !/^#[0-9a-f]{6}$/iu.test(row.ground))) throw new Error(`${called}: its ground comes as '#rrggbb', not ${shown(row.ground)}.`);
  return { ...row, ground: row.ground?.toLowerCase() ?? null };
}
function rowOf<L>(kit: PhotoSetKit<L>, one: L, cut: true): Promise<PhotoFacts>;
function rowOf<L>(kit: PhotoSetKit<L>, one: L, cut: boolean): Promise<UncutFacts>;
function rowOf<L>(kit: PhotoSetKit<L>, one: L, cut: boolean): Promise<UncutFacts> {
  let known = MEASURED.get(kit) as Measured<L> | undefined;
  if (!known) MEASURED.set(kit, known = { uncut: new Map(), whole: new Map() });
  const whole = known.whole.get(one), uncut = whole ?? known.uncut.get(one);
  if (cut ? whole : uncut) return (cut ? whole : uncut)!;
  const row = cut ? (async () => heldRow(await kit.factsOf(one)))() : (async () => heldRow(await kit.uncutOf(one)))();
  (cut ? known.whole : known.uncut).set(one, row as Promise<PhotoFacts>);
  return row;
}

/** The line behind a photo that was handed out with its `why`. */
const BEHIND = new WeakMap<object, object>();
const lineOf = <L>(one: L): L => (typeof one === 'object' && one !== null ? BEHIND.get(one) as L | undefined ?? one : one);
/** The line itself to every step, as `kept` hands one out (photoChain.ts), and with a sentence of its own. */
function withWhy<L extends object>(line: L, why: string): L & { readonly why: string } {
  const one = new Proxy(line, {
    get: (target, key) => { if (key === 'why') return why; const own: unknown = Reflect.get(target, key, target); return typeof own === 'function' ? (own as (...given: unknown[]) => unknown).bind(target) : own; },
    has: (target, key) => key === 'why' || key in target,
  });
  BEHIND.set(one, line);
  return one as L & { readonly why: string };
}

export interface SetGroup<L extends PhotoOfSet> { readonly name: string; readonly photos: PhotoSet<L>; /** Of groups that need the same work: the photo most like the others of it, the one a line will stumble over, and why. */ readonly middle?: L; readonly hardest?: L; readonly hard?: string; readonly words?: string }
/** `odd`: those that the app's own sorting names, each with its `why`; none where the groups are by a key. */
export type SetGroups<L extends PhotoOfSet> = SetGroup<L>[] & { readonly odd: PhotoSet<L & { readonly why: string }> };

/** Options as they are now: a color that `px` measured is its text, and one that is still being measured is waited for. */
function thereIn<T extends object>(how: T): T | Promise<T> {
  if (typeof how !== 'object' || how === null) return how;
  const all = Object.entries(how) as [string, unknown][], plain = (name: string, one: unknown): unknown => (one instanceof String ? one.valueOf() : name === 'ground' ? inHex(one) : one);
  if (all.some(([, one]) => one instanceof Promise)) return Promise.all(all.map(async ([name, one]) => [name, plain(name, await one)] as const)).then((now) => Object.fromEntries(now) as T);
  return all.some(([name, one]) => one !== plain(name, one)) ? Object.fromEntries(all.map(([name, one]) => [name, plain(name, one)])) as T : how;
}
export class PhotoSet<L extends PhotoOfSet> extends Array<L> {
  static get [Symbol.species](): ArrayConstructor { return Array; }
  readonly #kit: PhotoSetKit<L>;
  constructor(lines: Iterable<L>, kit: PhotoSetKit<L>) {
    super();
    if (typeof kit?.plan !== 'function' || typeof kit.factsOf !== 'function' || typeof (lines as Partial<Iterable<L>> | undefined)?.[Symbol.iterator] !== 'function') throw new Error('A set is made of its photos and its kit: new PhotoSet(lines, kit).');
    this.#kit = kit;
    for (const one of lines) this.push(one);
  }
  #like<T extends PhotoOfSet>(lines: Iterable<T>): PhotoSet<T> { return new PhotoSet(lines, this.#kit as unknown as PhotoSetKit<T>); }
  #lines(): L[] { return Array.from(this, lineOf); }
  /** What was measured is of the photos as they were: for one that a verb has changed it would be another photo's, so it is refused. */
  #asTaken<T>(told: (lines: L[]) => Promise<T>): Promise<T> {
    const lines = this.#lines();
    return lines.some((one) => this.#kit.isChanged?.(one)) ? Promise.reject(new Error('These photos were changed in this program, and what is known of them is of the photos as they were. Ask photos itself for facts, usual, odd, groups, alike and check.')) : told(lines);
  }
  #rows(lines: readonly L[]): Promise<PhotoFacts[]> { return Promise.all(lines.map((one) => rowOf(this.#kit, one, true))); }
  #planned(stage: SetStage<L>): PhotoSet<L> { return this.#like(this.#kit.plan(stage, this.#lines())); }

  override slice(start?: number, end?: number): PhotoSet<L> { return this.#like(super.slice(start, end)); }
  override filter<S extends L>(is: (one: L, n: number, all: L[]) => one is S, self?: unknown): PhotoSet<S>;
  override filter(is: (one: L, n: number, all: L[]) => unknown, self?: unknown): PhotoSet<L>;
  override filter(is: (one: L, n: number, all: L[]) => unknown, self?: unknown): PhotoSet<L> { return this.#like(super.filter(is, self)); }
  override concat(...more: ConcatArray<L>[]): PhotoSet<L>;
  override concat(...more: (L | ConcatArray<L>)[]): PhotoSet<L>;
  override concat(...more: (L | ConcatArray<L>)[]): PhotoSet<L> { return this.#like(super.concat(...more)); }
  toSorted(by?: (one: L, other: L) => number): PhotoSet<L> { return this.#like(Array.from(this).sort(by)); }
  toReversed(): PhotoSet<L> { return this.#like(Array.from(this).reverse()); }
  /** A photo that was handed out with its `why` is the photo itself. */
  override indexOf(one: unknown, from = 0): number { const line = lineOf(one); for (let n = from < 0 ? Math.max(0, this.length + from) : from; n < this.length; n += 1) if (lineOf(this[n]) === line) return n; return -1; }
  override includes(one: unknown, from?: number): boolean { return this.indexOf(one, from) >= 0; }

  /** A row for each photo, in order. It waits for the masks; what a verb can tell without them never does. */
  get facts(): Promise<PhotoFacts[]> { return this.#asTaken((lines) => this.#rows(lines)); }
  get usual(): Promise<SetUsual> {
    return this.#asTaken(async (lines) => { if (!lines.length) throw new Error(NO_USUAL); const [rows, steps] = await Promise.all([this.#rows(lines), this.#kit.stepsOf(lines)]); return usualOf(rows, steps, this.#kit.counted); });
  }
  /** Those that stand out in `what`, or in any fact that has a step a person sees, each with its `why`. */
  odd(what?: SeenFact): Promise<PhotoSet<L & { readonly why: string }>> {
    factsSeen(what);
    return this.#asTaken(async (lines) => {
      if (lines.length < FEWEST) return this.#like<L & { readonly why: string }>([]);
      const [rows, steps] = await Promise.all([this.#rows(lines), this.#kit.stepsOf(lines)]);
      return this.#like(oddOf(rows, steps, what, this.#kit.counted).map(({ n, why }) => withWhy(lines[n]!, why)));
    });
  }
  /** Without `by`: the groups that need the same work, as the app sorts them, the largest first. */
  groups(by?: GroupBy<PhotoFacts>): Promise<SetGroups<L>> {
    const lines = this.#lines(), of = new Map(lines.map((one) => [one.name, one] as const)), named = (names: readonly string[]): L[] => names.flatMap((name) => { const one = of.get(name); return one ? [one] : []; });
    const withOdd = (groups: SetGroup<L>[], odd: readonly NamedWhy[]): SetGroups<L> => Object.assign(groups, { odd: this.#like(odd.flatMap(({ name, why }) => named([name]).map((one) => withWhy(one, why)))) });
    if (by === undefined) return this.#asTaken(() => this.#kit.groupsOf(lines)).then(({ groups, odd }) => withOdd(groups.map(({ hard, hardest, letter, middle: most, names, words }) => ({ name: letter, photos: this.#like(named(names)), middle: named([most])[0], hardest: named([hardest])[0], hard, words })), odd));
    keyBy(by);
    const rows: Promise<readonly UncutFacts[]> = by === 'ground' || by === 'shape' ? this.#asTaken(() => Promise.all(lines.map((one) => rowOf(this.#kit, one, false)))) : this.facts;
    return rows.then((all) => withOdd(groupsOf(all as readonly PhotoFacts[], by).map(({ name, photos }) => ({ name, photos: this.#like(photos.map((n) => lines[n]!)) })), []));
  }
  /** Groups of the same photo, each a set with its sharpest first; one that has no copy is in none. */
  alike(...none: never[]): Promise<PhotoSet<L>[]> {
    if (none.length) throw new Error('alike takes nothing: it finds the same photo at another size or saved again, not a second shot of a scene.');
    const lines = this.#lines();
    return this.#asTaken(() => Promise.all([Promise.all(lines.map((one) => rowOf(this.#kit, one, false))), Promise.all(lines.map((one) => this.#kit.thumbOf(one)))]))
      .then(([rows, thumbs]) => alikeOf(thumbs, rows).map((some) => this.#like(some.sort((a, b) => rows[b]!.sharpness - rows[a]!.sharpness).map((n) => lines[n]!))));
  }
  /**
   * A line for each photo that makes the same among them what is named, and nothing else: `same({ground: '#f4f1ec'})` changes the ground alone, `true`
   * takes what is usual in the set, null leaves each its own. `same()` frames them alike, as is usual: ground, size, share filled (where they agree on
   * one) and the line they stand on. Light changes only by `light: true` or a value.
   */
  same(how: SameHow | SetUsual = {}): PhotoSet<L> {
    const given = thereIn(how), lines = this.#lines(), now = given instanceof Promise ? given.then(sameIn) : Promise.resolve(sameIn(given));
    if (!lines.length) return this.#like<L>([]);
    const plan = now.then((asked) => this.#samePlan(asked, lines));
    plan.catch(() => undefined);
    return this.#planned({ verb: 'same', plan });
  }
  async #samePlan(asked: ReturnType<typeof sameIn>, lines: readonly L[]): Promise<SamePlan> {
    // A size that most have, and that of all is told by the rows.
    const needsUsual = asked.isOnUsualLine || (['ground', 'fills', 'foot', 'center', 'light', 'shadow'] as const).some((name) => asked[name] === true);
    // One photo that nobody could measure is named, and the others are made.
    const all = await Promise.allSettled(lines.map((one) => rowOf(this.#kit, one, true))), rows = all.flatMap((one) => (one.status === 'fulfilled' ? [one.value] : [])), known = lines.filter((_, n) => all[n]!.status === 'fulfilled');
    const unknown = all.flatMap((one, n): (NamedWhy & { readonly error: unknown })[] => (one.status === 'rejected' ? [{ name: this.#kit.nameOf?.(lines[n]!) ?? lines[n]!.name, why: one.reason instanceof Error ? one.reason.message : String(one.reason), error: one.reason }] : []));
    if (!known.length) throw unknown[0]!.error;
    const usual = needsUsual ? usualOf(rows, await this.#kit.stepsOf(known), this.#kit.counted) : null, { alone, names, target } = samePlanOf(rows, asked, usual, this.#kit.usualShadow?.() ?? usual?.shadow ?? null, this.#kit.mostLarger, this.#kit.counted ?? 3);
    return { target, names, alone: [...alone, ...unknown.map(({ name, why }) => ({ name, why }))] };
  }
  /** A line for each photo, each by itself: a function of the photo, its number and its row, or a recipe by its name. */
  each(work: string | EachWork<L>): PhotoSet<L> {
    if (typeof work !== 'function' && !(typeof work === 'string' && work.trim())) throw new Error(`each takes a function of a photo, its number and its row, like photos.each((one, n, row) => one.light(0.2)), or the name of a recipe. Not ${shown(work)}.`);
    return this.#planned({ verb: 'each', work });
  }
  /** A step of a line said of the set: done to each photo. What it was given stands in no text, so it cannot be handed on to photos that are made after this program. */
  eachIn(step: string, work: (one: L) => unknown): PhotoSet<L> {
    if (this.#lines().length > MOST_AT_ONCE) throw new Error(`${step} is a step of one photo. For each of so many: photos.each((one) => one.${step}(…)).`);
    return this.each(work);
  }
  /** Gives the set back, so that \`say\` may stand behind it, as behind every verb. */
  override forEach(work: (one: L, n: number, all: L[]) => void, self?: unknown): this { super.forEach(work, self); return this; }
  /** What the person is told in place of the sentences the photos say of themselves. */
  say(words: string): this { if (!this.#kit.say) throw new Error("say is a word to the person: say('…')."); this.#kit.say(words); return this; }
  sheet(how: SheetHow = {}): L {
    const { columns, labels } = optionsIn('sheet', how, wordsOf<SheetHow>({ labels: true, columns: true }), '{labels: [1, 2, 3], columns: 4}'), lines = this.#lines();
    if (!lines.length) throw new Error('sheet: there is no photo in this set.');
    if (labels !== undefined && (!Array.isArray(labels) || labels.length !== lines.length)) throw new Error(`sheet: labels needs one for each of the ${lines.length.toString()} photos, in their order. Their names: photos.map((one) => one.name).`);
    if (columns !== undefined && !Number.isInteger(inRange(columns, 1, 40, 'sheet: columns'))) throw new Error(`sheet: columns is a whole number, not ${shown(columns)}.`);
    return this.#kit.sheetOf(lines, how);
  }
  /** Rows against rules, by code; and the stage goes out, so that whoever makes these photos holds what it makes against the same rules. Photos that are only made after the program are held then, and the answer here knows nothing. */
  check(rules: SetRules): Promise<SetCheck> {
    testsOf(rules);
    const lines = this.#lines(), hasCutRule = needsCut(rules);
    this.#kit.plan({ verb: 'check', rules }, lines);
    if (lines.some((one) => this.#kit.isLater?.(one))) return Promise.resolve(CHECKED_LATER);
    const check = this.#asTaken(() => Promise.all(lines.map((one): Promise<CheckedRow> => rowOf(this.#kit, one, hasCutRule)))).then((rows) => checkOf(rows, rules, this.#kit.counted));
    check.catch(() => undefined);
    return check;
  }
  /** How they are saved. `name`: of a photo's row and its number, from 0. */
  save(how: SaveHow = {}): PhotoSet<L> {
    const { format, name, weight } = optionsIn('save', how, wordsOf<SaveHow>({ format: true, weight: true, name: true }), "{format: 'webp', weight: 300, name: (row, n) => `shop-${n + 1}.webp`}");
    if (format !== undefined && !FORMATS.includes(format as (typeof FORMATS)[number])) throw new Error(`save: format is one of ${FORMATS.join(', ')}, not ${shown(format)}.`);
    if (weight !== undefined) inRange(weight, 5, 100_000, 'save: weight', 'It is in kB: 500 is half a megabyte.');
    if (name !== undefined && typeof name !== 'function') throw new Error(`save: name is a function of a photo's row and its number, like (row, n) => \`shop-\${n + 1}.jpg\`. Not ${shown(name)}.`);
    return this.#planned({ verb: 'save', how });
  }
}
