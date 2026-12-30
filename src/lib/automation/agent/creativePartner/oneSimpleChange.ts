import { SUBJECT_PRODUCT_NOUN_SOURCE } from '@/lib/automation/agent/creativePartner/regions/subjectNouns';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';

/** Words that name no part, no condition and no second wish. "Only", "not", "until" and "and" are never among them, nor a word the panel's reader stumbles over ("pic", "my", "quite"). */
const FILLER = new Set(('a an the this that it its is looks look looking seems photo picture image shot whole entire overall make give get turn put place '
  + 'bit little touch tad slightly slight some much lot of really very way please gently subtle in into to on by').split(' '));
const COLOR = '(?:yellow|orange|red|pink|magenta|purple|blue|green)', THING = `(?:(?:main )?(?:subject|object|person)|${SUBJECT_PRODUCT_NOUN_SOURCE})`, SHARE = '(?:\\d{1,2} ?%|\\d{1,2} percent)';
const MORE = '(?:more|less|add|increase|raise|boost|reduce|lower|decrease)', RATIO = '(?:square|\\d{1,2} ?(?::|x) ?\\d{1,2})(?: (?:portrait|landscape|ratio|format))?';
/** One job each, which the panel does by itself and does right. What it answers with a question or a tool by hand is not here. */
const SIMPLE_CHANGES = [
  '(?:too |still too |not so |not as |not that |as )?(?:bright|dark|warm|cool|cold|flat|dull|saturated|washed out)', `too ${COLOR}`, `(?:more|less) (?:bright|warm|cool|saturated|vivid|vibrant|colorful|punchy|${COLOR})`,
  `(?:${SHARE} )?(?:brighter|lighter|darker|warmer|cooler)`, 'brighten(?: up)?|lighten(?: up)?|darken|warm up|cool down|punchier|sharpen|sharper|crisper',
  `${MORE} (?:contrast|saturation|vibrance|color|colors|clarity|sharpness)(?: ${SHARE})?`, `${SHARE} (?:more|less) (?:contrast|saturation|color)`, '(?:colors )?pop(?: more)?',
  'black and white|black & white|b&w|monochrome|gr[ae]yscale|sepia|vintage', '(?:add )?(?:soft )?vignette', '(?:add )?(?:film )?grain', '(?:reduce|remove|less) (?:noise|grain)|denoise',
  '(?:brighten|lighten|lift|darken|deepen) shadows|(?:lower|reduce|recover) highlights', 'straighten(?: horizon)?|level(?: horizon)?|crooked|tilted',
  '(?:auto )?enhance|auto(?:matic)?(?: (?:fix|correct|tone|color|colors|contrast|levels))?|better|improve|(?:fix|correct) (?:colors?|white balance|light|lighting|exposure|perspective)|auto white balance',
  `crop ${RATIO}|${RATIO}(?: crop)?`, '(?:resize |scale )?(?:down )?\\d{2,5} ?(?:px |pixels? )?(?:wide|high|tall)', '(?:upscale|enlarge)(?: \\dx)?',
  '(?:remove|delete|erase|cut out|blur) background|blurry background|blurred background|background blurred', `cut out ${THING}`, `(?:add )?(?:soft )?(?:drop |contact |floor )?shadow(?: (?:under|below|beneath|underneath) ${THING})?`,
].map(form => new RegExp(`^(?:${form})$`, 'u'));
/** Measured against the edit before, which only the panel knows. */
const THAN_BEFORE = /^(?:even|still) (?!too )| (?:(?:than|as) (?:before|last time)|instead|again)$/gu;
const BACKGROUND_COLOR = /^(?:change |with |against )?(?:(.+) background|background (.+))$/u;

/** The whole sentence is one change of the whole photo, its background or its size, with nothing left over. Any word it does not know counts as left over. */
export function isOneSimpleChange(sentence: string): boolean {
  const said = stripConversationalEdgesV1(sentence).toLowerCase().replace(/'s\b/gu, ' is').replace(/colour/gu, 'color').replace(/[.!?]+$/u, '');
  const core = said.split(/\s+/u).filter(word => !FILLER.has(word)).join(' ').replace(THAN_BEFORE, '');
  if (SIMPLE_CHANGES.some(form => form.test(core))) return true;
  const color = BACKGROUND_COLOR.exec(core), name = color?.[1] ?? color?.[2];
  return name !== undefined && resolveBackgroundColourName(name) !== null;
}
