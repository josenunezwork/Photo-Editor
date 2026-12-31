import type { Size } from '@/lib/marketplace/types';
import { HAND_BUILT_LOOK_COLOUR_NAMES as COLOUR_NAMES, HAND_BUILT_LOOK_WORDS_COPY as COPY } from './handBuiltLookWordsCopy';
import { HAND_BUILT_DEFAULTS, HAND_BUILT_MAX_MARGIN, HAND_BUILT_MIN_MARGIN, HAND_BUILT_SIZES, handBuiltSizeIssue, validHandBuiltBackground,
  type HandBuiltMethodSettings } from './projectMethodHandBuilt';

/**
 * Changing a hand-built look by typing: plain words in, the whole new settings out, on this device with no model.
 * Only the settings the look really has can change (background, margin, shadow, size, corner logos); anything else is
 * named back as not understood, and a request that changes nothing says so, so a typed request is never a silent
 * no-op. Deterministic: the same words and settings always give the same result (the tests pin it).
 *
 * "undo" / "go back" on their own return `kind: 'undo'`: the history of changes belongs to the caller (the proposal's
 * Undo Change), so this function only recognises the request.
 */
export type HandBuiltLookField = 'background' | 'margin' | 'shadow' | 'size' | 'logos';

export type HandBuiltLookRevision =
  | {
    readonly kind: 'change';
    readonly settings: HandBuiltMethodSettings;
    readonly changed: readonly HandBuiltLookField[];
    /** The size asked for is the photos' own: the caller follows the photos (its "photos" size choice), not a fixed size. */
    readonly followsPhotos: boolean;
    readonly reply: string;
    /** The change read back in short parts, for a confirmation line before it is tried. */
    readonly understood: string;
    /** The reply's sentences after the change itself: limits reached and words skipped. */
    readonly notes: readonly string[];
    /** The words it did not follow, or null when it followed all of them: a caller never makes such a change without saying so first. */
    readonly notFollowed: string | null;
  }
  | { readonly kind: 'refusal'; readonly reply: string; readonly suggestions: readonly string[] }
  | { readonly kind: 'undo'; readonly reply: string };

export interface HandBuiltLookWordsInput {
  readonly words: string;
  readonly settings: HandBuiltMethodSettings;
  /** The photos' own size; without it "original size" is refused. */
  readonly photoSize?: Size;
}

/** Five points per step, the same as the More Room / Less Room chips; "a lot" is two steps. */
const ROOM_STEP = 5;
const GREYS = ['#ffffff', '#f2f2f2', '#e6e6e6', '#d9d9d9', '#bfbfbf', '#808080', '#4d4d4d', '#000000'] as const;
const LIGHTEST_GREY = 1;
const DARKEST_GREY = 6;

/** Longest names first, so "light grey" wins over "grey". */
const COLOURS: readonly (readonly [string, string])[] = Object.entries({
  'pure white': '#ffffff', 'bright white': '#ffffff', white: '#ffffff', 'light grey': '#f2f2f2', 'pale grey': '#e6e6e6',
  'medium grey': '#bfbfbf', 'mid grey': '#bfbfbf', 'dark grey': '#808080', grey: '#d9d9d9', charcoal: '#4d4d4d', black: '#000000',
  offwhite: '#faf9f6', 'warm white': '#faf9f6', ivory: '#fffff0', cream: '#f5f0e1', beige: '#f5f5dc', silver: '#c0c0c0',
  'light blue': '#dbe9f6', navy: '#1f2a44', blue: '#2f6fd6', red: '#d93a3a', 'light green': '#e3f1e6', green: '#3a9d5d',
  yellow: '#f5d742', 'light pink': '#fbe9ef', pink: '#f7d6e0', sand: '#e8dcc4',
}).sort((a, b) => b[0].length - a[0].length);

/** Words that carry no request of their own; anything else left after the requests are taken is "not understood". */
const FILLERS = new Set(('please pls make makes it its the a an to set use change put give me can could would will you i id want like some on of '
  + 'for in at as be is are should now instead too so that this these those there just all them everything my our we lets let us have go get '
  + 'try bit little slightly touch tad lot much very really also maybe perhaps thanks thank ok okay yes hi hey look looks photos photo images '
  + 'image pictures picture one ones nice good bg keep up do').split(' '));
/**
 * "a little more room around each product": where and for what a request applies. Filler only beside a request the
 * clause did make; a clause made of them alone ("make it round", "one product per shot") is not understood.
 */
const CONTEXT = new Set('each every per single around round behind product products item items shot shots listing listings under below beneath swap switch'.split(' '));

const NOUN = '(?:logos?|watermarks?|brand ?marks?)';
const ROOM_NOUN = '(?:breathing room|white space|whitespace|room|margins?|space|spacing|padding|border|gap)';
const PRODUCT = '(?:products?|items?|subjects?|objects?)';
const SMALL_AMOUNT = /\b(?:a little bit|little bit|a bit|a little|slightly|a touch|a tad)\b/;
const LARGE_AMOUNT = /\b(?:a lot|lots|much|way|loads|significantly|considerably|a great deal|far)\b/;
const MORE = /\b(?:more|bigger|larger|wider|increase|increased|extra|additional|add|added|looser|loosen)\b/;
const LESS = /\b(?:less|smaller|tighter|narrower|reduce|reduced|decrease|thinner|trim|tighten|closer)\b/;

/**
 * Whose colour it is. A colour in the words is the background's only when they say so ("a white background", "the
 * background in white"), when it is what things are set on ("on white", "against light grey"), or when the clause has
 * nothing else in it ("make it light grey please"). "The rope handle in deep red" is about the handle: this look has no
 * setting for that, so the colour is left among the words not understood, and the caller hands them to Ask.
 */
const GROUND = '(?:background|backdrop|bg)';
const SHADES = '(?:plain|solid|simple|clean|smooth|seamless|deep|dark|darker|bright|light|lighter|pale|soft|warm|cool|rich)';
const NAMES = COLOURS.map(([name]) => name).join('|');
const COLOUR = `(?<![\\w#])(?:#(?:[0-9a-f]{6}|[0-9a-f]{3})|(?:lighter|darker) grey|${NAMES}|(?:lighter|darker)(?! (?:${NAMES})\\b))\\b`;
const GAP = '[^a-z0-9#]+';
/** What the background is behind, or whom it is for: "behind the products", "for each listing". */
const PLACE = `(?:behind|around|for|per|of)${GAP}(?:(?:the|all|of|my|our|these|those|each|every|single)${GAP})*(?:(?:${PRODUCT}${GAP})?(?:shots?|listings?|photos?|images?|pictures?)|${PRODUCT}|it|them)`;
const COLOUR_OF_GROUND = [
  // This one first: "change the white background to light grey" asks for the new one.
  `(?<=\\b${GROUND}${GAP}(?:(?:${PLACE}|colour|to|into|in|as|is|be|should|a|an|the|bit|little|slightly|much|very|${SHADES})${GAP})*)${COLOUR}`,
  `${COLOUR}(?=${GAP}(?:(?:colour|coloured|studio|for|as|a|the|${SHADES})${GAP})*${GROUND}\\b)`,
  `(?<=\\b(?:on|onto|against|over)${GAP}(?:(?:a|an|the|very|${SHADES})${GAP})*)${COLOUR}(?=[^a-z0-9#]*(?:$|(?:please|instead|too|now|for|in|at|as|behind)\\b))`,
].map(source => new RegExp(source));
const ANY_COLOUR = new RegExp(COLOUR, 'g');
/** Beside the ground's colour these add nothing to it: a clean white background is a white one. */
const PLAIN = '(?:plain|solid|simple|clean|smooth|seamless|studio)';
const PLAIN_GROUND = new RegExp(`\\b${PLAIN}(?=(?:${GAP}${PLAIN})*(?:${GAP}(?:${COLOUR}|${GROUND}\\b)))`, 'g');
/** "Change the white background to light grey": the one it has now. */
const COLOUR_BEFORE = new RegExp(`${COLOUR}(?=${GAP}${GROUND}\\b)`);
/** Words that name no other thing beside a colour. */
const OF_NOTHING_ELSE = new RegExp(`\\b(?:${PLACE}|behind|colour|${GROUND}|${SHADES})\\b`, 'g');

/** The colour in a clause that is the background's; null when there is none, or when it is the colour of something else. */
function groundColour(text: string): RegExpExecArray | null {
  for (const re of COLOUR_OF_GROUND) { const match = re.exec(text); if (match) return match; }
  return [...text.matchAll(ANY_COLOUR)].find(match => {
    // "lighter" and "darker" alone say nothing of the background; with "colour" they do.
    if (/^(?:lighter|darker)$/.test(match[0]) && !/\bcolour\b/.test(text)) return false;
    const beside = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`;
    return beside.replace(OF_NOTHING_ELSE, ' ').split(/[^a-z0-9']+/).every(word => !word || FILLERS.has(word));
  }) ?? null;
}

function normalise(words: string): string {
  return words.toLowerCase()
    .replace(/[‘’`]/g, "'").replace(/[“”"]/g, ' ')
    .replace(/\bgr[ae]y(?:ish)?\b/g, 'grey').replace(/\bcolou?rs?\b/g, 'colour').replace(/\bcent(?:red?|er(?:ed)?)\b/g, 'centre')
    .replace(/\boff[\s-]+white\b/g, 'offwhite').replace(/\bper\s?cent\b/g, 'percent').replace(/%/g, ' percent ')
    .replace(/×/g, ' x ').replace(/(\d)\s*x\s*(\d)/g, '$1 x $2').replace(/(\d+(?:\.\d+)?)k\b/g, (_, n: string) => String(Math.round(Number(n) * 1000)))
    .replace(/\b(\d+)\s*(?:px|pixels?)\b/g, '$1 px')
    .replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
}

const UNDO = /^(?:please )?(?:undo(?: that| it| the last change| last change| the change)?|go back|revert(?: that| it)?|put it back(?: how it was)?|back)(?: please)?[.!]?$/;
// Commas, full stops not inside a number, and joining words separate one request from the next.
// "Black and white" is one thing asked for, and no background.
const SPLIT = /[,;!?&]|(?<!\d)\.|\.(?!\d)|\b(?:and(?!(?<=\bblack and) white\b)|then|also|plus|but|with)\b/;

interface Draft {
  background: string;
  margin: number;
  shadow: HandBuiltMethodSettings['shadow'];
  size: Size;
  followsPhotos: boolean;
  logos: HandBuiltMethodSettings['logos'];
  touched: Set<HandBuiltLookField>;
  notes: string[];
  unknown: string[];
}

const percentOf = (margin: number) => Math.round(margin * 1000) / 10;
const marginOf = (percent: number) => Math.round(percent * 10) / 1000;
const MIN_PERCENT = percentOf(HAND_BUILT_MIN_MARGIN);
const MAX_PERCENT = percentOf(HAND_BUILT_MAX_MARGIN);

function setMarginPercent(draft: Draft, wanted: number) {
  const current = percentOf(draft.margin);
  const next = Math.min(MAX_PERCENT, Math.max(MIN_PERCENT, Math.round(wanted * 10) / 10));
  if (next === current) {
    if (wanted > current && current === MAX_PERCENT) draft.notes.push(COPY.marginAlreadyMost);
    else if (wanted < current && current === MIN_PERCENT) draft.notes.push(COPY.marginAlreadyLeast);
  } else if (wanted > MAX_PERCENT) draft.notes.push(COPY.marginMost);
  else if (wanted < MIN_PERCENT) draft.notes.push(COPY.marginLeast);
  draft.margin = marginOf(next);
  draft.touched.add('margin');
}

function setSize(draft: Draft, size: Size) {
  const issue = handBuiltSizeIssue(size);
  if (issue) { draft.notes.push(issue === 'edge' ? COPY.sizeEdge : COPY.sizeArea); return; }
  draft.size = { width: size.width, height: size.height };
  draft.followsPhotos = false;
  draft.touched.add('size');
}

function mix(hex: string, toward: number, share: number): string {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16);
    return Math.round(value + (toward - value) * share).toString(16).padStart(2, '0');
  };
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

/** Reads one clause, taking each request it recognises out of the text; returns what is left over. */
function readClause(clause: string, draft: Draft, photoSize: Size | undefined): string {
  let text = ` ${clause} `;
  const take = (re: RegExp): RegExpExecArray | null => {
    const match = re.exec(text);
    if (match) text = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`;
    return match;
  };

  // Size first: its numbers must not be read as a margin.
  if (take(/\b(?:(?:the )?(?:original|own|native|actual|camera|photos?'?s?'?) (?:size|dimensions)|(?:don't|dont|do not|no) resiz(?:e|ing)(?: them| it)?|size of the photos?|keep (?:the )?(?:photos?'?s? )?size)\b/)) {
    if (!photoSize || handBuiltSizeIssue(photoSize)) draft.notes.push(COPY.photoSizeUnknown);
    else { draft.size = { ...photoSize }; draft.followsPhotos = true; draft.touched.add('size'); }
  }
  let sized = take(/\b(\d{1,7}) (?:px )?(?:x|by|\*) (\d{1,7})(?: px)?\b/);
  if (sized) setSize(draft, { width: Number(sized[1]), height: Number(sized[2]) });
  sized = take(/\bsquare (?:at |of )?(\d{1,7})(?: px)?\b/) ?? take(/\b(\d{1,7})(?: px)? square\b/);
  if (sized) setSize(draft, { width: Number(sized[1]), height: Number(sized[1]) });
  else if (take(/\bsquare\b/)) {
    const edge = Math.max(draft.size.width, draft.size.height);
    setSize(draft, handBuiltSizeIssue({ width: edge, height: edge }) ? HAND_BUILT_SIZES['square-2000'] : { width: edge, height: edge });
  }
  if (take(/\bportrait\b/)) setSize(draft, HAND_BUILT_SIZES['portrait-1600-2000']);
  if (take(/\blandscape\b/)) setSize(draft, { width: 2000, height: 1600 });
  if (text !== ` ${clause} `) while (take(/\b(?:size|dimensions|resize(?: it| them)?(?: to)?|px)\b/));

  // Corner logos.
  if (take(new RegExp(`\\breplace (?:the |any |all |corner )*${NOUN}\\b`))) draft.notes.push(COPY.replaceLogos);
  if (take(new RegExp(`\\b(?:remove|delete|take out|take off|get rid of|drop|hide|erase|lose|clean up|no|without) (?:the |any |all |corner |of )*${NOUN}\\b|\\b(?:corner )?${NOUN} (?:off|removed|gone)\\b`))) {
    draft.logos = { policy: 'remove' }; draft.touched.add('logos');
  }
  if (take(new RegExp(`\\b(?:keep|leave) (?:the |any |all |corner )*${NOUN}(?: alone| on| in place| as they are)?\\b|\\b${NOUN} (?:on|stay)\\b`))) {
    draft.logos = { policy: 'keep' }; draft.touched.add('logos');
  }

  // Shadow: keep the photo's own, remove it, or add the soft one; "no soft shadow" turns the added one off.
  const SHADOW = '(?:soft |subtle |drop |gentle |light |hard |cast )?shadows?';
  if (take(/\b(?:keep (?:the |its |their )?(?:photo'?s?'? |products?'?s? |own |original |natural |existing |real )*shadows?|(?:original|natural|own|existing|real) shadows?|(?:turn|switch) off (?:the )?soft shadow)\b/)) {
    draft.shadow = 'keep'; draft.touched.add('shadow');
  }
  const removed = take(new RegExp(`\\b(?:remove|delete|take out|take away|get rid of|drop|lose|erase|no|without|kill|hide|clear) (?:the |any |all |a |its |their )*${SHADOW}\\b|\\bshadows? (?:off|removed|gone)\\b|\\bshadowless\\b`));
  if (removed) { draft.shadow = /soft/.test(removed[0]) ? 'keep' : 'remove'; draft.touched.add('shadow'); }
  if (take(new RegExp(`\\b(?:(?:add|give(?: it)?|put|apply|turn on|switch on)(?: on)? )?(?:a |the |some )?${SHADOW}(?: on| back)?\\b`))) {
    draft.shadow = 'add'; draft.touched.add('shadow');
  }

  // Room around the product: an explicit percent, or a step from the current margin.
  const pixels = take(new RegExp(`\\b${ROOM_NOUN} (?:to |of |at )?\\d+(?:\\.\\d+)? px\\b|\\b\\d+(?:\\.\\d+)? px ${ROOM_NOUN}\\b`));
  if (pixels) draft.notes.push(COPY.marginPixels);
  const productLess = take(new RegExp(`\\b(?:${PRODUCT} (?:bigger|larger)|(?:bigger|larger) ${PRODUCT}|fill (?:more of )?the (?:frame|canvas|picture|image)|fill more|zoom in|tighter crop|crop (?:tighter|closer))\\b`));
  const productMore = take(new RegExp(`\\b(?:${PRODUCT} smaller|smaller ${PRODUCT}|zoom out|looser crop)\\b`));
  const roomWord = new RegExp(`\\b${ROOM_NOUN}\\b`).test(text);
  const percent = /\b(\d+(?:\.\d+)?) percent\b/.exec(text) ?? (roomWord ? new RegExp(`\\b${ROOM_NOUN} (?:to |of |at )?(\\d+(?:\\.\\d+)?)\\b`).exec(text) : null);
  const more = productMore || (roomWord || percent ? MORE.test(text) : false);
  const less = productLess || (roomWord || percent ? LESS.test(text) : false);
  if (percent || ((more || less) && (roomWord || productLess || productMore))) {
    const steps = LARGE_AMOUNT.test(text) ? 2 : 1;
    const direction = more && !less ? 1 : less && !more ? -1 : 0;
    const current = percentOf(draft.margin);
    if (percent) {
      // "to 30%" sets the margin; "10% more" or "more by 10%" steps it by that many points.
      const value = Number(percent[1]);
      const absolute = !direction || /\b(?:to|at) \d/.test(text);
      setMarginPercent(draft, absolute ? value : current + direction * value);
    } else if (direction) setMarginPercent(draft, current + direction * steps * ROOM_STEP);
    take(/\b(\d+(?:\.\d+)?) percent\b/);
    for (const re of [new RegExp(`\\b${ROOM_NOUN}\\b`), MORE, LESS, SMALL_AMOUNT, LARGE_AMOUNT, /\b(?:around|round|by|the product|products?)\b/, /(?<![\w#.])\d+(?:\.\d+)?\b/]) {
      while (take(re));
    }
  }

  // Background; behind the room step, for "white space" is room, and a colour alone in what is left is the background's.
  const transparent = take(/\b(?:transparent|see through|no background|clear background|alpha|cut ?out)\b/);
  if (transparent) draft.notes.push(COPY.transparent);
  const ofGround = groundColour(text), colour = ofGround?.[0] ?? '';
  if (ofGround) {
    text = `${text.slice(0, ofGround.index)} ${text.slice(ofGround.index + colour.length)}`;
    const before = text.slice(0, ofGround.index).replace(/[^a-z0-9#]+$/, '');
    // Nothing but plain words stands between it and the ground, or before it.
    text = `${before.replace(new RegExp(`(?:\\b${PLAIN}(?:${GAP}|$))+$`), ' ')} ${text.slice(ofGround.index)}`.replace(PLAIN_GROUND, ' ').replace(COLOUR_BEFORE, ' ');
  }
  if (colour.startsWith('#')) draft.background = colour.length === 4 ? `#${[...colour.slice(1)].map(d => d + d).join('')}` : colour;
  else if (/^(?:lighter|darker)/.test(colour)) {
    const grey = colour.endsWith('grey');
    const lighter = colour.startsWith('lighter');
    const index = (GREYS as readonly string[]).indexOf(draft.background);
    if (grey) {
      if (index >= LIGHTEST_GREY && index <= DARKEST_GREY) {
        const next = lighter ? index - 1 : index + 1;
        if (next < LIGHTEST_GREY) draft.notes.push(COPY.lightestGrey);
        else if (next > DARKEST_GREY) draft.notes.push(COPY.darkestGrey);
        else draft.background = GREYS[next]!;
      } else draft.background = lighter ? GREYS[LIGHTEST_GREY] : GREYS[3];
    } else if (index >= 0) draft.background = GREYS[Math.min(GREYS.length - 1, Math.max(0, index + (lighter ? -1 : 1)))]!;
    else draft.background = mix(draft.background, lighter ? 255 : 0, 0.25);
  } else if (ofGround) draft.background = COLOURS.find(([name]) => name === colour)![1];
  if (ofGround) draft.touched.add('background');
  if (draft.touched.has('background') || transparent) while (take(/\b(?:background|backdrop|bg|colour)\b/));
  return text;
}

const colourName = (hex: string) => COLOUR_NAMES[hex] ?? hex.toUpperCase();
const shadowName = (shadow: HandBuiltMethodSettings['shadow']) => shadow === 'add' ? COPY.shadowAdd : shadow === 'remove' ? COPY.shadowRemove : COPY.shadowKeep;
const logosName = (logos: HandBuiltMethodSettings['logos']) => logos?.policy === 'remove' ? COPY.logosRemove : logos?.policy === 'replace' ? COPY.logosReplace : COPY.logosKeep;
const sameSize = (left: Size, right: Size) => left.width === right.width && left.height === right.height;
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Up to three requests the person can make from here, each understood exactly as written. */
export function handBuiltLookSuggestions(settings: HandBuiltMethodSettings): readonly string[] {
  return [
    settings.background.toLowerCase() === '#ffffff' ? COPY.suggestLightGrey : COPY.suggestWhite,
    settings.margin + ROOM_STEP / 100 <= HAND_BUILT_MAX_MARGIN + 1e-9 ? COPY.suggestMoreRoom : COPY.suggestLessRoom,
    settings.shadow === 'add' ? COPY.suggestShadowOff : COPY.suggestShadowOn,
  ];
}

export function reviseHandBuiltLook({ words, settings, photoSize }: HandBuiltLookWordsInput): HandBuiltLookRevision {
  const text = normalise(words);
  const suggestions = handBuiltLookSuggestions(settings);
  if (!text) return { kind: 'refusal', reply: COPY.whatCanChange, suggestions };
  if (UNDO.test(text)) return { kind: 'undo', reply: COPY.undo };

  const fromSize = settings.size ?? HAND_BUILT_DEFAULTS.size;
  const draft: Draft = { background: settings.background.toLowerCase(), margin: settings.margin, shadow: settings.shadow, size: fromSize,
    followsPhotos: false, logos: settings.logos, touched: new Set(), notes: [], unknown: [] };
  for (const clause of text.split(SPLIT).map(part => part?.trim()).filter((part): part is string => Boolean(part))) {
    const rest = readClause(clause, draft, photoSize);
    const read = rest.trim() !== clause;
    const left = rest.split(' ').filter(word => /[a-z0-9]/.test(word) && !FILLERS.has(word.replace(/'s$/, '')) && !(read && CONTEXT.has(word)));
    // A clause nothing was taken from is quoted whole; otherwise only its words that were not understood are named.
    if (left.length) draft.unknown.push(read ? left.join(' ') : clause);
  }

  const notes = [...new Set(draft.notes)];
  const unknownWords = draft.unknown.join(', ');
  const unknown = draft.unknown.length ? [COPY.notUnderstood(unknownWords)] : [];
  const parts: string[] = [];
  const changed: HandBuiltLookField[] = [];
  const fromBackground = settings.background.toLowerCase();
  if (draft.background !== fromBackground && validHandBuiltBackground(draft.background)) {
    changed.push('background'); parts.push(COPY.background(colourName(fromBackground), colourName(draft.background)));
  }
  if (!sameSize(draft.size, fromSize) || (draft.followsPhotos && !(photoSize && sameSize(photoSize, fromSize)))) {
    changed.push('size');
    parts.push(COPY.size(COPY.sizeValue(fromSize.width, fromSize.height),
      draft.followsPhotos ? COPY.originalSize(draft.size.width, draft.size.height) : COPY.sizeValue(draft.size.width, draft.size.height)));
  }
  if (Math.abs(draft.margin - settings.margin) >= 0.0005) {
    changed.push('margin'); parts.push(COPY.margin(percentOf(settings.margin), percentOf(draft.margin)));
  }
  if (draft.shadow !== settings.shadow) { changed.push('shadow'); parts.push(COPY.shadow(shadowName(settings.shadow), shadowName(draft.shadow))); }
  if ((draft.logos?.policy ?? 'keep') !== (settings.logos?.policy ?? 'keep')) {
    changed.push('logos'); parts.push(COPY.logos(logosName(settings.logos), logosName(draft.logos)));
  }

  if (!changed.length) {
    const said = [...notes, ...unknown];
    const reply = said.length ? [...said, ...(unknown.length && !draft.touched.size ? [COPY.whatCanChange] : [])].join(' ')
      : COPY.nothingChanged;
    return { kind: 'refusal', reply, suggestions };
  }
  const next: HandBuiltMethodSettings = {
    ...settings,
    background: draft.background,
    margin: draft.margin,
    shadow: draft.shadow,
    size: draft.size,
    ...(changed.includes('logos') ? { logos: draft.logos } : {}),
  };
  // Something was applied, so the reply never says "Did not understand": it names only the words it skipped.
  const skipped = draft.unknown.length ? [COPY.skipped(unknownWords)] : [];
  return { kind: 'change', settings: next, changed, followsPhotos: draft.followsPhotos,
    reply: [`${sentence(parts.join(', '))}.`, ...notes, ...skipped].join(' '),
    understood: understoodLine(settings, next, changed, draft.followsPhotos), notes: [...notes, ...skipped], notFollowed: draft.unknown.length ? unknownWords : null };
}

/** What a change means in the person's own terms, one part per changed setting: "Light grey background · more room · soft shadow". */
function understoodLine(from: HandBuiltMethodSettings, to: HandBuiltMethodSettings, changed: readonly HandBuiltLookField[], followsPhotos: boolean): string {
  const size = to.size ?? HAND_BUILT_DEFAULTS.size;
  const part: Record<HandBuiltLookField, () => string> = {
    background: () => COPY.understoodBackground(colourName(to.background)),
    margin: () => to.margin > from.margin ? COPY.understoodMoreRoom : COPY.understoodLessRoom,
    shadow: () => to.shadow === 'add' ? COPY.understoodShadowAdd : to.shadow === 'remove' ? COPY.understoodShadowRemove : COPY.understoodShadowKeep,
    size: () => followsPhotos ? COPY.understoodOriginalSize : COPY.sizeValue(size.width, size.height),
    logos: () => to.logos?.policy === 'remove' ? COPY.understoodLogosRemove : COPY.understoodLogosKeep,
  };
  const order: readonly HandBuiltLookField[] = ['background', 'margin', 'shadow', 'size', 'logos'];
  return sentence(order.filter(field => changed.includes(field)).map(field => part[field]()).join(COPY.understoodJoin));
}
