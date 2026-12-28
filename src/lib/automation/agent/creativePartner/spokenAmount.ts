const HEDGE = '(?:at|of|by|to|with|about|around|roughly|approximately|circa|maybe|perhaps|say|only|just|some)';
const FIGURE = String.raw`(?:\d+(?:\.\d+)?|\.\d+)\s*(?:%|percent\b|per cent\b|px\b|pixels?\b)`;
const HALF = '(?:at )?half (?:the )?strength';
/** Nothing but a figure: "about 30 percent". With another word ("30 percent brighter") it is a wish of its own. */
const AMOUNT_ALONE = new RegExp(`^(?:${HEDGE} )*(?:${FIGURE}|${HALF})(?: (?:strong|strength|please))*[.!]?$`, 'iu');

/** What a size in pixels is the amount of. "Make it square, 1080 pixels" is a crop and then a size. */
const HAS_RADIUS = /\b(?:blur|soften|feather|pixelate|sharpen|glow)/iu;
/** "Brighter 30 percent" is "brighter by 30 percent", as the readers know it. "Brighter to 30 percent" names where it ends, and stays. */
const COMPARED = new RegExp(`^((?:.* )?(?:\\p{L}+er|(?:more|less) \\p{L}+)),? (?:(?!to )${HEDGE} )*(?=${FIGURE}(?: please)?$)`, 'iu');

/** "Soft glow, about 30 percent" is one wish: a figure that stands alone belongs to what was said before it. */
export function joinSpokenAmountsV1(pieces: readonly string[]): readonly string[] {
  const joined: string[] = [];
  for (const piece of pieces) {
    const before = joined.at(-1);
    if (before !== undefined && AMOUNT_ALONE.test(piece) && !/\d/u.test(before) && (!/\d ?p/iu.test(piece.replace(/per ?cent/giu, '%')) || HAS_RADIUS.test(before))) {
      joined[joined.length - 1] = `${before} ${withoutAmountHedgesV1(piece.replace(/[.!]$/u, ''))}`;
    } else joined.push(piece);
  }
  return joined.map(piece => piece.replace(COMPARED, '$1 by '));
}

const HALF_STRENGTH_RE = new RegExp(`\\b${HALF}\\b`, 'giu');
const AMOUNT_HEDGE_RE = new RegExp(`\\b(?:(?:at|of|with) )?(?:about|around|roughly|approximately|circa|maybe|perhaps|say) (?=${FIGURE})`, 'giu');

/** "About 30%" is 30%: a figure somebody names is the figure that is set. */
export const withoutAmountHedgesV1 = (text: string): string => text
  .replace(HALF_STRENGTH_RE, '50%').replace(/(\d) ?(?:percent|per cent)\b/giu, '$1%')
  .replace(AMOUNT_HEDGE_RE, '').replace(/\bat (?=\d+(?:\.\d+)? ?%)/giu, '');

/** "Cinematic look at 60%": the look, and the share of it that is wanted. Null where no share between 1 and 100 percent is named. */
export function readLookShareV1(text: string): Readonly<{ look: string; share: number }> | null {
  const said = withoutAmountHedgesV1(text), figure = /(?:\b(?:at|of|by|to|with) )?(\d+(?:\.\d+)?)\s*(?:%|percent\b|per cent\b)(?: (?:strength|strong|of (?:the|a|an)(?= )))?/iu.exec(said);
  if (!figure || Number(figure[1]) < 1 || Number(figure[1]) > 100) return null;
  const look = `${said.slice(0, figure.index)} ${said.slice(figure.index + figure[0].length)}`.replace(/\s+/gu, ' ').trim();
  return look === '' || /\d/u.test(look) ? null : { look, share: Number(figure[1]) / 100 };
}

const PRAISE = /^(?:(?:ok|okay|yes|well|hey),? )?(?:i (?:really |quite |do )?(?:like|love) (?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|shot|result|look|light|lighting|colou?rs?|mood))|(?:it|this|that)(?:'s| is| looks) (?:already |really |very |pretty |quite |almost )?(?:good|great|nice|lovely|beautiful|fine|perfect))(?: (?:already|so far|as it is))?$/iu;
/** "I like it but it is too warm" asks for one change. The praise is no request, and no part that was left undone. */
export function withoutPraiseV1(pieces: readonly string[]): readonly string[] {
  const asked = pieces.filter(piece => !PRAISE.test(piece.replace(/[’‘]/gu, "'")));
  return asked.length > 0 && asked.length < pieces.length ? asked : pieces;
}

const TONE_COMPARATIVE = '(?:brighter|lighter|darker|warmer|cooler|colder)';
const GENTLE_TONE_CHAIN = new RegExp(
  '\\b(a (?:bit|little|touch|tad)|slightly)\\s+' + TONE_COMPARATIVE
  + '(?:\\s+and\\s+' + TONE_COMPARATIVE + ')+(?=\\s*(?:$|[.!?,;\\n])|\\s+(?:and|then|but|plus|with)\\b)',
  'giu',
);
/** "A bit warmer and brighter" is a bit of both. An amount of its own, another thing, or "then" starts its own step. */
export const sayAmountOfEachV1 = (text: string): string => text.replace(GENTLE_TONE_CHAIN, (phrase, amount: string) =>
  phrase.replace(/\s+and\s+/giu, conjunction => conjunction + amount + ' '));
