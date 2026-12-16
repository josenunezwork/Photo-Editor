/** The longest object name a paid removal request carries; the full frame-edge wording still fits beside it. */
export const REMOVAL_TARGET_MAX_CHARS = 60;

const QUOTED_RE = /"[^"]*"|“[^”]*”|‘[^’]*’|(?<![\p{L}\p{N}])'[^']*'(?![\p{L}\p{N}])/gu;
const LEADING_WORDS_RE = /^(?:(?:all|both|of|the|an?|this|that|these|those|my|our|his|her|their|your)\s+)+/iu;
const SHADOW_TAIL_RE = /,?\s+(?:and|with|plus|including)\s+(?:(?:its|their|the|any|an?)\s+)?(?:(?:cast|drop|soft|contact|attached)\s+)*shadows?$/iu;
const SIDE = '(?:(?:far|upper|lower|top|bottom|middle)[- ]+)?(?:left|right)(?:[- ]hand)?';
const PHOTO = '(?:photo|photograph|image|picture|frame)';
/** The request is sent with a crop, so a place in the whole photo would point at the wrong part of it. */
const PHOTO_PLACE_TAIL_RE = new RegExp(`,?\\s+(?:(?:in|on|at|to|near)\\s+(?:the\\s+)?${SIDE}(?:\\s+(?:corner|side|edge|part))?(?:\\s+of\\s+(?:the|this)\\s+${PHOTO})?|(?:in|on|at)\\s+(?:the\\s+)?(?:top|bottom|centre|center|middle|corner)\\s+of\\s+(?:the|this)\\s+${PHOTO}|(?:in|on)\\s+(?:the|this)\\s+${PHOTO})$`, 'iu');
const PHOTO_PLACE_LEAD_RE = /^(?:upper|lower|top|bottom)[- ](?:left|right)(?:[- ]hand)?\s+(?=\S+\s+\S)/iu;

const PLACE_RE = /,?\s+(?:(?:lying|sitting|standing|resting|hanging|coiled|placed|located|overlaid|printed|attached|stuck)\s+)?(?:on|in|at|near|beside|by|behind|under|above|below|over|across|against|inside|around|next\s+to|(?:to\s+the\s+)?(?:left|right|front|top)\s+of)\s.*$/iu;
const MODIFIER_RE = /,?\s+(?:with|holding|containing|showing|reading|saying|that|which|who|lying|sitting|standing|resting|hanging|coiled|placed|overlaid|printed|attached)\s.*$/iu;
const DANGLING_RE = /[\s,;:-]+(?:and|or|with|of|on|in|at|by|the|an?|holding|its|their|to)$/iu;

/** Runs `edit` on the text with quoted lettering set aside, so a word or full stop inside quotes is never a break. */
function outsideQuotes(text: string, edit: (bare: string) => string): string {
  const quotes: string[] = [];
  const bare = text.replace(QUOTED_RE, quote => `${String.fromCharCode(0xE100 + quotes.push(quote) - 1)}`);
  return edit(bare).replace(/([-])/gu, (_, mark: string) => quotes[mark.charCodeAt(0) - 0xE100] ?? '');
}

/** The object's name alone: no article, no trailing shadow (the request asks for that itself), no place in the photo. */
export function cleanRemovalTarget(raw: string): string {
  let text = raw.replace(/[-\r\n\t]+/gu, ' ').replace(/\s+/gu, ' ').trim();
  for (let before = ''; before !== text;) {
    before = text;
    text = text.replace(/^[\s,;:.!?]+|[\s,;:.!?]+$/gu, '').replace(LEADING_WORDS_RE, '')
      .replace(SHADOW_TAIL_RE, '').replace(PHOTO_PLACE_TAIL_RE, '').replace(PHOTO_PLACE_LEAD_RE, '');
  }
  return text;
}

/**
 * Shortens a name where a person would pause: first its place ("on the counter"), then its description ("holding two
 * brushes"), then whole words. Each "and" part is cut on its own, so a second object is not lost with the first one's
 * place. It never answers with a stand-in: a request that says "the marked object" came back unchanged or lost a
 * neighbour on 4 of 9 saved calls, and no named request did.
 */
export function shortenRemovalTarget(raw: string, max = REMOVAL_TARGET_MAX_CHARS): string {
  const text = cleanRemovalTarget(raw);
  if (text.length <= max) return text;
  let best = text;
  for (const tail of [PLACE_RE, MODIFIER_RE]) {
    best = outsideQuotes(best, bare => bare.split(/\s+and\s+/u)
      .map(piece => piece.replace(tail, '').trim() || piece).join(' and '));
    if (best.length <= max) return best;
  }
  let kept = best.slice(0, max + 1).replace(/\s+\S*$/u, '').slice(0, max);
  for (let before = ''; before !== kept;) { before = kept; kept = kept.replace(DANGLING_RE, '').replace(/[\s,;:]+$/u, ''); }
  return kept;
}

const REMOVE_VERB = '(?:remove|removing|erase|erasing|delete|deleting|eliminate|get\\s+rid\\s+of|take\\s+(?:out|off|away)|clean\\s+(?:up|off|away)|clear\\s+(?:up|off|away|out)|wipe\\s+(?:off|out|away)|strip(?:\\s+(?:off|out|away))?|edit\\s+out|paint\\s+out)';
const REMOVE_RE = new RegExp(`(?<!\\b(?:not|never|without|avoid)\\s)(?<!n['’]t\\s)\\b${REMOVE_VERB}\\s+`, 'iu');
const SPLIT_TAKE_RE = /\btake\s+((?:the|this|that|these|those|my|an?)\s+[^,.;]+?)\s+(?:off|out|away)\b/iu;
const NEXT_EDIT = '(?:keep|leav|preserv|mak|brighten|lighten|darken|sharpen|straighten|crop|rotat|resiz|chang|turn|replac|add|put|blur|fix|restor|rebuil|reconstruct|retouch|smooth|seamless|fill|continu|match|blend|extend|do\\s+not|don[\'’]t|then|so|but|while|without|ensur)';
const TARGET_END_RE = new RegExp([
  '(?<!\\b\\p{Lu})[.!?](?=\\s|$)', '[;\\n]',
  `,?\\s+(?:and|but|then|while)\\s+(?:(?:then|please|also)\\s+)*${NEXT_EDIT}`,
  `,\\s*(?:and\\s+)?(?:please\\s+)?${NEXT_EDIT}`,
  '\\s+from\\s+(?:the|this|that|these|those|my|an?|his|her|its|their|on|under|behind|around)\\b',
  '\\s+(?:completely|entirely|fully|cleanly|altogether|please|for\\s+me|so\\s+that|but|without)\\b',
].map(part => `(?:${part})`).join('|'), 'iu');
/** Words that point without naming: sent alone they tell an image model nothing about what to take away. */
const NOT_A_NAME_RE = new RegExp(`^(?:it|them|these|those|this|that|here|there|everything.*|anything.*|something|stuff|${PHOTO}|(?:marked |selected |small |little )?(?:things?|objects?|items?|ones?|bits?|parts?|areas?|marks?|defects?))$`, 'iu');

/** What a removal sentence asks to take away, or null when its words only point at it. */
export function removalTargetFromWords(words: string): string | null {
  const name = cleanRemovalTarget(outsideQuotes(words, bare => {
    const verb = REMOVE_RE.exec(bare);
    const rest = verb ? bare.slice(verb.index + verb[0].length) : SPLIT_TAKE_RE.exec(bare)?.[1] ?? '';
    const end = TARGET_END_RE.exec(rest);
    return end ? rest.slice(0, end.index) : rest;
  }));
  return name && !NOT_A_NAME_RE.test(name) ? shortenRemovalTarget(name) : null;
}

/** More than one thing, or everything but one: the words do not say which of them this layer covers. */
const SEVERAL_RE = /,|[&+/]|\b(?:and|or)\b/iu;
const ALL_BUT_RE = /\b(?:all|both|every|everything|each|except|excluding|besides|others?|apart\s+from)\b/iu;
/** Digits, contact signs, lettering or a proper name: personal details a name for an object never needs. */
const PERSONAL_RE = /[\p{N}@#"“”‘’]|(?:^|\s)'|\p{Lu}/u;
const plainWords = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/**
 * The single object a layer's own stated intent takes away, or null. `typed` is what the person wrote: an intent that
 * repeats it is their text, not a description of this layer's target, and their text is never sent to an image service.
 */
export function removalTargetFromIntent(say: string, typed: readonly string[]): string | null {
  const verbs = say.match(new RegExp(REMOVE_RE.source, 'giu'))?.length ?? 0;
  const name = verbs === 1 && !ALL_BUT_RE.test(say) ? removalTargetFromWords(say) : null;
  if (!name || SEVERAL_RE.test(name) || PERSONAL_RE.test(name)) return null;
  return typed.some(text => plainWords(text).includes(plainWords(name))) ? null : name;
}
