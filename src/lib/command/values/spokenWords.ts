import { withoutUnitSlips } from './spokenFigures';

/** The words somebody wants written, or the name they give, in their own spelling: `write "Summer Sale" at the top`. */

export interface SaidWords {
  /** By the name a command has for them (`words`, `name`, `content`), and as `text` for any of these. */
  readonly [name: string]: string | undefined;
  /** The rest of the sentence, in small letters: color, size and place are read here and never out of the person's own words. */
  readonly around: string;
}

/** "In all caps", "lowercase" and "no capitals" say which letters. "Small letters" are a size, "all small letters" are not; "small caps" is a style of its own. */
const LOWER = String.raw`(?:(?:with|in)\s+)?(?:(?:no|without(?:\s+any)?|not(?:\s+in)?(?:\s+all)?)\s+(?:caps|capitals?|upper[- ]?case)|(?:all\s+)?lower[- ]?case|all\s+small(?=\s+letters))`;
const UPPER = String.raw`(?:(?:(?:with|in)\s+)?(?:all[- ](?:caps|capitals?)|(?:all\s+)?upper[- ]?case)|in\s+(?:(?:big|large|small|bold|block|white|black|red|blue|yellow)\s+)*(?:(?<!small\s)caps|capitals?))`;
const LETTERS = String.raw`(?:\s+(?:letters?|lettering|text|type|font))?(?=\s*(?:[,.!]|$)|\s+(?:(?:at|in|on|across|along|over|near|to|into|under|down|please)|and\s+(?:in\s+)?(?:big|large|small|bold|white|black|red|blue|yellow))\b)`;
const IN_LOWER = new RegExp(String.raw`\b${LOWER}\b${LETTERS}`, 'iu'), IN_UPPER = new RegExp(String.raw`\b${UPPER}\b${LETTERS}`, 'iu');

/** "c. 300" is no end of a sentence, "in a curly font" and "in a curve" say how the words look, and "on it" is the photo. */
const TAIL = String.raw`(?=\s*(?:\b(?:${LOWER}|${UPPER})\b${LETTERS}|,\s|(?<!\b(?:ca?|st|nr|mrs?|dr|vol))[.!]\s|[.!]?$|\bin\s+(?:the\s+|an?\s+)?(?:[\p{L}-]+\s+){1,2}(?:letters|lettering|font|type|writing|script|capitals)\b|\b(?:in|on|along)\s+(?:the\s+|an?\s+)(?:curve|arc|arch|circle|wave)\b|\b(?:big|large|huge)\s+(?:at|in|across|over)\s|\b(?:on|onto|over|across)\s+(?:it|this|that|here|there)(?=\s*(?:[,.!]|$|\b(?:in|on|at|to|with|using|near|please|and)\b))|\b(?:in|on|at|to|into|across|with|using|over|near|down|under)\s+(?:the\s+|my\s+|this\s+|an?\s+|big\s+|large\s+|small\s+)?(?:very\s+)?(?:top|bottom|bot+om|upper|lower|left|right|middle|center|centre|corner|photo|picture|photograph|pic|image|white|black|red|orange|yellow|green|blue|purple|pink|brown|gr[ae]y|gold|big|bold|size)\b))`;
const QUOTED = /["“”]([^"“”]+)["“”]|(?<=^|\s)['‘]([^'‘’]+)['’](?=\s|$|[,.!])/u;
const SAYING = new RegExp(String.raw`\b(?:that\s+(?:says|reads)|saying|reading|which\s+says|says|with\s+the\s+(?:words?|text))\s+(.+?)${TAIL}`, 'iu');
const WRITTEN = new RegExp(String.raw`\b(?:write|wite|type|add|put|place|insert)\s+(?:down\s+)?(?:the\s+|a\s+|some\s+)?(?:words?|text|title|headline|caption)\s+(?!layer\b|box\b|in\b|on\b|at\b|to\b|above\b|below\b|behind\b|over\b|around\b|under\b)(.+?)${TAIL}`, 'iu');
const WRITE = new RegExp(String.raw`^\W*(?:.{0,60}\s)?(?:write|wite)\s+(?:on\s+(?:it|this|that|here|(?:the|my|this)\s+(?:photo|picture|image|pic))[:,]?\s+)?(?!(?:something|some|a|the|text|words?|on|in|over|here|my|it)\b)(.+?)${TAIL}`, 'iu');
/**
 * "Put POV in the middle", "put Happy Birthday big in the middle", "put 14 Oak Lane at the bottom": capitals, or two
 * words and more that begin with one (optionally after a street number), are somebody's words; "put the logo in the middle"
 * and "put Layer 2 on top" are not.
 */
const CAPITALS = /\b(?:put|add|place)\s+((?:\p{Lu}[\p{Lu}\d!&'’-]+)(?:\s+[\p{Lu}\d!&'’%-]+)*|(?:\d+[A-Za-z]?\s+)?(?!(?:Layers?|Groups?|Frames?|Photos?|Pictures?|Images?|Shapes?|Rectangles?|Ellipses?|Lines?|Badges?|Backdrops?|Contact Shadow)\b)\p{Lu}[\p{L}\d!&'’-]*(?:\s+(?:(?:of|the|and|for|to|till|at|in|with)\s+)?[\p{Lu}\d][\p{L}\d!&'’%-]*)+)(?=\s+(?:(?:(?:very\s+)?(?:big|large|huge|small|bold|white|black|red|(?:all\s+)?(?:lower|upper)[- ]?case|all[- ]caps)\s+(?:and\s+)?)*)(?:in|on|at|across|over|to)\s)/u;
const CHANGED_TO = new RegExp(String.raw`\b(?:change|replace|update|edit)\s+(?:the\s+|this\s+|my\s+)?(?:sign|text|words?|label|caption|title|headline)\s+to\s+(?!\d+(?:\.\d+)?\s*(?:px|pixels?|pt|%|percent)\b|(?:white|black|red|orange|yellow|green|blue|purple|pink|brown|gr[ae]y|gold|bold|italic|bigger|smaller|larger)\s*(?:[.!?]|$))(.+?)${TAIL}`, 'iu');
const NAMED = /\b(?:rename\s+(?:it|(?:the|this|my)\s+(?:.+?\s+)?(?:layer|group))\s+(?:to|as|into)|rename\s+.+?\s+to|(?:call|name)\s+(?:it|(?:the|this|my)\s+(?:.+?\s+)?(?:layer|group))|(?:layer|group)\s+(?:called|named|with\s+the\s+name))\s+(.+?)\s*[.!]?$/iu;
const ADDRESS = /\b(?:https?:\/\/\S+|(?:[\w-]+\.)+[a-z]{2,}(?:\/\S*)?|[\w.+-]+@[\w-]+\.\w+)/iu;
const BADGE = /\bbadge\s+(?:with\s+|for\s+)?(.+?)\s*[.!]?$/iu;

/** "Write SALE and under it 20 percent off": two lines of one text. */
export const NEXT_LINE = /\s*,?\s+(?:(?:and|then|with)\s+)?(?:(?:right |just )?(?:under(?:neath)?|below|beneath)\s+(?:it|that|this)|(?:on|in) the (?:next|second) line)\s*[,:]?\s+(?:(?:write|put|add|type|the words?)\s+)?/iu;
const LINE_TO_WRITE = new RegExp(String.raw`^(.+?)${TAIL}`, 'iu');

/** "At the botom" still ends the words; the words themselves keep their spelling. */
const withoutSlips = (text: string): string => text.replace(/(?<=\b(?:at|in|on|to) the )\p{L}+(?: \p{L}+)?$/iu, place => withoutUnitSlips(place));

const EDGES = /^["“”'‘’\s]+|["“”'‘’\s.,]+$/gu;

export function readSaidWords(sentence: string, title: string): SaidWords {
  const said = readWordsAsTyped(sentence, title), { around, text } = said;
  if (text === undefined || !/\b(?:text|words|badge)\b/iu.test(title)) return said;
  const isLower = IN_LOWER.test(around);
  if (!isLower && !IN_UPPER.test(around)) return said;
  const words = isLower ? text.toLowerCase() : text.toUpperCase();
  // "Lower case" is no place, and the size of "big capitals" is still to be read.
  return { text: words, words, title: words, content: words, name: words,
    around: isLower ? around.replace(IN_LOWER, ' ') : around.replace(IN_UPPER, found => /\b(?:big|large|small)\b/u.exec(found)?.[0] ?? ' ') };
}

function readWordsAsTyped(sentence: string, title: string): SaidWords {
  const [above, below, ...more] = /\b(?:text|words)\b/iu.test(title) ? sentence.split(NEXT_LINE) : [sentence];
  if (above && below && more.length === 0) {
    const first = readWordsAsTyped(above, title), quoted = QUOTED.exec(below), second = (quoted?.[1] ?? quoted?.[2] ?? LINE_TO_WRITE.exec(below)?.[1])?.replace(EDGES, '');
    if (first.text && second) {
      const words = `${first.text}\n${second}`, at = below.indexOf(second);
      return { text: words, words, title: words, content: words, name: words, around: `${first.around} ${below.slice(0, at)} ${below.slice(at + second.length)}`.toLowerCase() };
    }
  }
  const plain = withoutSlips(sentence.replace(/\s+/gu, ' ').trim()), found = (text: string | undefined): SaidWords => {
    const words = text?.replace(EDGES, '');
    if (!words) return { around: plain.toLowerCase() };
    const at = plain.indexOf(words);
    return { text: words, words, title: words, content: words, name: words, around: `${plain.slice(0, at)} ${plain.slice(at + words.length)}`.toLowerCase() };
  };
  const quoted = QUOTED.exec(plain);
  if (quoted) return found(quoted[1] ?? quoted[2]);
  if (/^rename\b|\bnew (?:layer|group)\b/iu.test(title)) return found(NAMED.exec(plain)?.[1]);
  if (/\bcode\b/iu.test(title)) return found(ADDRESS.exec(plain)?.[0]);
  if (/\bbadge\b/iu.test(title)) return found(SAYING.exec(plain)?.[1] ?? BADGE.exec(plain)?.[1]);
  if (!/\b(?:text|words)\b/iu.test(title)) return found(undefined);
  return found([SAYING, WRITTEN, CHANGED_TO, CAPITALS, WRITE].map(pattern => pattern.exec(plain)?.[1]).find(Boolean));
}

/** A part of a message with the capitals it was typed with; the parts are read in small letters, but what stands on a button or a photo is the person's own. */
export function asTyped(part: string, message: string): string {
  const typed = message.replace(/[’‘]/gu, "'").replace(/\s+/gu, ' '), plain = typed.toLowerCase();
  const find = (words: string): string | null => { const at = plain.indexOf(words.toLowerCase()); return at < 0 || plain.length !== typed.length ? null : typed.slice(at, at + words.length); };
  return find(part) ?? part.replace(/["“][^"“”]+["”]/gu, words => find(words) ?? words);
}

/** Whether a sentence holds words to be written on the photo. */
export const saysWordsToWrite = (sentence: string): boolean => readSaidWords(sentence, 'Text').text !== undefined
  && /\b(?:write|wite|type|text|words?|title|caption|headline|says|saying)\b/iu.test(sentence) || CAPITALS.test(sentence);
