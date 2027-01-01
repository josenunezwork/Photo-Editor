import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';

/**
 * What Ask says to a request the device cannot do, naming the nearest thing that can. Each line is one plain
 * sentence and names a tool or a request that exists; a line that names nothing real is worse than the plain refusal.
 */
export const NEAREST_ON_DEVICE_COPY = Object.freeze({
  redEye: 'To fix red eyes, select around each eye, then use Remove Red-eye in the Edit menu.',
  reshape: 'To reshape a face or body by hand, use Liquify in the toolbar.',
  face: 'Changing a face needs the image engine; Liquify in the toolbar can reshape it by hand.',
  snow: 'Snow needs the image engine; here I can make it look like winter.',
  newContent: 'New things in the photo need the image engine; here I can change its light and color.',
  newScene: 'A new scene needs the image engine; here I can do a plain white or a blurred background.',
  anotherSize: 'For the same picture tall, wide or square, use Same in Another Size in the Image menu.',
  collage: 'To put photos together in one picture, use Photo Collage in the File menu.',
});

const PERSON = '(?:me|him|her|them|us|my|his|their|our|the (?:person|man|woman|girl|boy|guy|kid|child|model|people))';
const OUTFIT_CHANGE_RE = /\b(?:change|turn|swap|switch|replace) (?:(?:her|his|their|my|the) )?(?:outfit|clothes|clothing|shirt|dress|jacket|coat|sweater|pants|jeans|skirt|hat)(?:\s+(?:to|into|for|with)\s+(.+))?$/iu;
const EXTRA_GARMENT_COLORS = /^(?:burgundy|maroon|mustard|terracotta|sage(?: green)?|forest green|olive green|crimson|emerald|indigo|plum|khaki)$/u;

function isColorDestination(raw: string): boolean {
  const dest = raw.trim().toLowerCase()
    .replace(/^(?:an? )?(?:(?:darker|lighter|brighter|deeper|richer|softer|paler|muted|vibrant|warm|cool) )+/u, '')
    .trim();
  if (!dest || /^(?:transparent|clear|alpha|png|plain|studio|clean studio)$/u.test(dest)) return false;
  return /^#(?:[\da-f]{3}|[\da-f]{6})$/u.test(dest) || EXTRA_GARMENT_COLORS.test(dest) || resolveBackgroundColourName(dest) !== null;
}

const NEAREST: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:(?:make|do|give me|now) )?(?:it |this |that )?(?:the )?(?:same|again)(?: (?:again|thing|one|post|design|card|picture|photo))?,? (?:but |as |for |in )?(?:an? )?(?:tall(?:er)?|wide(?:r)?|upright|sideways|square|story|banner|header|portrait|landscape)(?: (?:one|version|size|format))?$/iu, NEAREST_ON_DEVICE_COPY.anotherSize],
  [/\bred[- ]?eyes?\b/iu, NEAREST_ON_DEVICE_COPY.redEye],
  [new RegExp(`\\b(?:make|making) ${PERSON} (?:look )?(?:a (?:bit|little) )?(?:thinner|slimmer|skinnier|taller|shorter|fatter|bigger|smaller)\\b|\\b(?:slim|thin) ${PERSON}(?: down)?\\b`, 'iu'), NEAREST_ON_DEVICE_COPY.reshape],
  [new RegExp(`\\b(?:open|close) ${PERSON} eyes\\b|\\bmake ${PERSON} (?:smile|laugh|look happ(?:y|ier))\\b|\\b(?:add|give \\w+) a smile\\b|\\bchange ${PERSON} (?:face|expression|hair ?style)\\b|\\bremove (?:the |my |his |her )?wrinkles\\b`, 'iu'), NEAREST_ON_DEVICE_COPY.face],
  [/^(?:add|put in|make it) (?:some )?snow(?:ing|y)?\b/iu, NEAREST_ON_DEVICE_COPY.snow],
  [/^(?:add|put in|insert|draw|paint in) (?:an? |some |the )?(?:rainbow|rain|fog|mist|sun|sunshine|moon|stars?|birds?|clouds?|people|person|flowers?|fireworks|lens flare|butterfl(?:y|ies)|trees?|reflection)\b/iu, NEAREST_ON_DEVICE_COPY.newContent],
  [/\b(?:in(?:to)? (?:one|a single) (?:photo|picture|image|frame|page|grid|collage)|(?:photo |picture )?collage|contact sheet|photos? side by side|(?:two|three|four|five|six|\d+) (?:[\p{L}-]+ )?(?:photos?|pictures?|images?|views?|shots?) (?:together|in one|into one|on one page))\b/iu, NEAREST_ON_DEVICE_COPY.collage],
  [/\b(?:put|place|set|show) (?:it|this|that|them|the \w+) (?:on|in|onto|at|against) (?:an?|the|some) (?!(?:new |own |separate )?layer\b|frame\b|border\b|(?:very )?(?:top|bottom|left|right|cent(?:er|re)|middle|front|back|side|corner|edge)\b|(?:\w+ ){0,2}(?:background|backdrop)\b)\w+/iu, NEAREST_ON_DEVICE_COPY.newScene],
];

/** A folder is never a scene. "Put both in my project", "save it on my desktop" files a picture where that ends the wish; an album cover stays a place. */
const FILED_RE = /\bfolders?\b|\b(?:put|place|set|show|save|move|keep|store) .+ (?:on|in|into|onto|to) (?:(?:an?|the|some|my|our|this|that|another) (?:[\w-]+ )?(?:project|album|catalog(?:ue)?)s?|(?:the|my|our) desktop|(?:my|our) (?:computer|library))(?: (?:called|named) .+|,? please)?\W*$/iu;
export const asksToFileV1 = (wording: string): boolean => FILED_RE.test(wording);

/** The nearest on-device answer for a request the device cannot do, or null when none of these is about it. */
export function describeNearestOnDeviceV1(wording: string): string | null {
  const text = stripConversationalEdgesV1(wording);
  const direct = NEAREST.find(([pattern]) => pattern.test(text))?.[1];
  if (direct) return direct === NEAREST_ON_DEVICE_COPY.newScene && asksToFileV1(text) ? null : direct;
  const outfit = OUTFIT_CHANGE_RE.exec(text);
  if (outfit && (!outfit[1] || !isColorDestination(outfit[1]))) return NEAREST_ON_DEVICE_COPY.newContent;
  return null;
}
