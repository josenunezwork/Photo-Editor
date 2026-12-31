/**
 * The guide as one wish needs it. `PAGE.md` and `PHOTO.md` stay the whole truth. What stands before the first `## ` of each is the
 * index: the few rules every program needs, and every other command with its arguments, by groups. Each `## ` part explains one
 * group and goes along when the files or the person's words call for it; its line in the index is then left out, so that nothing is
 * paid twice. Code chooses, not the model: asking for a page would be a turn, the dearest thing there is.
 *
 * What is left out is only not explained: it stands in the index and the box runs it all the same. A program that stopped gets the
 * rest, in case it missed something. A group this table does not know always goes along.
 */
import type { ProgramTask } from './programTask';

const PHOTOSHOP_FILE = /\.ps[db]\b/iu, PHOTO = /\.(?:png|jpe?g|webp|tiff?|heic|avif|bmp|gif)\b/iu, LIST = /\.(?:csv|tsv|txt|json|md)\b/iu, IS_OPEN = /” is open, /u;
/** Words that mean layers though only photos were given. */
const OF_LAYERS = /\b(?:photoshop|ps[db]|layers?|layered)\b/iu;

interface Said { readonly about: string; readonly words: string; readonly photos: number }
const isPhotoshop = ({ about, words }: Said): boolean => PHOTOSHOP_FILE.test(about) || IS_OPEN.test(about) || OF_LAYERS.test(words);
const isPhoto = ({ about }: Said): boolean => PHOTO.test(about) || IS_OPEN.test(about);

/** By the words people use for such work. */
const COLOR = 'black|gr[ae]y|blue|navy|teal|turquoise|green|sage|olive|mint|red|pink|rose|coral|burgundy|purple|violet|lilac|yellow|mustard|gold|orange|rust|terracotta|brown|beige|cream|white|silver|copper';
/** A color that only says which thing is meant, “the yellow pencil”, asks for no new one. */
const OF_COLOR = new RegExp(`#[0-9a-f]{3,6}\\b|\\b(?:in|into|to|make|makes|turn|paint|dye|want|need|sell|have|also|once|behind)\\b[^.!?\\n]*?\\b(?:${COLOR})\\b|\\b(?:re-?)?colou?r\\w*|\\b(?:tint\\w*|dye\\w*|shades?|bright\\w*|lighter|lighten\\w*|lighting|light|dark\\w*|pale\\w*|dull|faded|(?:yellow|blu|redd|green)ish|too (?:warm|cold|cool|yellow|blue|gr[ae]y)|warmer|cooler|contrast|look|style|white balance)\\b`, 'iu');
/** The new color of a ground is the work of `newGround`. */
const A_GROUND = /\b(?:(?:an?|the|plain|even|light|dark|pale|soft|warm|very|calm|[a-z]+-)[ -]?)*(?:\w+ ){0,2}(?:back)?ground\b(?:,? ?\(?#[0-9a-f]{3,6}\)?)?/giu;
const OF_AWAY = /\b(?:labels?|lettering|chang\w*[^.!?\n]*?\b(?:words?|text|names?|titles?|numbers?|prices?)|logos?|print(?:ed|s)?|emblem|brand\w*|remov\w*|away|without|rid|gone|goes?|clean\w*|clear\w*|eras\w*|delet\w*|hide|empty|free|sold|instead|replac\w*|swap\w*|exchang\w*|add|put(?! (?:it|them|that|this)\b)|insert|wide\w*|tall\w*|extend\w*|more (?:space|room|ground)|banner|hands?|holds?|holding|scratch\w*|stains?|dust|crumbs?|cables?|stickers?|reflections?|(?<!cut )out|take|get)\b/iu;
const OF_TEXT = /[“”"„‘]|\p{Sc}|\d ?%|\b(?:menus?|tags?|strips?|flyers?|adverts?|quotes?|invit\w*|announce\w*|sold|stock|before|after|points?|texts?|words?|writ\w*|letter\w*|lettering|prices?|titles?|names?|labels?|badges?|captions?|headings?|headlines?|signs?|numbers?|sale|says?|reads?|spell\w*|fonts?|bold|by \d+|\d+ ?(?:x|×|by) ?\d+|pixels?|px|squares?|banners?|posts?|story|poster|cover|cards?|collages?|sheets?|side by side|next to|rows?|columns?|grid|together|one picture|sizes?|larger|smaller|bigger|small|turn\w*|rotat\w*|straight\w*|level|tilt\w*|crooked|enlarg\w*|close-?up|details?|inset|corners?|circles?|arrows?|measure\w*|cm|mm|inch(?:es)?|how (?:tall|wide|long|high|large|big)|way round|upside|sides?)\b/iu;
const OF_LOOK = /\b(?:how many|count\w*|which|what|where|same|similar|compar\w*|differen\w*|match\w*|check\w*|find|order|sort\w*|colou?rs|measure\w*|average|all|both|each|every|exactly)\b/iu;
const OF_PLACE = /\b(?:background\w*|behind|backdrop|ground|cut ?-?outs?|cut|transparent\w*|shadows?|alone|white|plain|studio|crop\w*|square\w*|cent(?:er|re)\w*|middle|order|sort\w*|arrang\w*|side by side|next to|together|collage|circle|round|frames?|straight\w*|stands?|room|space|only the|just the|parts?|pieces?|single|separate|each)\b/iu;

/** By the headings of the page. */
const GROUPS: Readonly<Record<string, (said: Said) => boolean>> = {
  'Files and lists': (said) => isPhotoshop(said) || LIST.test(said.about) || said.photos !== 1,
  Layers: isPhotoshop,
  'Look and measure': (said) => isPhoto(said) && (said.photos !== 1 || OF_LOOK.test(said.words)),
  'Cut and place': (said) => isPhoto(said) && OF_PLACE.test(said.words),
  'Light and color': (said) => (isPhoto(said) || isPhotoshop(said)) && OF_COLOR.test(said.words.replace(A_GROUND, ' ')),
  'Text and layout': (said) => (isPhoto(said) || isPhotoshop(said)) && OF_TEXT.test(said.words),
  'Take away and add': (said) => isPhoto(said) && OF_AWAY.test(said.words),
};
export const isGroup = (heading: string): boolean => heading in GROUPS;
/** What the words choose. When they choose none of these, in another language or in few words, all go along. */
const BY_WORDS = ['Cut and place', 'Light and color', 'Text and layout', 'Take away and add'];

/** The groups that a wish calls for. Null, which is all of them, when nothing is plain. `most`: so many letters of `page` fit; the longest question is refused before it is sent, and a wish in few words calls for everything. */
export function needsOf({ about, answers = [], words }: Pick<ProgramTask, 'about' | 'answers' | 'words'>, page = '', most = Infinity): ReadonlySet<string> | null {
  const said: Said = { about, words: [words, ...answers.map((one) => one.said)].join('\n'), photos: about.match(new RegExp(PHOTO, 'giu'))?.length ?? 0 };
  const isUnknown = !isPhoto(said) && !isPhotoshop(said) && !LIST.test(about);
  if (isUnknown && page.length <= most) return null;
  const needs = new Set(Object.keys(GROUPS).filter((group) => isUnknown || GROUPS[group]!(said))), isUnsaid = isUnknown || (isPhoto(said) && !BY_WORDS.some((group) => needs.has(group)));
  if (isUnsaid) for (const group of BY_WORDS) needs.add(group);
  // First what such words would have named, which is lettering, or with a list beside the photo what goes away; then what only the files called for. The index still names it, and after a mistake it is explained.
  for (const group of [...(isUnsaid ? [LIST.test(about) ? 'Take away and add' : 'Text and layout'] : []), 'Look and measure', 'Files and lists', 'Layers', 'Text and layout']) {
    if (writerPage(page, needs).length <= most) break;
    needs.delete(group);
  }
  return needs;
}

interface Part { readonly group: string | null; readonly text: string }
/** A `# ` begins an index, a `## ` a group. The two files of the photo road come as one text. */
const partsOf = (page: string): Part[] => page.trim().split(/^(?=##? )/mu).filter((text) => text.trim()).map((text) => ({ group: /^## (.+)$/mu.exec(text.startsWith('## ') ? text : '')?.[1] ?? null, text: text.trim() }));
const isLeft = ({ group }: Part, needs: ReadonlySet<string> | null): boolean => needs !== null && group !== null && group in GROUPS && !needs.has(group);
const inWords = (parts: readonly Part[]): string => parts.map(({ text }) => text).join('\n\n');

/** The line of a group in an index: “- Light and color: `change(…)`”. */
const IS_LISTED = /^- ([A-Z][a-z ]+): `/u;
export function writerPage(page: string, needs: ReadonlySet<string> | null): string {
  const parts = partsOf(page), kept = parts.filter((part) => !isLeft(part, needs)), told = new Set(kept.map(({ group }) => group)), order = [null, ...new Set(parts.flatMap(({ group }) => group ?? []))];
  const isTold = (line: string): boolean => told.has(IS_LISTED.exec(line)?.[1] ?? '');
  return inWords(order.flatMap((group) => kept.filter((part) => part.group === group))
    .map((part) => (part.group === null ? { ...part, text: part.text.split('\n').filter((line) => !isTold(line)).join('\n') } : part)));
}
/** What `writerPage` leaves out. Empty when it leaves out nothing. */
export const leftOut = (page: string, needs: ReadonlySet<string> | null): string => inWords(partsOf(page).filter((part) => isLeft(part, needs)));
/** Of what was left out only whole groups, for a command half explained is used wrongly: first those whose commands `program` calls, then the others while there is room. The index names the rest. */
export function leftOutIn(rest: string, most: number, program: string): string {
  const parts = partsOf(rest), isCalled = ({ text }: Part): boolean => [...text.matchAll(/`(?:await )?(?:\w+\.)?(\w+)\(/gu)].some(([, name]) => new RegExp(`\\b${name!}\\(`, 'u').test(program));
  let room = most;
  const kept = new Set([...parts.filter(isCalled), ...parts.filter((part) => !isCalled(part))].filter(({ text }) => { const fits = text.length + 2 <= room; if (fits) room -= text.length + 2; return fits; }));
  return inWords(parts.filter((part) => kept.has(part)));
}
