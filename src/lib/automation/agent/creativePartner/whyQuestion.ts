import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { isBrightEnough } from './measuredEnhancement';
import { whiteBalanceOf } from './namedProblems';
import { linear, type PhotoStatistics } from './photoStatistics';
import { repairAskSpellingV1 } from './spellingRepair';

export type WhyQualityV1 = 'gray' | 'dark' | 'bright' | 'yellow' | 'blue' | 'green' | 'pink' | 'blurry';
export type WhyQuestionV1 = Readonly<{ quality: WhyQualityV1; /** About somebody in the photo, not the photo. */ person: boolean }>;

const QUALITIES: readonly (readonly [WhyQualityV1, RegExp])[] = [
  ['gray', /^(?:gr[ae]y(?:ish)?|dull|flat|drab|lifeless|washed[- ]out|hazy|foggy|milky|pale|faded|colou?rless)$/u],
  ['dark', /^(?:dark|dim|gloomy|underexposed|shadowy)$/u],
  ['bright', /^(?:bright|overexposed|blown[- ]out|light|white)$/u],
  ['yellow', /^(?:yellow(?:ish)?|orange|warm|brown(?:ish)?)$/u],
  ['blue', /^(?:blue|bluish|cold|cool)$/u],
  ['green', /^green(?:ish)?$/u],
  ['pink', /^(?:pink(?:ish)?|magenta|purple|red(?:dish)?)$/u],
  ['blurry', /^(?:blurry|blurred|soft|fuzzy|unsharp|out of focus)$/u],
];
const PHOTO = '(?:(?:the|this|that|my) (?:whole )?(?:photo|image|picture|pic|shot|light|lighting|colou?rs?)|it(?: all)?|this|that|everything)';
const PERSON = '(?:she|he|they|i|we|(?:the|this|that|my|her|his|their|our) (?:person|people|man|woman|girl|boy|child|kid|baby|bride|groom|couple|model|friend|mother|mom|father|dad|daughter|son|wife|husband|faces?|skin))';
const LOOKS = '(?:look(?:s|ing)?|appear(?:s|ing)?|seem(?:s|ing)?|turn(?:ed)? out|c[ao]me out)';
const WHY = new RegExp(`^(?:why|how come|what makes)(?:'s|'re| is| are| am| does| do| did| has| have)? (?:${PHOTO}|(?<person>${PERSON}))(?:'s|'re| is| are| am)?(?: ${LOOKS})?`
  + `(?: (?:so|too|very|really|all|that|this|a (?:bit|little)|kind of|kinda|rather|quite|much))* (?<quality>[a-z -]+?)(?: (?:here|now|in (?:this|the) (?:photo|picture|image)))?$`, 'u');

/** "Why is it so gray?", "how come she looks so dark?": what somebody wonders about, or null for any other words. */
export function readWhyQuestionV1(text: string): WhyQuestionV1 | null {
  const asked = WHY.exec(stripConversationalEdgesV1(repairAskSpellingV1(text).text))?.groups;
  const quality = asked && QUALITIES.find(([, words]) => words.test(asked.quality!))?.[0];
  return quality ? { quality, person: asked.person !== undefined } : null;
}

/** The answer in one or two sentences, and the request that mends it, in words Ask serves on the device. */
export type WhyAnswerV1 = Readonly<{ answer: string; mend: Readonly<{ label: string; text: string }> }>;
const say = (answer: string, label: string, text: string): WhyAnswerV1 => ({ answer, mend: { label, text } });

const LIGHT_NAMES = { yellow: 'yellow', blue: 'blue', green: 'green', pink: 'pink' } as const;
const LIGHT_CAUSES = { yellow: 'Lamps and evening sun do that.', blue: 'Shade and an overcast sky do that.', green: 'Fluorescent tubes and light through leaves do that.', pink: 'Some lamps and a wrong white balance do that.' } as const;
/** Less than this, in thousandths of the white balance, nobody sees. */
const SEEN_CAST = 60;

/** Only what the numbers show: where they do not bear the person out, the answer says that, and still offers the change. */
export function answerWhyV1({ quality, person }: WhyQuestionV1, stats: PhotoStatistics): WhyAnswerV1 {
  if (quality === 'blurry') return say('That happens when the focus lies elsewhere or something moves. Sharpening helps a little, but does not bring the focus back.', 'Sharpen', 'Make it sharper');
  if (quality === 'dark' || quality === 'bright') return whyLight(quality, person, stats);
  if (quality === 'gray') {
    const darkest = linear(Math.max(0, (stats.safeShadowByte ?? 0) - 1) / 255), clear = (text: string) => say(text, 'Clear It Up', 'It looks gray');
    if (darkest >= 0.02) return clear('Nothing in it is really black: its darkest parts are gray, as haze, glare or a dusty lens makes them.');
    if (stats.highlightChannel < 0.85) return clear('Nothing in it is close to white, so the light parts look gray.');
    if ((stats.meanChroma ?? 1) < 0.05) return say('Its light is fine, but its colors are weak.', 'More Color', 'Make it more vibrant');
    return clear('It has real black, real white and color. What looks gray is the middle between them, and more contrast sets that apart.');
  }
  const [temperature, tint] = stats.lightColor ? whiteBalanceOf(...stats.lightColor) : [0, 0];
  const cast = quality === 'yellow' ? -temperature : quality === 'blue' ? temperature : quality === 'green' ? tint : -tint;
  const name = LIGHT_NAMES[quality], mend: readonly [string, string] = [`Take Out the ${name[0]!.toUpperCase()}${name.slice(1)}`, `It looks ${quality === 'pink' ? 'magenta' : name}`];
  return cast >= SEEN_CAST ? say(`The light on it was ${name}, so even white and gray things look ${name}. ${LIGHT_CAUSES[quality]}`, ...mend)
    : say(`White and gray things in it are close to neutral, so the ${name} comes from the things themselves, not from the light.`, ...mend);
}

function whyLight(quality: 'dark' | 'bright', person: boolean, stats: PhotoStatistics): WhyAnswerV1 {
  if (person) {
    const mend: readonly [string, string] = quality === 'dark' ? ['Brighten the Person', 'Make the person brighter'] : ['Darken the Person', 'Make the person darker'];
    const own = stats.subjectMedianLuminance;
    if (quality === 'bright') return say('More light fell there than on the rest, or the whole photo is bright.', ...mend);
    if (own !== undefined && own < stats.medianLuminance * 0.7) return say('Less light fell there than on what is around. The camera set itself for the brighter part.', ...mend);
    return stats.highlightChannel >= 0.9 ? say('The photo has bright parts, and the camera set itself for those. What lies in shade came out dark.', ...mend)
      : say('The whole photo got too little light: nothing in it is close to white.', 'Brighten It', 'It is too dark');
  }
  if (quality === 'bright') {
    return stats.highlightChannel >= 0.99 && !stats.standsOnWhite ? say('It got too much light: its brightest parts are cut off to plain white.', 'Darken It', 'It is too bright')
      : say(stats.standsOnWhite ? 'A large part of it is a white ground. That can stay white while the rest gets darker.' : 'Its brightest parts still have detail. Most of it simply lies in the lighter half.', 'Darken It', 'It is too bright');
  }
  if (isBrightEnough(stats)) return say('It measures bright: most of it lies in the lighter half. Only its shadows are dark.', 'Lift the Shadows', 'Lift the shadows');
  const missing = Math.round(Math.log2(0.92 / Math.max(0.01, linear(stats.highlightChannel))) * 2) / 2;
  return missing >= 0.5 ? say(`It got too little light: even its brightest parts are about ${missing === 0.5 ? 'half a stop' : missing === 1 ? 'one stop' : `${missing} stops`} below white.`, 'Brighten It', 'It is too dark')
    : say('It has bright parts, but most of it lies in shadow. The camera set itself for the bright parts.', 'Brighten It', 'It is too dark');
}
