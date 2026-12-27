import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { dilate, labelComponents } from '@/lib/marketplace/morphology';
import { deltaE2000Srgb8, srgb8ToLab } from '@/lib/marketplace/color';
import { resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';
import { readSubjectBackgroundRequest } from './subjectBackgroundRequest';
import { SUBJECT_PRODUCT_NOUN_SOURCE } from './subjectNouns';
import type { SubjectRecolorRequest } from './subjectRecolor';

/**
 * Everyday things Ask may take for the photo's main product when `subjectNouns.ts` does not already serve them,
 * grouped by setting plus two-word names whose second word alone means something else.
 * Kept apart from `subjectNouns.ts` on purpose: a word in that list also changes how the intent compiler reads every
 * longer sentence that holds it, which can turn a request the device serves into one that goes to the image engine.
 * This list is read by the whole-sentence forms below and nothing else.
 *
 * Left out on purpose: words `SUBJECT_PRODUCT_NOUN_SOURCE` already serves (so main's reader keeps their behavior
 * everywhere), color names ("orange", "peach", "coffee"), words with another meaning in a request ("iron", "can",
 * "light", "scale", "train"), surfaces and structures things stand or hang on ("table", "floor", "wall", "bed",
 * "house"), clothing a person may wear, parts or marks on a product ("cap", "hat", "label", "badge", "cushion",
 * "shelf"), words `spellingRepair.ts` currently rewrites ("couch", "pouch", "stroller", "flower"), and plurals,
 * which name several things.
 */
const EVERYDAY_OBJECT = [
  // Multi-word names stay ahead of single-word prefixes (e.g. "teddy bear" before "teddy") so regex alternation matches the full name.
  'trash can|watering can|bird feeder|fish tank|washing machine|coffee machine|coffee maker|cutting board|record player|teddy bear',
  'teacup|jug|tumbler|flask|bowl|lantern|clock|pillow',
  'chair|armchair|stool|sofa|bench|package|basket|crate|book|notebook|pen|pencil',
  'phone|laptop|camera|headphones|earbuds|speaker|keyboard|toaster|blender|toy|doll|ball|guitar|bike|bicycle',
  'ring|necklace|bracelet|earrings|perfume|lipstick|soap|sandals|slippers|trainers|wallet|purse|suitcase|umbrella|helmet',
  'bucket|bin|dustbin|broom|mop|hanger|mirror|blanket|duvet|quilt|towel|mattress|crib|cradle|dresser|wardrobe|bookcase|bookshelf|nightstand|ottoman|footstool|beanbag|highchair|settee|loveseat|recliner|chandelier|sconce|lampshade|candlestick|ladder|toolbox|hammer|screwdriver|wrench|flashlight|heater|radiator|vacuum|fridge|refrigerator|oven|stove|microwave|dishwasher|bathtub|toilet|faucet',
  'pan|pot|saucepan|wok|casserole|tray|saucer|goblet|pitcher|carafe|decanter|thermos|canister|lunchbox|knife|fork|spoon|ladle|spatula|whisk|grater|corkscrew|napkin|coaster|mixer|juicer',
  'flowerpot|planter|wheelbarrow|shovel|spade|rake|hose|birdhouse|hammock|deckchair|parasol|grill|barbecue|tent|gnome|fountain|statue|sculpture|bouquet|wreath',
  'kennel|cage|aquarium|saddle|leash',
  'cake|cupcake|muffin|pie|loaf|bagel|croissant|donut|doughnut|cookie|pizza|burger|sandwich|salad|apple|banana|pear|avocado|carrot|pineapple|coconut|watermelon|smoothie|cocktail',
  'tote|satchel|briefcase|duffel|parcel|envelope|gift|keychain|padlock|brooch|bangle|pendant|goggles|dumbbell|kettlebell|racket|skateboard|surfboard|scooter|kayak|dispenser|toothbrush|hairbrush|comb|razor|diffuser|notepad|stapler|scissors|paintbrush|easel|globe|calculator',
  'smartphone|cellphone|tablet|monitor|computer|printer|router|charger|drone|tripod|projector|television|tv|radio|turntable|microphone|earphones|headset|webcam|smartwatch|joystick',
  'teddy|puzzle|kite|balloon|robot|dollhouse|pram|frisbee|piano|violin|cello|drum|flute|trumpet|saxophone|ukulele|harp|accordion',
  'truck|van|bus|motorcycle|motorbike|boat|canoe|trailer|tractor|helicopter|airplane|caravan|wagon|cart',
].join('|');
export const EVERYDAY_OBJECT_WORDS: readonly string[] = EVERYDAY_OBJECT.split('|');
/** What a thing is made of or for: "the coffee teacup" is still the whole teacup, and "coffee" is not its colour. */
const KIND = new RegExp('^(?:wood|wooden|metal|steel|leather|ceramic|porcelain|glass|plastic|paper|cardboard|fabric|canvas|wicker|rubber'
  + '|coffee|tea|water|wine|desk|floor|kitchen|office|garden|travel|storage|gift|toy|teddy'
  + '|frying|trash|watering|rocking|deck|dog|cat|fish|bird|food|ice|cutting|cake|washing|record|picture|yoga)$', 'u');
const OBJECT = `(?:the|this|that|my|our) (?<words>(?:\\p{L}+ ){0,3})(?<noun>${EVERYDAY_OBJECT})`;
const AMOUNT = '(?:a little|a bit|slightly)';
const LOOKS = [
  new RegExp(`^(?<before>brighten|lighten|darken|dim|warm up|warm) ${OBJECT}(?<after>(?: ${AMOUNT})?)$`, 'u'),
  new RegExp(`^(?<before>make) ${OBJECT}(?<after>(?: ${AMOUNT})? (?:brighter|lighter|darker|dimmer|warmer)(?: ${AMOUNT})?)$`, 'u'),
  new RegExp(`^(?<before>make) ${OBJECT}(?<pop> (?:pop(?: more)?|stand out))$`, 'u'),
];
const RECOLOR = new RegExp(`^(?:make|turn|paint|change|switch|colou?r|recolou?r|repaint) ${OBJECT} (?:(?:to|into) )?(?<colour>.+)$`, 'u');

type Rgb = readonly [red: number, green: number, blue: number];

export interface NamedObjectRequestV1 {
  /** The person's own word for it. */
  readonly noun: string;
  /** The same request for the photo's main product, in words `readSubjectBackgroundRequest` serves. */
  readonly wording: string;
  /** The colour the words give the object now, or null when they give none. */
  readonly source: Rgb | null;
  readonly recolor: SubjectRecolorRequest | null;
}

const isNeutral = (rgb: Rgb): boolean => Math.max(...rgb) - Math.min(...rgb) <= 16;

/**
 * Reads one plain sentence that changes one everyday object: "make the red chair blue", "darken the bowl a bit". Anything
 * more (an exception, a part, a second colour or step, an adjective that is not a colour or a material) is null and keeps
 * its ordinary reading. The words cannot say the photo's main product is that object: `namedObjectFitV1` looks.
 */
export function readNamedObjectRequestV1(text: string): NamedObjectRequestV1 | null {
  if (typeof text !== 'string' || text.length > 200) return null;
  const words = stripConversationalEdgesV1(text)
    .replace(/^(change|switch|make|turn) (?:the |its |their )?colou?rs? of /u, '$1 ');
  const look = LOOKS.map(form => form.exec(words)?.groups).find(Boolean);
  const groups = look ?? RECOLOR.exec(words)?.groups;
  if (!groups) return null;
  const named = groups.words!.trim().split(' ').filter(word => word && !KIND.test(word)).join(' ');
  const source = !named || /^(?:transparent|clear|alpha|png|plain|studio|clean studio)$/u.test(named) ? null : resolveBackgroundColourName(named)?.rgb ?? null;
  if (named && !source) return null;
  const wording = look ? `${groups.before} the product${groups.pop ? ' pop' : groups.after}`
    // A neutral colour cannot be matched by hue, so it is checked on the photo and left out of the edit's words.
    : `make the ${source && !isNeutral(source) ? `${named} ` : ''}product ${groups.colour}`;
  const requests = readSubjectBackgroundRequest(wording, 'local');
  if (requests?.length !== 1 || requests[0]!.target !== 'subject') return null;
  const recolor = requests[0]!.recolor ?? null;
  if (look ? recolor !== null : !recolor || recolor.namesPart || recolor.preserve !== null || recolor.destinationText !== groups.colour) return null;
  return Object.freeze({ noun: groups.noun!, wording, source, recolor });
}

const PRODUCT_NAME = new RegExp(`\\b(?:${SUBJECT_PRODUCT_NOUN_SOURCE.replace('products?|items?|', '')})\\b`, 'u');

/** The thing a request to recolour or relight the subject names ("bottle", "mug"), or null: a thing is never a person. */
export function namedThingV1(text: string): string | null {
  const everyday = readNamedObjectRequestV1(text);
  if (everyday) return everyday.noun;
  const changes = readSubjectBackgroundRequest(text, 'local')?.some(request => request.target === 'subject' && !request.recolor?.namesPart
    && !request.operations.some(operation => operation.kind === 'frame-subject' || operation.kind === 'floor-shadow'));
  return changes ? PRODUCT_NAME.exec(stripConversationalEdgesV1(text))?.[0] ?? null : null;
}

type Pixels = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;
/** Largest channel difference between a pixel and the backdrop beside it that is still backdrop: shading and codec noise. */
const BACKDROP_TOLERANCE = 28;

/** Everything that is not backdrop, or null when the two sides of the photo do not show one plain backdrop to compare with. */
function foregroundOf({ width, height, data }: Pixels): Uint8Array | null {
  const edge = (x: number, y: number): Rgb => {
    const sum = [0, 0, 0];
    for (let i = 0; i < 3; i++) for (let c = 0; c < 3; c++) sum[c]! += data[(y * width + (x === 0 ? i : x - i)) * 4 + c]! / 3;
    return sum as unknown as Rgb;
  };
  const apart = (a: Rgb, b: Rgb) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
  const mask = new Uint8Array(width * height);
  let above = null as readonly [Rgb, Rgb] | null;
  let breaks = 0;
  for (let y = 0; y < height; y++) {
    const left = edge(0, y), right = edge(width - 1, y);
    // A floor line is one step down the sides; an object or a busy scene at the edge makes many, or two unlike sides.
    if (apart(left, right) > 40 || above && (apart(left, above[0]) > 12 || apart(right, above[1]) > 12)) breaks++;
    above = [left, right];
    for (let x = 0; x < width; x++) {
      const along = x / (width - 1), p = (y * width + x) * 4;
      const away = Math.max(...[0, 1, 2].map(c => Math.abs(data[p + c]! - left[c]! * (1 - along) - right[c]! * along)));
      if (away > BACKDROP_TOLERANCE) mask[y * width + x] = 1;
    }
  }
  return breaks > Math.max(2, height * 0.03) ? null : mask;
}

/** A full-size matte as one 0 or 1 per pixel of the small sample the checks below read. */
export function namedProductV1(sample: Pixels, matte: Uint8Array, matteWidth: number, matteHeight: number): Uint8Array {
  const { width, height } = sample;
  const product = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = Math.floor((y + 0.5) * matteHeight / height) * matteWidth + Math.floor((x + 0.5) * matteWidth / width);
    if (matte[at]! >= 128) product[y * width + x] = 1;
  }
  return product;
}

/**
 * Whether the main product the cutout found can be the object the words name, as far as pixels tell. `several`: the photo
 * shows more than one thing, so the words may mean another. `busy-backdrop`: the backdrop cannot be read, so Ask cannot
 * check for a second object. `other-colour`: the words give a colour the product does not have. `no-change`: the product
 * is too dark or too light for the change to show. `unknown` never claims the object is the one named, only that nothing
 * says otherwise, so the reply names what was changed instead.
 */
export function namedObjectFitV1(input: Readonly<{ request: NamedObjectRequestV1; sample: Pixels; subject: Uint8Array; width: number; height: number }>)
  : 'several' | 'busy-backdrop' | 'other-colour' | 'no-change' | 'unknown' {
  const { request, sample, subject } = input;
  const { width, height, data } = sample;
  const product = namedProductV1(sample, subject, input.width, input.height);
  const foreground = width >= 8 ? foregroundOf(sample) : null;
  if (!foreground) return 'busy-backdrop';
  const pieces = (mask: Uint8Array) => labelComponents(dilate(mask, width, height, 1), width, height).components
    .filter(part => part.pixels >= Math.max(12, width * height * 0.0015)).length;
  // The foreground is also counted alone: a cutout can join two objects into one piece, as after a kept edit.
  if (pieces(Uint8Array.from(product, (value, i) => value || foreground[i]!)) > 1 || pieces(foreground) > 1) return 'several';
  const wanted = request.source ? srgb8ToLab(...request.source) : null;
  const wantedChroma = wanted ? Math.hypot(wanted.a, wanted.b) : 0;
  const darker = /\b(?:darken|dim|darker|dimmer)\b/u.test(request.wording);
  const lighter = /\b(?:brighten|lighten|brighter|lighter)\b/u.test(request.wording);
  let total = 0, matching = 0, movable = 0;
  for (let i = 0; i < product.length; i++) {
    if (!product[i]) continue;
    total++;
    const { l, a, b } = srgb8ToLab(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
    if (darker ? l > 8 : lighter ? l > 5 && l < 96 : l > 5) movable++;
    if (!wanted) continue;
    const chroma = Math.hypot(a, b);
    const hueApart = Math.abs((Math.atan2(b, a) - Math.atan2(wanted.b, wanted.a)) * 180 / Math.PI);
    if (wantedChroma <= 12 ? chroma <= 16 && Math.abs(l - wanted.l) <= 35 : chroma > 12 && Math.min(hueApart, 360 - hueApart) <= 45) matching++;
  }
  if (total === 0) return 'several';
  if (wanted && matching < total * 0.25) return 'other-colour';
  return !request.recolor && movable < total * 0.1 ? 'no-change' : 'unknown';
}

/**
 * Whether the product's own colours look like a person: skin near the top of something mostly another colour. A second
 * look after the people model, which misses some figures. It also stops at a wooden lid, where asking costs one click.
 */
export function namedProductLooksLikePersonV1(sample: Pixels, product: Uint8Array): boolean {
  const { width, data } = sample;
  const first = product.indexOf(1), last = product.lastIndexOf(1);
  if (first < 0) return false;
  const top = Math.floor(first / width), upper = top + (Math.floor(last / width) + 1 - top) * 0.35;
  let total = 0, skin = 0, above = 0, skinAbove = 0;
  for (let i = first; i <= last; i++) {
    if (!product[i]) continue;
    const { l, a, b } = srgb8ToLab(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
    const chroma = Math.hypot(a, b), hue = Math.atan2(b, a) * 180 / Math.PI;
    const isSkin = l >= 20 && l <= 92 && chroma >= 10 && chroma <= 42 && hue >= 38 && hue <= 78;
    total++;
    if (isSkin) skin++;
    if (Math.floor(i / width) >= upper) continue;
    above++;
    if (isSkin) skinAbove++;
  }
  return skinAbove > 0 && skinAbove >= above * 0.12 && skin <= total * 0.5;
}

/** Whether a prepared recolour would be seen: it covers most of the product (not only the tea in a white mug) and moves its colour. */
export function namedRecolorShowsV1({ prepared, destination, sample, product, width, height }: Readonly<{
  prepared: Readonly<{ alpha8: Uint8Array }>; destination: Rgb; sample: Pixels; product: Uint8Array; width: number; height: number }>): boolean {
  const paint = namedProductV1(sample, prepared.alpha8, width, height);
  let total = 0, painted = 0, moved = 0;
  for (let i = 0; i < product.length; i++) {
    if (!product[i]) continue;
    total++;
    if (!paint[i]) continue;
    painted++;
    moved += deltaE2000Srgb8(sample.data[i * 4]!, sample.data[i * 4 + 1]!, sample.data[i * 4 + 2]!, ...destination);
  }
  return painted > 0 && painted >= total * 0.5 && moved / painted >= 8;
}
