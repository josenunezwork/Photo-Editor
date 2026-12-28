import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { readPlace } from './places';
import { saysWordsToWrite } from './spokenWords';
import { readColor } from './tableValues';

/**
 * The command a sentence means by its amount or its place, when these say more than its other words: "soften the
 * selection by 5 px", "darken the upper third". Every word has to be understood, so "make her dress 20% darker" stays with
 * the readers of things in the photo.
 */

const PHOTO = 'photo|photos|photograph|picture|pictures|image|pic|shot|drawing|painting|scan|everything|it';
const FILLER = new Set((`${PHOTO}|a|an|the|this|that|these|my|our|its|one|please|with|to|by|at|of|on|in|for|and|is|are|be|so|as|i|we|me|you|want|would|should|like|think|could|can|have|need|do|just|only|now|then|than|about|around|roughly|approximately|nearly|almost|some|bit|little|touch|tad|lot|much|way|far|`
  + 'make|makes|give|get|set|put|turn|change|whole|entire|more|less|very|really|again|up|down|increase|increased|reduce|reduced|decrease|decreased|raise|lower|lowered|bring|pull|push|kindly|perhaps|maybe|value|amount|percent|px|pixel|pixels|stop|stops|ev|degree|degrees|deg|over|right|left|side|if').split('|'));
const says = (text: string, more: string): boolean => {
  const known = new Set(more.split('|'));
  return (text.replace(/#[0-9a-f]{3,6}\b/gu, ' ').match(/[a-z]+(?:'[a-z]+)?/gu) ?? []).every(word => FILLER.has(word) || known.has(word));
};
const without = (text: string, part: string): string => text.replace(part, ' ');

interface Rule { readonly needs: readonly RegExp[]; readonly words: string; readonly id: string }
const SHARE = /\d%/u, PIXELS = /\d ?(?:px|pixels?)?\b(?!%)/u, SELECTION = /\bselection\b/u;
const LIGHT = 'bright|brighter|brighten|brightness|light|lighter|lighten|dark|darker|darken';
const RULES: readonly Rule[] = [
  { needs: [/\b(?:same|again)\b/u, /\b(?:tall|taller|wide|wider|upright|sideways|story|banner|header|portrait|landscape|square)\b/u], words: 'same|again|thing|one|post|design|card|but|tall|taller|wide|wider|upright|sideways|story|banner|header|portrait|landscape|square|size|version', id: 'editor.image.same-in-another-size' },
  { needs: [/\bopacity|opaque|transparen|see[- ]through/u, /\d/u], words: 'opacity|opaque|transparent|transparency|see|through|layer', id: 'editor.layer.set-opacity' },
  { needs: [SELECTION, PIXELS, /\b(?:feather|soft|soften|softer)\b/u], words: 'selection|feather|soft|soften|softer|edge|edges', id: 'editor.select.feather' },
  { needs: [SELECTION, PIXELS, /\b(?:grow|bigger|larger|expand|enlarge|wider)\b/u], words: 'selection|grow|bigger|larger|expand|enlarge|wider', id: 'editor.select.grow' },
  { needs: [SELECTION, PIXELS, /\b(?:shrink|smaller|contract|narrower|tighter)\b/u], words: 'selection|shrink|smaller|contract|narrower|tighter', id: 'editor.select.shrink' },
  { needs: [/\d ?(?:stops?|ev)\b|\bev [-+]?\d/u], words: `exposure|expose|exposed|${LIGHT}`, id: 'editor.image.exposure' },
  { needs: [/\bexposure\b/u, /\d(?![\d.]*%)/u], words: 'exposure|minus|plus', id: 'editor.image.exposure' },
  { needs: [SHARE, /\b(?:bright|light|dark)/u], words: LIGHT, id: 'editor.image.brightness-contrast' },
  { needs: [SHARE, /\bcontrast\b/u], words: 'contrast', id: 'editor.image.brightness-contrast' },
  { needs: [SHARE, /\b(?:warm|cool|cold)/u], words: 'warm|warmer|warmth|cool|cooler|cold|colder', id: 'editor.image.color-temperature' },
  { needs: [SHARE, /\b(?:shadows|highlights)\b/u], words: `shadows|highlights|lift|${LIGHT}`, id: 'editor.image.shadows-highlights' },
  // "Make it twice as big" may mean the chosen layer; the photo or its size has to be named.
  { needs: [/\d% (?:as|smaller|bigger|larger|(?:of )?(?:the|its) (?:original )?size|size)\b/u, /\b(?:photo|photograph|picture|image|pic|shot|size|resize|scale|shrink|enlarge)\b|^(?!.*\bit\b)/u], words: 'size|big|large|smaller|bigger|larger|resize|scale|shrink|enlarge|original|high|wide|tall', id: 'editor.image.image-size' },
  { needs: [/\d/u, /\bskin\b/u, /\b(?:soft|smooth)/u], words: 'skin|soft|soften|smooth|softer|smoother|strength', id: 'editor.filter.smooth-skin' },
  { needs: [/\bdither/u, /\d+ colors\b/u], words: 'dither|dithered|dithering|colors', id: 'editor.image.dither-floyd-steinberg' },
  { needs: [SHARE, /\bvignette\b/u], words: 'vignette|stronger|weaker|softer|good|deal|strong', id: 'editor.filter.vignette' },
  { needs: [/\d ?(?:px|pixels?)/u, /\bblur/u], words: 'blur|blurred|blurry|blurrier', id: 'editor.filter.gaussian-blur' },
];
/** What can be done to one part of the photo with no more said than the part. */
const ON_A_PART: readonly (readonly [RegExp, string, string])[] = [
  [/\b(?:bright|light|dark)/u, LIGHT, 'editor.image.brightness-contrast'], [/\bcontrast\b/u, 'contrast', 'editor.image.brightness-contrast'],
  [/\b(?:warm|cool)/u, 'warm|warmer|cool|cooler', 'editor.image.color-temperature'], [/\bblur/u, 'blur|blurred|blurry', 'editor.filter.gaussian-blur'],
  [/\bpixel(?:ate|ize)/u, 'pixelate|pixelize', 'editor.filter.pixelize'], [/\bsharp/u, 'sharpen|sharper', 'editor.filter.sharpen'],
];

/** "Crop 10% off the top". */
export const CUT_OFF = /\b(?:crop|cut|trim)\b.*?\b(\d+(?:\.\d+)?) ?(%|px|pixels?) (?:off|away|from) (?:of |from )?(?:the )?(top|bottom|left|right)\b/u;

/** `text`: the sentence with its amounts in figures; `sentence`: as it was typed. */
export function commandForAmounts(commands: readonly PaletteCommand[], text: string, sentence: string): PaletteCommand | null {
  const command = (id: string) => commands.find(entry => entry.id === id) ?? null;
  if (saysWordsToWrite(sentence) && !/\b(?:change|replace|edit|rename|correct|remove|delete|badge|code|layer (?:called|named)|copy|size)\b/iu.test(sentence) && /^\W*(?:.{0,60}\b)?(?:write|wite|put|add|type|place|insert)\b|\btext\b.*\b(?:says|saying)\b/iu.test(sentence)) return command('editor.layer.add-text-layer');
  if (/^(?:please )?(?:rename (?:it|(?:the|this|my) layer) (?:to|as) |(?:call|name) (?:it|(?:the|this|my) layer) )/iu.test(sentence.trim())) return command('editor.layer.rename-layer');
  const zoom = /^zoom (?:(?:in|out) )?(?:to |at )?(\d+(?:\.\d+)?)%$/u.exec(text);
  if (zoom) return command(zoom[1] === '100' ? 'editor.view.actual-size' : Number(zoom[1]) > 100 ? 'editor.view.zoom-in' : 'editor.view.zoom-out');
  const turned = /(-?\d+(?:\.\d+)?) ?(?:°|degrees?\b|deg\b)/u.exec(text);
  if (turned && /\b(?:turn|rotate|tilt|straighten|level|left|right|clockwise)/u.test(text) && says(text, 'rotate|rotated|tilt|tilted|straighten|level|horizon|clockwise|counterclockwise|anticlockwise|counter|anti|cw|ccw')) {
    const degrees = Math.abs(Number(turned[1])), left = Number(turned[1]) < 0 || /\b(?:left|ccw|counter-?clockwise|anti-?clockwise)\b/u.test(text);
    return command(degrees === 180 ? 'editor.image.rotate-180' : degrees === 90 ? `editor.image.rotate-90-${left ? 'ccw' : 'cw'}` : degrees <= 45 ? 'tool-options:crop:straighten' : 'editor.image.rotate-by-angle');
  }
  const rule = RULES.find(({ needs, words }) => needs.every(need => need.test(text)) && says(text, words));
  if (rule) return command(rule.id);
  if (/^(?:put |add |give |make )?(?:(?:it|the (?:photo|picture|image)) )?(?:an? )?(?:[a-z]+ ){1,2}(?:frame|border|edge|margin)\b/u.test(text) && /\d/u.test(text) && readColor(text) && !SELECTION.test(text) && says(text.replace(/\b[a-z]+ (?=frame|border|edge|margin)/u, ''), 'frame|border|edge|margin|wide|thick|every|each|all|sides|dark|light')) return command('editor.image.canvas-size');
  if (CUT_OFF.test(text) && says(text, 'crop|cut|trim|off|away|from|top|bottom')) return command('editor.image.crop-to-box');
  const place = readPlace(text);
  if (!place || !place.isPart && !/^(?:in|at|on|along|across) /u.test(place.said)) return null;
  const rest = without(text, place.said);
  if (/^select\b/u.test(rest) && says(rest, 'select')) return command('editor.select.rectangle');
  if (/ (?:half|third|quarter)$/u.test(place.name) && /\b(?:crop|cut|trim)\b.*\b(?:off|away)\b/u.test(rest) && says(rest, 'crop|cut|trim|off|away')) return command('editor.image.crop-to-box');
  const found = ON_A_PART.find(([needs, words]) => needs.test(rest) && says(rest, words));
  return found ? command(found[2]) : null;
}
