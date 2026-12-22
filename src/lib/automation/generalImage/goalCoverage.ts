import type { LayerProgramCoverageEntry, LayerProgramDeclinedPart } from './layerProgramContract';
import type { LayerIntent } from './layerProgramTypes';

/**
 * Host check that every part of a request is either in the plan or declined in it. The planner quotes each part and says
 * what does it (`coverage` on a plan reply); this file finds the parts nobody claims. It reads English edit wording and
 * errs towards silence: a false "not done" on a finished photo costs the person more than a missed odd phrase, so an
 * unclaimed part is reported only when it reads as a request.
 */

/** What a plan says it does, for the check against the request. */
export interface GoalCoveragePlan {
  readonly coverage?: readonly LayerProgramCoverageEntry[];
  readonly declined?: readonly LayerProgramDeclinedPart[];
  readonly intent: readonly LayerIntent[];
  /** The plan's layers and reframe: an operation is evidence even when no intent names it. */
  readonly steps: readonly unknown[];
}

export interface GoalCoverageResult {
  /** `unknown`: the reply carried no coverage list (older planners), so only plainly named edits were checked. */
  readonly state: 'accounted' | 'unknown';
  /** The request's own words for each part neither planned nor declined. */
  readonly notAddressed: readonly string[];
  /** Words the planner's list skipped that do not read as a request. Kept for the receipt, never shown as undone. */
  readonly unclear: readonly string[];
}

/**
 * Edits whose wording is plain enough to check against the plan without the planner's own account: `ask` reads one
 * request word, `done` reads the plan's words and operation names. `done` is wide on purpose.
 */
const EDITS: readonly Readonly<{ ask: RegExp; done: RegExp }>[] = [
  { ask: /^(?:str[aei]{1,2}g?h?t{1,2}h?e?n(?:ed|ing)?|crooked|tilted|slanted|wonky|lopsided)$/u, done: /str[aei]{1,2}g?h?t|\blevel(?:ed|ing|led|ling)?\b|tilt|rotat|crooked|slant|perspective|vertical|upright|\bangle|align/u },
  { ask: /^crop(?:ped|ping)?$/u, done: /crop|frame|trim|square|tight|margin|aspect|extend|expand|pad/u },
  { ask: /^(?:sharpen(?:ed|ing)?|sharper|crisper)$/u, done: /sharp|crisp|clarity|clear|upscale|focus/u },
  { ask: /^(?:blur|blurred|blurring)$/u, done: /blur|soft|bokeh|focus|sharp|clear/u },
  { ask: /^(?:upscale|enlarge)$/u, done: /upscale|enlarg|resiz|resolution|bigger|larger|scale/u },
  { ask: /^(?:mirror(?:ed)?|flip(?:ped)?)$/u, done: /mirror|flip/u },
  { ask: /^(?:vivid|vibrant|saturated|punchier)$/u, done: /vivid|vibran|satur|colou?r|punch|rich|pop|tone|contrast/u },
  { ask: /^(?:brighten(?:ed)?|brighter)$/u, done: /bright|light|expos|level|shadow|tone|white|colou?r|vibran|satur/u },
  { ask: /^(?:darken(?:ed)?|darker)$/u, done: /dark|expos|level|shadow|tone|bright|light|black|colou?r|stain/u },
];

/** Other words that name an edit: enough to start a new part after "and", and to be missed on their own. */
const EDIT_WORDS = new Set(('add remove delete erase replace swap change recolor recolour paint cut clean fix fill resize rotate extend expand '
  + 'center centre warm cool lighten soften smooth retouch write turn increase reduce decrease boost lower raise adjust correct match hide '
  + 'cover isolate mask desaturate denoise restore repair move shrink zoom tidy tone wipe whiten polish '
  + 'bump drop insert place smoothen brush scrub undo reframe trim').split(' '));
/** Words that describe a fault or an aim. They mark a request, but a sentence with one may also be only background. */
const LOOK_WORDS = new Set(('sharp blurry dull grainy noisy warmer cooler lighter softer bigger larger smaller cleaner contrast saturation shadow glare reflection').split(' '));
/** Verbs that open a new part after "and" but say nothing alone. */
const OPENERS = new Set('make get give take lose show put use set keep leave dont don\'t do'.split(' '));

/** Politeness, filler and words that only point at the photo. */
const FILLER = new Set((
  'a an the this that these those it its it\'s is are was were be been being am i i\'m im you your u we our us my me he she they them their '
  + 'and or but so then than also too as at by for from in into of off on onto out over to up with if when while where which who what how there here '
  + 'please pls plz kindly thanks thank thx ty hi hello hey ok okay can could would will should may might must do does did just really very quite bit little lot '
  + 'quick quickly slightly some any more most much less all every each both now again maybe perhaps like want wants wanted need needs needed trying try '
  + 'put make makes making made get gets give take let lets use set have has had got look looks looking looked feel seem nice nicer good better best great '
  + 'proper properly right well way thing things stuff something everything anything sure possible kind sort able help '
  + 'photo photos picture pictures pic pics image images img shot shots photograph edit edited edits version '
  + 'shop store website site listing listings page catalog catalogue etsy ebay amazon shopify instagram customers customer sell selling sale online').split(' '));

/** Edit verbs that name no edit without an object. */
const GENERIC = new Set('fix change adjust correct improve'.split(' '));

const LEADING = /^(?:and|but|then|also|plus|so|please|pls|plz|can|could|would|will|you|i|we|just|to|want|need|like|the)$/u;
const TRAILING = /^(?:and|but|then|also|please|pls|plz|thanks|thank|thx|you|it|this|that|them|too|now)$/u;

interface Word { readonly text: string; readonly start: number; readonly end: number }

const wordsOf = (text: string): Word[] => [...text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu)]
  .map(match => ({ text: match[0].toLowerCase().replace(/’/gu, '\''), start: match.index, end: match.index + match[0].length }));

const editOf = (word: string) => EDITS.find(edit => edit.ask.test(word));
const namesEdit = (word: string): boolean => EDIT_WORDS.has(word) || editOf(word) !== undefined || LOOK_WORDS.has(word);
const opensPart = (word: string | undefined): boolean => word !== undefined && (namesEdit(word) || OPENERS.has(word));

/** The request cut into parts: at sentence ends, at but/then/also, before "without", and where and/comma starts an edit. */
function partsOf(goal: string): Word[][] {
  const words = wordsOf(goal);
  const parts: Word[][] = [];
  let part: Word[] = [];
  const cut = () => { if (part.length) parts.push(part); part = []; };
  words.forEach((word, index) => {
    const previous = words[index - 1];
    const gap = previous ? goal.slice(previous.end, word.start) : '';
    const next = words[index + 1]?.text;
    if (/[.;!?\n]/u.test(gap) || /^(?:but|then|also|plus|without|except)$/u.test(word.text)
      || /\s[-–—]\s/u.test(gap) || /[,&+/:()]/u.test(gap) && opensPart(word.text)
      || word.text === 'and' && opensPart(next) || word.text === 'so' && /^don'?t$/u.test(next ?? '')) cut();
    part.push(word);
  });
  cut();
  return parts;
}

/** A part's listed things: "remove the logo and the price tag" is one part with two items. */
function itemsOf(goal: string, part: readonly Word[]): Word[][] {
  const items: Word[][] = [[]];
  part.forEach((word, index) => {
    const previous = part[index - 1];
    if (previous && (word.text === 'and' || /[,&+/]/u.test(goal.slice(previous.end, word.start)))) items.push([]);
    items.at(-1)!.push(word);
  });
  return items;
}

/** A part that asks for something to stay as it is. The write masks and the critic's protect checks hold it, not a step. */
function asksToKeep(part: readonly Word[]): boolean {
  const text = part.map(word => word.text).join(' ').replace(/^(?:(?:and|but|then|also|plus|so|please|pls|plz|just) )+/u, '');
  if (/^(?:without \S+ing|except|not|don'?t (?!want|like|need)|do not (?!want|like|need)|never)\b/u.test(text)) return true;
  if (/^(?:keep|leave)\b/u.test(text)) return !/^(?:keep|leave) (?:only|just|some|a|an|more|room|space)\b/u.test(text);
  return /^(?:preserve|protect)\b|\b(?:unchanged|untouched|as is|as it is|stay|stays|remain|remains)\b/u.test(text);
}

/** Words that turn a plain statement into a request: "the lock looks green", "it should be brass", "less yellow". */
const COMPLAINT = /\b(?:too|should|must|needs|looks?|wrong|off|hard|less|more|instead|missing|can'?t|cannot|to be|came out|(?:turned|shows) (?:out|up))\b/u;
/** What an edit is usually about. Named with no verb it is a request ("white background, no shadow"); in a sentence it is not. */
const SUBJECT = /\b(?:(?:back|bak)gr?o\S+|bg|backdrop|white|black|gr[ae]y|transparent|plain|logo|text|border|margins?|space|square|cent(?:er|r)ed|wide|size|\d+ ?(?:px|x|dpi|%|percent|inch\S*)\S*|\d+x\d+|no|without|in the (?:middle|cent(?:er|re)))\b/u;
const STATEMENT = /\b(?:is|are|was|were|i'm|we're|took|lost|sent|says?|said|have|has|had|shot|bought|sells?|keeps?|got|use|used|run)\b/u;

/**
 * Whether an unclaimed item with no named edit still asks for something. Anything else is taken as background ("our
 * designer quit", "we use it on mobile") and only noted as `unclear`: shop owners explain themselves far more often than
 * they ask in words this file cannot read.
 */
function asks(item: readonly Word[]): boolean {
  if (item.some(word => namesEdit(word.text))) return true;
  const raw = item.map(word => word.text).join(' ').replace(/^(?:(?:and|so|but|then|also|please|pls|plz|just) )+/u, '');
  const text = raw.replace(/^(?:can|could|would) (?:you|u|we|i) /u, '');
  if (/^(?:i'?d|i would|we'?d|we would) (?:like|love)\b/u.test(raw)) return true;
  if (/^(?:thanks|thank|hi|hello|hey|for (?:my|our|us|an?)|because|since)\b/u.test(text)) return false;
  return COMPLAINT.test(text) || OPENERS.has(text.split(' ')[0]!) || SUBJECT.test(text) && !STATEMENT.test(text);
}

/** The person's own words for a part, without the politeness around it: "Please straighten it," reads "straighten". */
function phrase(goal: string, part: readonly Word[]): string {
  let from = 0;
  let to = part.length;
  while (from < to - 1 && LEADING.test(part[from]!.text)) from += 1;
  while (to > from + 1 && TRAILING.test(part[to - 1]!.text)) to -= 1;
  const text = goal.slice(part[from]!.start, part[to - 1]!.end).replace(/\s+/gu, ' ');
  return /^\p{Lu}\p{Ll}/u.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text;
}

/** One dropped, added, changed or swapped letter in a word of five or more: the planner tidied a typo while quoting. */
function nearlySame(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let head = 0;
  while (head < a.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < Math.min(a.length, b.length) - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const left = a.slice(head, a.length - tail);
  const right = b.slice(head, b.length - tail);
  return left.length <= 1 && right.length <= 1 || left.length === 2 && right.length === 2 && left[0] === right[1] && left[1] === right[0];
}

/** Which request words a quote covers: its exact place, else the request words it repeats. An invented quote covers none. */
function coveredBy(goal: string, words: readonly Word[], quote: string): ReadonlySet<number> {
  const pattern = wordsOf(quote).map(word => word.text.replace(/'/gu, '[\'’]')).join('[^\\p{L}\\p{N}]+');
  if (!pattern) return new Set();
  const places = [...goal.matchAll(new RegExp(pattern, 'giu'))];
  if (places.length > 0) {
    return new Set(words.filter(word => places.some(({ 0: hit, index }) => word.start < index + hit.length && word.end > index)).map(word => word.start));
  }
  const quoted = wordsOf(quote);
  return new Set(words.filter(word => quoted.some(entry => nearlySame(entry.text, word.text))).map(word => word.start));
}

/**
 * Whether a coverage entry points at something the plan really has: an intent, or its Nth declined part. `keep` (words that
 * ask for no edit) holds only when they do not open with an edit or name a plain one, so "straighten it" cannot be filed as something that stays as it is.
 */
function claimHolds({ by, quote }: LayerProgramCoverageEntry, plan: GoalCoveragePlan): boolean {
  if (by === 'keep') {
    const said = wordsOf(quote);
    const first = said.find(word => !LEADING.test(word.text));
    return !(first && EDIT_WORDS.has(first.text)) && !said.some(word => editOf(word.text) !== undefined);
  }
  const declined = /^declined-(\d+)$/u.exec(by);
  return declined ? Number(declined[1]) >= 1 && Number(declined[1]) <= (plan.declined?.length ?? 0) : plan.intent.some(item => item.id === by);
}

/** The parts of `goal` (the person's own words) that `plan` neither does nor declines. */
export function checkGoalCoverage(goal: string, plan: GoalCoveragePlan): GoalCoverageResult {
  const words = wordsOf(goal);
  const listed = plan.coverage !== undefined;
  const covered = new Set<number>();
  for (const entry of plan.coverage ?? []) {
    if (!claimHolds(entry, plan)) continue;
    for (const start of coveredBy(goal, words, entry.quote)) covered.add(start);
  }
  const planText = [...plan.intent.map(item => item.say),
    ...(plan.declined ?? []).map(item => `${item.say} ${item.reason}`), JSON.stringify(plan.steps)].join(' ').toLowerCase();
  const parts = partsOf(goal).map(part => ({ part, keep: asksToKeep(part) }));
  const excluded = parts.filter(entry => entry.keep).flatMap(entry => entry.part.map(word => editOf(word.text)));
  const notAddressed: string[] = [];
  const unclear: string[] = [];
  const report = (text: string) => { if (!notAddressed.includes(text)) notAddressed.push(text); };
  for (const { part, keep } of parts) {
    if (keep) continue;
    // A named edit the plan shows no trace of counts even inside a quote: a quote wide enough for two edits hides one.
    const missing = part.filter(({ text }) => {
      const edit = editOf(text);
      return edit !== undefined && !excluded.includes(edit) && !edit.done.test(planText);
    });
    for (const item of itemsOf(goal, part)) {
      const content = item.filter(word => !FILLER.has(word.text));
      // "Can you fix this?" says nothing on its own; the request is the sentence after it.
      if (content.every(word => GENERIC.has(word.text))) continue;
      const lost = content.filter(word => missing.includes(word));
      if (listed && !content.some(word => covered.has(word.start))) { if (asks(item)) report(phrase(goal, item)); else unclear.push(phrase(goal, item)); }
      else if (lost.length > 0 && content.some(word => namesEdit(word.text) && !lost.includes(word))) for (const word of lost) report(phrase(goal, [word]));
      else if (lost.length > 0) report(phrase(goal, item));
    }
  }
  return Object.freeze({ state: listed ? 'accounted' : 'unknown', notAddressed: Object.freeze(notAddressed), unclear: Object.freeze(unclear) });
}

/** What is still not done after a follow-up: earlier parts the follow-up does not take up, then its own. */
export function carryNotAddressed(earlier: readonly string[], direction: string, own: readonly string[]): readonly string[] {
  const said = wordsOf(direction).filter(word => !FILLER.has(word.text));
  const takenUp = (part: string) => wordsOf(part).some(word => !FILLER.has(word.text) && said.some(entry =>
    nearlySame(entry.text, word.text) || editOf(word.text) !== undefined && editOf(word.text) === editOf(entry.text)));
  return Object.freeze([...new Set([...earlier.filter(part => !takenUp(part)), ...own])]);
}

/** The request parts the critic answers for: each quote a planned intent claims, on that intent's layer. */
export function goalPartsForReview(coverage: readonly LayerProgramCoverageEntry[] | undefined, intent: readonly LayerIntent[]): readonly Readonly<{ layerId: string; quote: string }>[] {
  return (coverage ?? []).flatMap(entry => {
    const item = intent.find(candidate => candidate.id === entry.by);
    return item ? [{ layerId: item.layerId, quote: entry.quote.replace(/\s+/gu, ' ').trim() }] : [];
  });
}
