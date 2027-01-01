/** Things on a plain new ground, set as a product photographer would: large and in the middle. Only where the wish and its program both leave that open. */
import type { BoxStart } from '@/lib/automation/programBox/programBox';

import type { Box, Picture } from './pictures';
import { MOST_ENLARGED, seenBox, stand, timesThatFit, type Named } from './setting';
import { markAnew } from './whole';

/** A thing fills so much of the side that it needs more of, a tall one a little less, for its shadow. It never grows past what stays sharp, and the picture keeps its size. */
const WIDE = 0.8, HIGH = 0.76;
/** One that fills more than that is large enough and only comes to the middle; past this it has no room to move, and none is made smaller for it. */
const MOST = 0.87;
/** So much of its width, at the most, the body moves toward the middle, away from a handle to one side that weighs little. */
const ASIDE = 0.06, /** Of the height of the picture: below them lies their shadow. */ MIDDLE = 0.505;
/** Of 255: a rim of the photo that is so even is a plain ground already. There a thing that is so near the middle both ways was set before, by a hand or by this; across alone it is enough where it fills so much. */
const EVEN = 18, NEAR = 0.05, FILLS = 0.55;

function isPlain({ data, height, width }: Picture): boolean {
  const deep = Math.max(2, Math.round(Math.min(width, height) * 0.03)), step = Math.max(1, Math.round((width + height) / 700)), ring: number[][] = [];
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) if (x < deep || y < deep || x >= width - deep || y >= height - deep) { const at = (y * width + x) * 4; ring.push([data[at]!, data[at + 1]!, data[at + 2]!]); }
  const middle = [0, 1, 2].map((c) => ring.map((one) => one[c]!).sort((a, b) => a - b)[ring.length >> 1]!);
  return ring.map((one) => Math.max(...one.map((value, c) => Math.abs(value - middle[c]!)))).sort((a, b) => a - b)[Math.floor(ring.length * 0.8)]! <= EVEN;
}
/** Where the weight of all things lies, across. */
function middleOf(things: readonly Named[]): number {
  let sum = 0, all = 0;
  for (const { data, left, width } of things) for (let p = 0; p < data.length / 4; p += 5) { const cover = data[p * 4 + 3]!; sum += cover * (left + p % width); all += cover; }
  return sum / Math.max(1, all);
}

/** In English, German, Spanish and French. Who is in a photo is no product, and stays. */
const ALIVE = new RegExp(`(?<!\\p{L})(?:${[
  'wom[ae]n|m[ae]n|girls?|boys?|guys?|lady|ladies|person|people|persons|child|children|kids?|baby|babies|models?|couple|family|bride|groom|face|portrait|self|me|us|him|her|friends?|mother|mom|father|dad|son|daughter|sister|brother|wife|husband|team|staff|chef|player|dancer|animals?|pets?|dogs?|pupp(?:y|ies)|cats?|kittens?|horses?|birds?|cows?|rabbits?|bunny|fish|parrot|hamster',
  'frau(?:en)?|mann|männer|mädchen|junge|person(?:en)?|leute|kind(?:er)?|modell?|familie|paar|braut|gesicht|mich|uns|freund(?:in)?|mutter|vater|sohn|tochter|tiere?|hunde?|welpe|katzen?|pferde?|vogel|vögel|kuh|kaninchen|hase|fisch',
  'mujer(?:es)?|hombres?|chic[oa]s?|niñ[oa]s?|personas?|gente|bebé|modelos?|familia|pareja|novi[oa]|cara|amig[oa]|madre|padre|hij[oa]|animal(?:es)?|mascota|perr[oa]s?|gat[oa]s?|caballos?|pájaro|vaca|conejo|pez',
  'femmes?|hommes?|filles?|garçons?|personnes?|gens|enfants?|bébé|modèle|mannequin|famille|mariée?|visage|ami[es]?|mère|père|fils|animaux|chiens?|chiots?|chats?|chatons?|chevaux|cheval|oiseau|vache|lapin|poisson',
].join('|')})(?!\\p{L})`, 'iu');
/** `open` is what the program says: the name of the thing as it stands in the wish, or true where it has none there. Any other word leaves it as it was. */
export function isSetAnew(leftOpen: BoxStart['leftOpen'], open: unknown): boolean {
  if (!leftOpen || (open !== true && typeof open !== 'string')) return false;
  const name = open === true ? '' : open.trim().toLowerCase().replaceAll(/\s+/gu, ' ');
  return !ALIVE.test(name) && (leftOpen.length ? name !== '' && ` ${leftOpen.join(' ')}`.endsWith(` ${name}`) : open === true || name !== '');
}

/** `things` lie in `photo`, whose corner is 0, 0. All of them grow by one number, so they stay as large to each other as they were. Null: they stay just where and as large as they are. */
export function setAnew(photo: Picture, things: readonly Named[]): readonly Named[] | null {
  // Where the photo cuts one off it can only stay at that edge.
  if (!things.length || things.some((one) => one.cutOff?.length)) return null;
  const { height, width } = photo, seen = things.map((one): Box => { const box = seenBox(one); return { left: one.left + box.left, top: one.top + box.top, right: one.left + box.right, bottom: one.top + box.bottom }; });
  const left = Math.min(...seen.map((one) => one.left)), top = Math.min(...seen.map((one) => one.top)), right = Math.max(...seen.map((one) => one.right)), bottom = Math.max(...seen.map((one) => one.bottom)), wide = right - left, high = bottom - top, across = (left + right) / 2, down = (top + bottom) / 2, filled = Math.max(wide / width, high / height);
  if (filled > MOST || (Math.abs(across / width - 0.5) < NEAR && (filled >= FILLS || Math.abs(down / height - MIDDLE) < NEAR) && isPlain(photo))) return null;
  const by = Math.min(MOST_ENLARGED, ...things.map(timesThatFit), Math.max(1, Math.min(WIDE * width / wide, HIGH * height / high)));
  const aside = Math.max(-ASIDE, Math.min(ASIDE, (middleOf(things) - across) / wide * 0.6)) * wide, x = width / 2 - (across + aside) * by, y = height * MIDDLE - down * by;
  const anew = { larger: by, moved: Math.hypot((across * by + x - across) / width, MIDDLE - down / height) };
  return things.map((one, n) => { const own = seen[n]!; return markAnew(stand(one, { centerX: (own.left + own.right) / 2 * by + x, foot: own.bottom * by + y, height: (own.bottom - own.top) * by }), anew); });
}
