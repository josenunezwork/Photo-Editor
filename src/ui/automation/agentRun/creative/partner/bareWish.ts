import { sentencesOfMessage } from '@/lib/automation/agent/creativePartner/messageSentences';
import { normalizeMindGerundV1 } from '@/lib/command/requestNormalizer';

const WHO = '(?:(?:you|u|we|someone|somebody|some one|anyone|anybody|any one|one of you|any of you|i|there)(?: (?!(?:please|pls|kindly|maybe|possibly|just|also|be|have|get|help|edit|fix|remove|make|change|put|turn|take|add)\\b)\\p{L}+(?= (?:please|be able|edit|fix|remove|make|change|put|turn|take|add)\\b))?)';
const SOFTLY = '(?: (?:please|pls|plz|kindly|maybe|possibly|perhaps|just|also|be (?:so |very )?(?:kind|good|nice)(?: enough)?(?: (?:to|and|as to))?|be (?:able|willing) to|have (?:a go|the time) (?:to|at)|mind|try to|help(?: (?:me|us))?(?: out)?(?: (?:to|by|with))?))*';
/** What opens a wish said to somebody: "would anyone be able to", "is it possible for someone to", "can the date be", "please". "How are you" opens none. */
const TO_SOMEBODY = new RegExp(`^.*?\\b(?:${[
  `(?:can|could|would|will|might) ${WHO}${SOFTLY}`, '(?:can|could) (?=(?:it|this|that|these|the|my|our|his|her|their)\\b)', `(?:is|would) (?:it|this) (?:even )?(?:be )?(?:possible|doable)(?: for ${WHO})?(?: to)?`, 'is there (?:a|any) (?:way|chance)(?: (?:of|to|for (?:you|someone|anyone) to))?',
  `(?:is|are|if) (?:there )?${WHO}(?: (?:out there|here))?(?: who)? (?:can|could|is|would be|able to|willing to)(?: (?:able|willing) to)?${SOFTLY}`, 'any(?:one|body) (?:able|willing) to',
  'please(?: (?:can|could) you)?', 'help (?:me|us)(?: (?:to|with))?',
].join('|')})[\\s,:]*(?<=[\\s,:])(?=\\S)`, 'iu');
/** What somebody would do to a photo, not with it. */
const CHANGES = '(?:write|add|remove|erase|crop|cut|blur|replace|change|swap|get rid|sharpen|brighten|lighten|darken|straighten|resize|colou?ri[sz]e|restore|convert)\\b';
/** The same said of oneself. "I'd love to give it to my parents" tells what it is for, and "do I need a mask" is a question. */
const OF_ONESELF = new RegExp(`^.*?\\b(?:${[
  `(?:i|we)(?:['’´]?d| would)(?: (?:really|just|absolutely|dearly))? (?:like|love)(?: (?:for )?${WHO})?(?: to (?:have|get|see)| to(?= ${CHANGES}))?(?! to (?!${CHANGES}))`,
  `(?<!\\b(?:do|did|should|why|when|what|where|how) )(?:i|we)(?: (?:really|just|only))? (?:want|need)(?: (?:you|someone|somebody) to| to(?= ${CHANGES}))?(?! to (?!${CHANGES}))`,
].join('|')})[\\s,:]+(?=\\S)`, 'iu');
/** Said on the way through a story: somebody hopes for something, and other words say what. */
const HOPES = /(?<!\b(?:do|did|should|why|when|what|where|how) )\b(?:i|we)(?:(?:['’´]?d| would)(?: (?:really|just|absolutely|dearly))? (?:like|love|appreciate|prefer|be (?:\p{L}+ )?(?:grateful|thankful|happy|glad|delighted))|(?: (?:really|just|only|always|have always))? (?:want|wanted|need|wish|hope)|(?:['’´]?m| am|['’´]?re| are) (?:looking|hoping))\b|(?<!\b(?:what|how|who|if|you) )\bwould (?:really |so )?love to\b/iu;
const CLOSES = /[\s,.!?]+(?:(?:please|pls|plz|thanks?|thank you|thx|cheers|if (?:that['’]?s |it['’]?s |at all )?possible|for (?:me|us)|(?:so|very) much|in advance)[\s,.!?]*)+$|[\s,.!?]+$/iu;
/** What it is for, and what is only said by the way. */
const REASON = /\s*\([^()]*\)|[\s,]+(?:so (?:that|i|we|he|she|they|you)\b|because\b|since (?:i|we|it)\b|before (?:i|we)\b).*$/giu;
/** Words that say a wish is there and not which: "fix it up", "have this photo done". What they mean stands in the story. */
const SAYS_NOTHING = /\b(?:a|an|the|this|that|it|these|those|them|my|our|his|her|one|some|something|anything|with|to|for|of|up|out|and|or|do|be|is|get|have|give|make|fix|fixed|fixing|edit|edited|help|helped|work|see|look|looks|looking|like|better|good|nice|nicer|great|again|here|there|photo|photos|picture|pictures|pic|pics|image|images|thing|bit|little|me|us|you|please|what|can|could|done|kind|so)\b/giu;

/** "Which of them would you print?" asks for an opinion, not for a job. */
const ASKS_ADVICE = /^(?:(?:and|but|so|ok|okay)[, ]+)*(?:which|what|where|who|whose|why)\b[^,;:]*\bwould you\b/iu;

/** `words`: what a stranger asks for, without the story around it and the politeness before it. Null when it says only that there is a wish. */
export function readBareWish(message: string): Readonly<{ asks: boolean; words: string | null }> {
  const sentences = sentencesOfMessage(message).filter(sentence => !ASKS_ADVICE.test(sentence.trim())), wishes = [TO_SOMEBODY, OF_ONESELF].flatMap(opens => sentences.filter(sentence => opens.test(sentence))
    .map(sentence => normalizeMindGerundV1(sentence.replace(opens, '').replace(REASON, '').replace(CLOSES, ''))));
  return { asks: wishes.length > 0 || HOPES.test(message), words: wishes.find(wish => /\p{L}{3}/u.test(wish.replace(SAYS_NOTHING, ''))) ?? null };
}
