/**
 * Amounts the way people say them ("20 percent brighter", "contrast 25", "half a stop darker"), rewritten into the
 * slider's own notation for the readers. Only an amount beside one of the app's sliders is touched, so "make 25
 * copies" and "crop 10 percent off the top" stay. The rewritten words are read and never shown, kept or sent.
 */

const ONES = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen'.split('|');
const TENS = 'twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety'.split('|');
const SAID = `(?:(?:${TENS.join('|')})(?:[- ](?:${ONES.slice(0, 9).join('|')}))?|${[...ONES].reverse().join('|')}|(?:a |one )?hundred)`;
const DIGITS = String.raw`\d+(?:\.\d+)?`;
const AMOUNT = `(?:${DIGITS}|${SAID})`;
const PERCENT = String.raw`\s*(?:%|percent\b|per cent\b)`;

function valueOf(said: string): number {
  const words = said.toLowerCase();
  if (/\d/u.test(words)) return Number(words);
  if (words.endsWith('hundred')) return 100;
  return words.split(/[- ]/u).reduce((sum, word) => sum + (TENS.includes(word) ? (TENS.indexOf(word) + 2) * 10 : ONES.indexOf(word) + 1), 0);
}

/** The sliders whose amount is a percentage. Exposure counts in stops, blur in pixels, hue in degrees. */
const SLIDER = '(?:brightness|contrast|saturation|vibrance|warmth|temperature|clarity|shadows|highlights|vignette|(?:film )?grain|sepia|sharpness|glow)';
/** What a comparison moves, and which way: the reader takes "20% cooler" for a value to set, and would warm the photo. */
const COMPARED: Readonly<Record<string, string>> = {
  brighter: 'increase brightness', lighter: 'increase brightness', darker: 'reduce brightness', warmer: 'increase warmth', cooler: 'reduce warmth', colder: 'reduce warmth',
};
const COMPARISON = `(${Object.keys(COMPARED).join('|')}|(?:more|less) ${SLIDER})`;
const STOPS = String.raw`((?:one |a )?half (?:a |of a )?|(?:a |one )?quarter (?:of a )?|(?:one|two|three|four)(?: and a half)? |an? |${DIGITS}\s*)(?:f-)?stops?`.replace('${DIGITS}', DIGITS);
const END = String.raw`(?=\s*(?:$|[,;!?]|\.(?!\d)|\b(?:and|but|then|please|pls|thanks|thank you)\b))`;
/** A comparison is the whole wish; "make the background 20% darker" belongs to the readers of that part. */
const MAKE = String.raw`(?<=^\s*|[,;.]\s*|\b(?:and|but|then|please|just|also) )(?:(?:make|turn|get) (?:it|this|that|(?:the|this|my) (?:photo|image|picture|shot)) )?`;

const moved = (comparison: string): string => {
  const words = comparison.toLowerCase();
  return COMPARED[words] ?? words.replace(/^more /u, 'increase ').replace(/^less /u, 'reduce ');
};

function stopsOf(said: string): number {
  const words = said.toLowerCase().trim();
  if (/^\d/u.test(words)) return Number(words);
  if (/\bquarter\b/u.test(words)) return 0.25;
  if (/^(?:(?:one |a )?half\b)/u.test(words)) return 0.5;
  return (/^an?$/u.test(words) ? 1 : valueOf(words.split(' ')[0]!)) + (words.endsWith('half') ? 0.5 : 0);
}

type Rewrite = readonly [RegExp, (match: string, ...groups: string[]) => string];
const REWRITES: readonly Rewrite[] = [
  [new RegExp(`${MAKE}${STOPS} (brighter|lighter|darker)${END}`, 'giu'), (_m, stops, way) => `${/darker/iu.test(way!) ? 'reduce' : 'increase'} exposure by ${stopsOf(stops!)} stops`],
  [new RegExp(`${MAKE}(brighter|lighter|darker) by ${STOPS}${END}`, 'giu'), (_m, way, stops) => `${/darker/iu.test(way!) ? 'reduce' : 'increase'} exposure by ${stopsOf(stops!)} stops`],
  [new RegExp(`\\bexposure (?:to |at )?(plus |minus |up |down |[+-] ?)?(?:by )?${STOPS}\\b`, 'giu'), (_m, sign, stops) => `exposure ${/minus|down|-/iu.test(sign ?? '') ? '-' : '+'}${stopsOf(stops!)} stops`],
  [new RegExp(`${MAKE}(${AMOUNT})${PERCENT} ${COMPARISON}${END}`, 'giu'), (_m, amount, way) => `${moved(way!)} by ${valueOf(amount!)}%`],
  [new RegExp(`${MAKE}${COMPARISON} by (${AMOUNT})${PERCENT}${END}`, 'giu'), (_m, way, amount) => `${moved(way!)} by ${valueOf(amount!)}%`],
  // One is the whole of a slider written as a fraction; above it a bare number is what the slider shows.
  [new RegExp(`\\b(${SLIDER}|sharpen)( (?:it|this|the photo))?( (?:to|at|by|of|up|down|plus|minus|up by|down by|up to|down to))? ?([+-])?(${AMOUNT})(${PERCENT})?${END}`, 'giu'),
    (match, slider, object = '', joiner = '', sign = '', amount, percent) => {
      const value = valueOf(amount!);
      // A bare temperature may be meant in kelvin and "sharpen 2" in pixels, and "highlights 40" says neither up nor down.
      if (!percent && !sign && !joiner && /^highlights$/iu.test(slider!)) return match;
      if (!percent && (value <= 1 || /^(?:sharpen|temperature)$/iu.test(slider!))) return match;
      const way = joiner.trim().toLowerCase();
      if (/^(?:down|minus)(?: by)?$/u.test(way)) return `${slider}${object} -${value}%`;
      if (/^(?:up|plus)(?: by)?$/u.test(way)) return `${slider}${object} +${value}%`;
      return `${slider}${object}${/^(?:to|at|of|up to|down to)$/u.test(way) ? '' : joiner} ${sign}${value}%`;
    }],
];

/** The same words with every amount beside a slider written as that slider counts: "contrast 25%", "exposure +1 stops". */
export function readSpokenAmounts(text: string): string {
  if (!/\d|stop|percent|per cent|hundred|ty\b|teen\b|\bten\b/iu.test(text)) return text;
  return REWRITES.reduce((words, [pattern, rewrite]) => words.replace(pattern, rewrite), text);
}

/** An amount with a joining word inside ("exposure plus one stop", "one and a half stops"), in figures before a message is split into wishes at that word. */
export function joinSpokenStops(text: string): string {
  return text.replace(/\b(one|two|three|four) and a half (?=(?:f-)?stops?\b)/giu, (_m, whole: string) => `${valueOf(whole) + 0.5} `)
    .replace(new RegExp(`\\bexposure plus (?=${STOPS}\\b)`, 'giu'), 'exposure up ');
}

/** A shape to crop to, said in words: "sixteen by nine" becomes "16 by 9". Elsewhere two numbers may be a size. */
export function readSpokenShape(text: string): string {
  if (!/\b(?:crop|cropped|format|ratio)\b/iu.test(text)) return text;
  return text.replace(new RegExp(`\\b(${AMOUNT}) by (${AMOUNT})\\b`, 'giu'), (_m, wide: string, high: string) => `${valueOf(wide)} by ${valueOf(high)}`);
}
