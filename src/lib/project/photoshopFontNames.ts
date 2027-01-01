import { getLocalFontSessionSnapshot } from '@/lib/shell/localFontSession';
import { isGenericFontFamily } from '@/lib/text/fontPresence';

/** What a PSD calls a font: one name for family, weight and slant together. */
export interface PhotoshopFontFace { readonly name: string; readonly weight: number; readonly italic: boolean }
interface FamilyFace extends PhotoshopFontFace { readonly family: string }

const FOUR = ['', '-Bold', '-Italic', '-BoldItalic'];
const FOUR_NAMED = ['-Regular', '-Bold', '-Italic', '-BoldItalic'];
const AVENIR_NEXT = ['UltraLight', 'Regular', 'Medium', 'DemiBold', 'Bold', 'Heavy'].flatMap((cut) => [`-${cut}`, cut === 'Regular' ? '-Italic' : `-${cut}Italic`]);

/** The font's name in a file without its cut, and the cuts there are. Cuts that are narrower or wider are fonts of their own here. */
const FAMILIES: Readonly<Record<string, readonly [string, readonly string[]]>> = {
  'American Typewriter': ['AmericanTypewriter', ['', '-Light', '-Semibold', '-Bold']],
  'Andale Mono': ['AndaleMono', ['']],
  Arial: ['Arial', ['MT', '-BoldMT', '-ItalicMT', '-BoldItalicMT']],
  'Arial Black': ['Arial', ['-Black']],
  'Arial Narrow': ['ArialNarrow', FOUR],
  'Arial Rounded MT Bold': ['ArialRoundedMTBold', ['']],
  Avenir: ['Avenir', ['-Light', '-LightOblique', '-Book', '-BookOblique', '-Medium', '-MediumOblique', '-Heavy', '-HeavyOblique', '-Black', '-BlackOblique']],
  'Avenir Next': ['AvenirNext', AVENIR_NEXT],
  'Avenir Next Condensed': ['AvenirNextCondensed', AVENIR_NEXT],
  Baskerville: ['Baskerville', [...FOUR, '-SemiBold', '-SemiBoldItalic']],
  'Big Caslon': ['BigCaslon', ['-Medium']],
  'Bodoni 72': ['BodoniSvtyTwoITCTT', ['-Book', '-BookIta', '-Bold']],
  'Bradley Hand': ['BradleyHandITCTT', ['-Bold']],
  Chalkboard: ['Chalkboard', ['', '-Bold']],
  Chalkduster: ['Chalkduster', ['']],
  Charter: ['Charter', ['-Roman', '-Italic', '-Bold', '-BoldItalic', '-Black', '-BlackItalic']],
  Cochin: ['Cochin', FOUR],
  'Comic Sans MS': ['ComicSansMS', ['', '-Bold']],
  Copperplate: ['Copperplate', ['-Light', '', '-Bold']],
  'Courier New': ['CourierNewPS', ['MT', '-BoldMT', '-ItalicMT', '-BoldItalicMT']],
  Didot: ['Didot', ['', '-Italic', '-Bold']],
  'DIN Alternate': ['DINAlternate', ['-Bold']],
  'DIN Condensed': ['DINCondensed', ['-Bold']],
  Futura: ['Futura', ['-Medium', '-MediumItalic', '-Bold']],
  Geneva: ['Geneva', ['']],
  Georgia: ['Georgia', FOUR],
  'Gill Sans': ['GillSans', [...FOUR, '-Light', '-LightItalic', '-SemiBold', '-SemiBoldItalic', '-UltraBold']],
  Helvetica: ['Helvetica', ['', '-Bold', '-Oblique', '-BoldOblique', '-Light', '-LightOblique']],
  'Helvetica Neue': ['HelveticaNeue', [...FOUR, '-UltraLight', '-UltraLightItalic', '-Thin', '-ThinItalic', '-Light', '-LightItalic', '-Medium', '-MediumItalic']],
  'Hoefler Text': ['HoeflerText', ['-Regular', '-Italic', '-Black', '-BlackItalic']],
  Impact: ['Impact', ['']],
  'Lucida Grande': ['LucidaGrande', ['', '-Bold']],
  Menlo: ['Menlo', FOUR_NAMED],
  Monaco: ['Monaco', ['']],
  Noteworthy: ['Noteworthy', ['-Light', '-Bold']],
  Optima: ['Optima', [...FOUR_NAMED, '-ExtraBlack']],
  Palatino: ['Palatino', ['-Roman', '-Bold', '-Italic', '-BoldItalic']],
  Papyrus: ['Papyrus', ['']],
  Rockwell: ['Rockwell', FOUR_NAMED],
  'Snell Roundhand': ['SnellRoundhand', ['', '-Bold', '-Black']],
  Superclarendon: ['Superclarendon', [...FOUR_NAMED, '-Light', '-LightItalic', '-Black', '-BlackItalic']],
  Tahoma: ['Tahoma', ['', '-Bold']],
  'Times New Roman': ['TimesNewRomanPS', ['MT', '-BoldMT', '-ItalicMT', '-BoldItalicMT']],
  'Trebuchet MS': ['Trebuchet', ['MS', 'MS-Bold', 'MS-Italic', '-BoldItalic']],
  Verdana: ['Verdana', FOUR],
  Zapfino: ['Zapfino', ['']],
};

const withItalics = (...cuts: readonly string[]) => cuts.flatMap((cut) => [`-${cut}`, cut === 'Regular' ? '-Italic' : `-${cut}Italic`]);
const ALL_NINE = withItalics('Thin', 'ExtraLight', 'Light', 'Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold', 'Black');

/** Free fonts that shops use, by the names their makers gave them. Editions differ in their cuts, so only a cut that is here has a name. */
const FREE_FAMILIES: typeof FAMILIES = {
  Inter: ['Inter', ALL_NINE],
  Lato: ['Lato', withItalics('Thin', 'Light', 'Regular', 'Bold', 'Black')],
  Montserrat: ['Montserrat', ALL_NINE],
  'Open Sans': ['OpenSans', withItalics('Light', 'Regular', 'SemiBold', 'Bold', 'ExtraBold')],
  Poppins: ['Poppins', ALL_NINE],
  Roboto: ['Roboto', withItalics('Thin', 'Light', 'Regular', 'Medium', 'Bold', 'Black')],
};

/**
 * Cuts that Chromium does not draw for the weight they are named after: "Helvetica Neue" at 300 is its Thin, and no
 * weight draws its Light. The number is the weight that does draw the cut. A file that asks for one keeps its own name
 * as the family, which draws exactly that cut.
 */
const DRAWN_AT: Readonly<Record<string, number | null>> = Object.fromEntries(
  ([['UltraLight', 100], ['Thin', 200], ['Light', null]] as const).flatMap(([cut, weight]) => [[`HelveticaNeue-${cut}`, weight], [`HelveticaNeue-${cut}Italic`, weight]]));

/** Longer words first: "DemiBold" is not "Bold". */
const WEIGHTS = [['ultralight', 200], ['extralight', 200], ['thin', 100], ['light', 300], ['medium', 500], ['semibold', 600], ['demibold', 600], ['extrablack', 950],
  ['extrabold', 800], ['ultrabold', 800], ['bold', 700], ['heavy', 800], ['black', 900]] as const;

/** "-DemiBoldItalic", or "Demi Bold Italic" as a font list says it. */
function cutOf(words: string): { readonly weight: number; readonly italic: boolean } {
  const cut = words.replace(/[\s-]/gu, '').toLowerCase();
  return { weight: WEIGHTS.find(([word]) => cut.includes(word))?.[1] ?? 400, italic: /italic|oblique|ita$/u.test(cut) };
}

const facesOf = (families: typeof FAMILIES): readonly FamilyFace[] => Object.entries(families).flatMap(([family, [name, cuts]]) => (
  cuts.map((cut) => ({ family, name: name + cut, ...cutOf(cut) }))));
const FREE_FACES = facesOf(FREE_FAMILIES);
const NAMED_FACES = facesOf(FAMILIES);
/** The faces that a family and a weight lead to. */
const FACES = NAMED_FACES.flatMap((face) => {
  const weight = DRAWN_AT[face.name];
  return weight === null ? [] : [weight === undefined ? face : { ...face, weight }];
});

/** A name as files have it: one word, and its cut after a hyphen. */
const isFaceName = (name: string): boolean => /^[A-Za-z0-9]+-[A-Za-z0-9]+$/u.test(name) && !isGenericFontFamily(name);

/** The family, weight and slant that draw a font of a file. Null where nothing but its own name is known to draw it. */
export function photoshopFontFace(name: string): FamilyFace | null {
  return Object.hasOwn(DRAWN_AT, name) ? null : [...NAMED_FACES, ...FREE_FACES].find((face) => face.name === name) ?? null;
}

/** How near a cut is to the weight that is asked for, in the order in which a browser chooses. */
function farFrom(asked: number, { weight }: PhotoshopFontFace): number {
  if (weight === asked) return 0;
  // Regular and Medium stand in for each other first.
  if ((asked === 400 && weight === 500) || (asked === 500 && weight === 400)) return 1;
  const isOnItsSide = asked > 500 ? weight > asked : weight < asked;
  return Math.abs(weight - asked) + (isOnItsSide ? 0 : 1000);
}

/** The family that a CSS list asks for first. */
export function firstFontFamily(list: string): string {
  const match = /^\s*(?:"([^"]+)"|'([^']+)'|([^,"']+?))\s*(?:,|$)/u.exec(list);
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? '';
}

/** The font that draws these letters, by the name a PSD asks for. Null where that name is not known. */
export function photoshopFontFor(list: string, weight: number, italic: boolean): PhotoshopFontFace | null {
  const family = firstFontFamily(list), plain = family.toLowerCase();
  if (!family || (isGenericFontFamily(family) && !/["']/u.test(list))) return null;
  const own = FACES.filter((face) => face.family.toLowerCase() === plain);
  const installed = own.length > 0 ? own : getLocalFontSessionSnapshot().faces.flatMap((face) => (
    face.postscriptName && face.family.toLowerCase() === plain && !/condensed|narrow|expanded|extended/iu.test(face.style ?? '')
      ? [{ name: face.postscriptName, ...cutOf(face.style ?? '') }] : []));
  const free = installed.length > 0 ? [] : FREE_FACES.filter((face) => face.family.toLowerCase() === plain);
  if (free.length > 0) return free.find((face) => face.weight === weight && face.italic === italic) ?? null;
  // A text that came from a file may ask for its font by the name it had there.
  if (installed.length === 0) return photoshopFontFace(family) ?? (isFaceName(family) ? { name: family, ...cutOf(family) } : null);
  const slanted = installed.filter((face) => face.italic === italic);
  return (slanted.length > 0 ? slanted : installed).reduce((best, face) => (farFrom(weight, face) < farFrom(weight, best) ? face : best));
}
