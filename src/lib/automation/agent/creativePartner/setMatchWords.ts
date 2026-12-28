/**
 * "Make them all look the same", "same background", "same size in the frame", "match them to the first photo": words that
 * ask a project's photos to look like one set. What each photo needs for it is known only once all are measured.
 */
export type SetMatchTrait = 'light' | 'background' | 'size';
export interface SetMatchRequest {
  readonly wants: ReadonlySet<SetMatchTrait>;
  /** The photo named as the pattern, counted from 1; null is what most photos share. */
  readonly pattern: number | null;
}

const NOUN = '(?:photos?|pictures?|pics|images?|shots?|products?|items?|ones?)';
const ALL = `(?:them(?: all)?|these(?: all)?|those(?: all)?|all|everything|all (?:of )?(?:them|these|those)|(?:all |all of )?(?:the|these|those|my) (?:${NOUN}|set|project|whole set|whole project)|all ${NOUN}|every ${NOUN}|each ${NOUN}|this (?:set|project)|it all)`;
const EACH_OTHER = '(?: (?:each other|one another|together))?';
const ALIKE = `(?:the same|alike|similar|identical|consistent|uniform|matching|match(?:ed)?(?: up)?${EACH_OTHER}|(?:like |as )?(?:one|a|a single|the same) set|like they(?: all)? (?:belong|go|fit) together|like (?:they(?: a|')re |they were |)(?:(?:taken |shot |all )*(?:in|from|on) )?(?:one|the same|a single) (?:shoot|session|day|shop|photographer|series|family)|(?:go|fit|belong) together)`;
const TAIL = `(?: (?:in|on|for|across|of|to) ${ALL})?`;
const SAME = '(?:(?:all )?(?:the )?(?:exact )?same|matching|(?:an? )?(?:equal|even|consistent|uniform)|one)';
const LIGHT = '(?:light(?:ing)?|brightness|exposure|white balance|colou?rs?(?: balance)?|tones?|tint|light and colou?rs?|colou?rs? and light)';
const BACK = '(?:background|backdrop)(?: colou?r)?s?';
const SIZE = '(?:sizes?(?: and (?:place|position))?|size in the (?:frame|picture|photo)|place(?: in the frame)?|position|framing|scale)';
const VERB = '(?:make|get|have|let|want|keep|give|put|bring|set|use)';

const LOOK_ALIKE = new RegExp(`^(?:(?:i )?${VERB} ${ALL}(?: to)?(?: all)?(?: (?:look|be|appear|feel))?(?: (?:more|all|a bit more))? ${ALIKE}|(?:match|unify|harmoni[sz]e|even out) ${ALL}(?: up)?${EACH_OTHER}|even ${ALL} out|${ALL} should(?: all)? (?:look |be )?${ALIKE}|(?:make|get) ${ALL} (?:into )?(?:one|a) set)$`, 'u');
const trait = (name: string) => new RegExp(`^(?:(?:i )?(?:${VERB} ${ALL}(?: (?:on|have|in|at|with|to))? )?${SAME} ${name}${TAIL}|${VERB} (?:the |all (?:the )?|their )?${name}(?: of ${ALL})?(?: (?:look|be))?(?: all)? (?:the same|alike|match|equal|even|consistent|uniform)${TAIL}|(?:match|even out|equali[sz]e|balance|unify) (?:the |all (?:the )?|their )?${name}${TAIL})$`, 'u');
const TRAITS: readonly (readonly [SetMatchTrait, RegExp])[] = [['light', trait(LIGHT)], ['background', trait(BACK)], ['size', trait(SIZE)]];

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const PATTERN = `(?:(?:the |photo |number |no\\.? )*(?:#?(\\d{1,4})(?:st|nd|rd|th)?|(${ORDINALS.join('|')})))(?: ${NOUN})?`;
const REST = `(?:${ALL}|(?:all )?(?:the )?(?:others?|rest)(?: of (?:them|these|those|the ${NOUN}))?|(?:all )?(?:the )?(?:other|remaining) ${NOUN})`;
const LIKE_ONE = new RegExp(`^(?:make|get|have) ${REST}(?: all)?(?: (?:look|be|feel))?(?: (?:just|exactly|more|the same))? (?:like|as|match(?:ing)?) ${PATTERN}$|^match ${REST} (?:to|with|against) ${PATTERN}$`, 'u');

export function readSetMatchRequest(text: string): SetMatchRequest | null {
  const plain = text.toLowerCase().replace(/[’]/gu, "'").replace(/[.!?]+$/u, '').replace(/\s+/gu, ' ').trim()
    .replace(/^(?:please |can you |could you |i'd like (?:you )?to |now |ok(?:ay)? |so )+/u, '').replace(/ (?:please|now)$/u, '');
  if (plain.length > 120) return null;
  const like = LIKE_ONE.exec(plain);
  if (like) {
    const number = like[1] ?? like[3], word = like[2] ?? like[4], pattern = number ? Number(number) : ORDINALS.indexOf(word!) + 1;
    return pattern > 0 ? { wants: new Set(['light', 'background', 'size']), pattern } : null;
  }
  if (LOOK_ALIKE.test(plain)) return { wants: new Set(['light', 'background', 'size']), pattern: null };
  // "Same background and same size": every part must be one of these, or the request is about more than this.
  const wants = new Set<SetMatchTrait>();
  for (const part of plain.split(/(?:,| and| &|,? then) (?=same|the same|make|match|even)/u)) {
    const found = TRAITS.find(([, words]) => words.test(part.trim()));
    if (!found) return null;
    wants.add(found[0]);
  }
  return wants.size ? { wants, pattern: null } : null;
}
