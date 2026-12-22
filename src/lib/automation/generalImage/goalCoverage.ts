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
 * request word, `done` reads the plan's words and operation names. `done` is wide on purpose; `named` is the narrower wording
 * that shows one step is this edit.
 */
const EDITS: readonly Readonly<{ ask: RegExp; done: RegExp; named?: RegExp }>[] = [
  { ask: /^(?:str[aei]{1,2}g?h?t{1,2}h?e?n(?:ed|ing)?|crooked|tilted|slanted|wonky|lopsided)$/u, done: /str[aei]{1,2}g?h?t|\blevel(?:ed|ing|led|ling)?\b|tilt|rotat|crooked|slant|perspective|vertical|upright|\bangle|align/u },
  { ask: /^crop(?:ped|ping)?$/u, done: /crop|frame|trim|square|tight|margin|aspect|extend|expand|pad/u, named: /crop|fram|trim|tight/u },
  { ask: /^(?:sharpen(?:ed|ing)?|sharper|crisper)$/u, done: /sharp|crisp|clarity|clear|upscale|focus/u, named: /sharp|crisp|clarity/u },
  { ask: /^(?:blur|blurred|blurring)$/u, done: /blur|soft|bokeh|focus|sharp|clear/u, named: /blur|soft|bokeh/u },
  { ask: /^(?:upscale|enlarge)$/u, done: /upscale|enlarg|resiz|resolution|bigger|larger|scale/u },
  { ask: /^(?:mirror(?:ed)?|flip(?:ped)?)$/u, done: /mirror|flip/u },
  { ask: /^(?:vivid|vibrant|saturated|punchier)$/u, done: /vivid|vibran|satur|colou?r|punch|rich|pop|tone|contrast/u, named: /vivid|vibran|satur|colou?r|punch/u },
  { ask: /^(?:brighten(?:ed)?|brighter)$/u, done: /bright|light|expos|level|shadow|tone|white|colou?r|vibran|satur/u, named: /bright|light|expos/u },
  { ask: /^(?:darken(?:ed)?|darker)$/u, done: /dark|expos|level|shadow|tone|bright|light|black|colou?r|stain/u, named: /dark|expos/u },
];

/** Other words that name an edit: enough to start a new part after "and", and to be missed on their own. */
const EDIT_WORDS: ReadonlySet<string> = new Set(('add remove delete erase replace swap change recolor recolour paint cut clean fix fill resize rotate extend expand '
  + 'center centre warm lighten soften smooth retouch write turn increase reduce decrease boost lower raise adjust correct match hide '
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

/** `named`: inside double quotes, or one of several capitalised words in lower-case text ("Sharper Image"): a name, not a request. */
interface Word { readonly text: string; readonly start: number; readonly end: number; readonly named: boolean }

function wordsOf(text: string): Word[] {
  const quoted = [...text.matchAll(/"[^"]*"|“[^”]*”|«[^»]*»/gu)].map(match => [match.index, match.index + match[0].length] as const);
  const found = [...text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu)];
  const capital = found.map(match => /^\p{Lu}\p{Ll}/u.test(match[0]));
  const titled = capital.filter(Boolean).length * 2 >= found.length;
  const joined = (at: number) => at > 0 && at < found.length && capital[at - 1] === true && capital[at] === true
    && text.slice(found[at - 1]!.index + found[at - 1]![0].length, found[at]!.index) === ' ';
  return found.map((match, at) => ({
    text: match[0].toLowerCase().replace(/’/gu, '\''), start: match.index, end: match.index + match[0].length,
    named: quoted.some(([from, to]) => match.index > from && match.index < to) || !titled && (joined(at) || joined(at + 1)),
  }));
}

const editOf = (word: string) => EDITS.find(edit => edit.ask.test(word));
const namesEdit = (word: string): boolean => EDIT_WORDS.has(word) || editOf(word) !== undefined || LOOK_WORDS.has(word);
const joinWords = (part: readonly Word[]): string => part.map(word => word.text).join(' ');

const FAULT = /^(?:crooked|tilted|slanted|wonky|lopsided)$/u;
/** Follows an edit word without being the thing it describes: "cropped square", "mirror it horizontally". */
const MANNER = /^(?:horizontally|vertically|left|right|square|tight|tightly|tighter|close|closer|slightly|around|down|properly)$/u;
const DEFINITE = /^(?:the|this|that|these|those|my|our|your|his|her|its|their)$/u;
const NEGATED = /\b(?:(?:no|not|never|without|avoid|nor)|(?:never|without|avoid|not to|not be|no need (?:to|for)|rather than|instead of|(?:doesn'?t|does not|don'?t|do not|shouldn'?t|should not|must not|mustn'?t)(?! (?:forget|hesitate|mind|like|know|look)\b))\b.*)$/u;

const negated = (part: readonly Word[], at: number): boolean => {
  const before = joinWords(part.slice(0, at));
  return !FAULT.test(part[at]!.text) && !/\bwhy (?:don'?t|do not)\b/u.test(before) && NEGATED.test(before);
};

/**
 * Whether the edit word at `at` asks for that edit. Shop goods carry the same words ("crop top", "mirrored cabinet",
 * "sharpening stone", "the darker door"), and so does what the person already did ("I straightened it").
 */
function asksEdit(part: readonly Word[], at: number): boolean {
  const { text, named } = part[at]!;
  if (named || editOf(text) === undefined || negated(part, at)) return false;
  const before = part[at - 1]?.text;
  const next = part[at + 1]?.text;
  const thing = next !== undefined && !FILLER.has(next) && !MANNER.test(next) && !namesEdit(next);
  if (/^mirror$/u.test(text)) return !thing && (before === undefined || /^(?:and|to|or|please|pls|then|also|just|you)$/u.test(before));
  if (/^flip$/u.test(text) && /^(?:flops?|tops?|phones?|charts?|lids?|cases?|covers?)$/u.test(next ?? '')) return false;
  if (/^crop$/u.test(text) && /^(?:tops?|hoodies?|jackets?|circles?|marks?)$/u.test(next ?? '')) return false;
  if (/ing$/u.test(text)) return !thing && (before === undefined || FILLER.has(before) || namesEdit(before) || LEADING.test(before));
  if (FAULT.test(text)) {
    return !(thing && before !== undefined && (DEFINITE.test(before) || /^an?$/u.test(before))
      && part.some(word => EDIT_WORDS.has(word.text) && !GENERIC.has(word.text)));
  }
  if (/ed$/u.test(text)) {
    return !thing && (/\b(?:wants?|needs?|like|should|must|be|get|please|more)\b/u.test(joinWords(part.slice(0, at)))
      || part.slice(0, at).every(word => LEADING.test(word.text)) && (next === undefined || MANNER.test(next) || /^(?:to|in|for|and)$/u.test(next)));
  }
  if (!thing || before === undefined) return true;
  return !DEFINITE.test(before) && !(/^(?:vivid|vibrant)$/u.test(text) && STATEMENT.test(joinWords(part.slice(0, at))));
}

const NOUNISH = /^(?:clean|cut|paint|polish|match|cover|center|centre|warm|correct|fill|tone|write|set)$/u;
/** Whether the text opens with an edit verb: "remove the logo", and not "clean lines matter to us". */
function opensWithEdit(part: readonly Word[]): boolean {
  const at = part.findIndex(word => !LEADING.test(word.text));
  const next = part[at + 1]?.text;
  return at >= 0 && EDIT_WORDS.has(part[at]!.text) && !(NOUNISH.test(part[at]!.text) && next !== undefined && !FILLER.has(next));
}
const opensPart = (word: string | undefined): boolean => word !== undefined && (namesEdit(word) || OPENERS.has(word));

/** The request cut into parts: at sentence ends, at but/then/also, before "without", and where and/comma starts an edit. */
function partsOf(goal: string): Word[][] {
  const words = wordsOf(goal);
  const parts: Word[][] = [];
  let part: Word[] = [];
  const cut = () => { if (part.length) parts.push(part); part = []; };
  // "do not straighten, crop or sharpen" and "without cropping and straightening" are one refusal, not a refusal and a request.
  const sameRefusal = (index: number): boolean => {
    const said = joinWords(part);
    const verb = words[index]!.text === 'and' ? words[index + 1]?.text ?? '' : words[index]!.text;
    if (/\bwithout\b/u.test(said) && /ing$/u.test(verb)) return true;
    if (!/\b(?:don'?t|do not|never|without|no need to)\b/u.test(said)) return false;
    const rest = /^[^.;!?\n]*/u.exec(goal.slice(words[index]!.start))![0].split(/\b(?:but|then|just|only|please)\b/u)[0]!;
    return /^[^\s,]+(?:\s*,\s*[^\s,]+)*,?\s+(?:or|nor)\s/u.test(rest);
  };
  words.forEach((word, index) => {
    const previous = words[index - 1];
    const gap = previous ? goal.slice(previous.end, word.start) : '';
    const next = words[index + 1]?.text;
    if (/[.;!?\n]/u.test(gap) || /^(?:but|then|also|plus|without|except)$/u.test(word.text)
      || /\s[-–—]\s/u.test(gap) || /[,&+/:()]/u.test(gap) && opensPart(word.text) && !sameRefusal(index)
      || word.text === 'and' && opensPart(next) && !sameRefusal(index) || word.text === 'so' && /^don'?t$/u.test(next ?? '')) cut();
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
  const text = joinWords(part).replace(/^(?:(?:and|but|then|also|plus|so|please|pls|plz|just) )+/u, '');
  if (/^(?:without \S+ing|except|not|don'?t (?!want|like|need|forget|hesitate|mind)|do not (?!want|like|need|forget|hesitate|mind)|never)\b/u.test(text)) return true;
  if (/^(?:(?:change|touch|alter|edit|move|do) nothing|nothing (?:else|more)|(?:make |do )?no (?:(?:other|more|further) )?(?:changes?|edits?)|(?:make sure|ensure) (?:that )?nothing)\b/u.test(text)) return true;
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
  const edits = item.flatMap((word, at) => editOf(word.text) ? [asksEdit(item, at)] : []);
  if (edits.includes(true) || opensWithEdit(item)) return true;
  if (edits.length > 0 && !item.some(word => EDIT_WORDS.has(word.text))) return false;
  if (item.some(word => LOOK_WORDS.has(word.text) || EDIT_WORDS.has(word.text) && !NOUNISH.test(word.text))) return true;
  const raw = joinWords(item).replace(/^(?:(?:and|so|but|then|also|please|pls|plz|just) )+/u, '');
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
 * Whether a coverage entry points at something the plan really has: an intent (by its id, or its layer's), or its Nth
 * declined part. `keep` (words that ask for no edit) holds only when they do not open with an edit or ask for a plain one,
 * so "straighten it" cannot be filed as something that stays as it is.
 */
function claimHolds({ by, quote }: LayerProgramCoverageEntry, plan: GoalCoveragePlan): boolean {
  if (by === 'keep') {
    return partsOf(quote).every(part => asksToKeep(part) || !opensWithEdit(part) && !part.some((_, at) => asksEdit(part, at)));
  }
  const declined = /^declined-(\d+)$/u.exec(by);
  return declined ? Number(declined[1]) >= 1 && Number(declined[1]) <= (plan.declined?.length ?? 0) : plan.intent.some(item => item.id === by || item.layerId === by);
}

const SAME: readonly RegExp[] = [/^(?:remov|eras|delet|hid|take|wip|rid)/u, /^(?:backgr|backdrop|bg$)/u, /^gr[ae]y/u, /^colou?r/u, /^cent(?:er|re)/u, /^(?:reflection|glare)/u];
/** Whether one planned step's own sentence names everything an item names: the planner did it and only forgot to list it. */
function saidByPlan(content: readonly Word[], says: readonly string[]): boolean {
  return says.some(say => {
    const said = wordsOf(say).map(word => word.text);
    return content.every(({ text }) => (editOf(text)?.named ?? editOf(text)?.done)?.test(say.toLowerCase()) || said.some(word => nearlySame(word.replace(/s$/u, ''), text.replace(/s$/u, ''))
      || SAME.some(kind => kind.test(word) && kind.test(text))));
  });
}

/** Too few known English words to read. Such a request is left to the planner and the critic, never flagged. */
const unreadable = (words: readonly Word[]): boolean => !words.some(word => editOf(word.text))
  && words.filter(({ text }) => FILLER.has(text) || namesEdit(text) || OPENERS.has(text) || SUBJECT.test(text)).length < words.length * 0.3;

/** The parts of `goal` (the person's own words) that `plan` neither does nor declines. */
export function checkGoalCoverage(goal: string, plan: GoalCoveragePlan): GoalCoverageResult {
  const words = wordsOf(goal);
  // An empty list accounts for nothing, so it says as little as no list at all.
  const listed = (plan.coverage?.length ?? 0) > 0;
  const state = listed ? 'accounted' : 'unknown';
  if (unreadable(words)) return Object.freeze({ state, notAddressed: Object.freeze([]), unclear: Object.freeze([]) });
  const says = [...plan.intent.map(item => item.say), ...(plan.declined ?? []).map(item => item.say)];
  const covered = new Set<number>();
  for (const entry of plan.coverage ?? []) {
    if (!claimHolds(entry, plan)) continue;
    for (const start of coveredBy(goal, words, entry.quote)) covered.add(start);
  }
  const planText = [...plan.intent.map(item => item.say),
    ...(plan.declined ?? []).map(item => `${item.say} ${item.reason}`), JSON.stringify(plan.steps)].join(' ').toLowerCase();
  const parts = partsOf(goal).map(part => ({ part, keep: asksToKeep(part) }));
  const excluded = parts.flatMap(({ part, keep }) => part.flatMap((word, at) => keep || negated(part, at) ? editOf(word.text) ?? [] : []));
  const notAddressed: string[] = [];
  const unclear: string[] = [];
  const report = (text: string) => { if (!notAddressed.includes(text)) notAddressed.push(text); };
  for (const { part, keep } of parts) {
    if (keep) continue;
    // A named edit the plan shows no trace of counts even inside a quote: a quote wide enough for two edits hides one.
    const missing = part.filter(({ text }, at) => {
      const edit = editOf(text);
      return edit !== undefined && !excluded.includes(edit) && asksEdit(part, at) && !edit.done.test(planText);
    });
    const verb = opensWithEdit(part);
    for (const [index, item] of itemsOf(goal, part).entries()) {
      const content = item.filter(word => !FILLER.has(word.text));
      // "Can you fix this?" says nothing on its own; the request is the sentence after it.
      if (content.every(word => GENERIC.has(word.text))) continue;
      const lost = content.filter(word => missing.includes(word));
      if (listed && !content.some(word => covered.has(word.start))) {
        // "remove the stamp and the tape": the second thing shares the verb of the first.
        const shares = verb && index > 0 && item[0]!.text === 'and' && DEFINITE.test(item[1]?.text ?? '') && !STATEMENT.test(joinWords(item));
        if (!asks(item) && !shares) unclear.push(phrase(goal, item));
        else if (lost.length > 0 || !saidByPlan(content, says)) report(phrase(goal, item));
      }
      else if (lost.length > 0 && content.some(word => namesEdit(word.text) && !lost.includes(word))) for (const word of lost) report(phrase(goal, [word]));
      else if (lost.length > 0) report(phrase(goal, item));
    }
  }
  return Object.freeze({ state, notAddressed: Object.freeze(notAddressed), unclear: Object.freeze(unclear) });
}

/** Whether a plan does a part an earlier turn left out: a plain edit by any trace of it, anything else by a step that names it. */
export function planDoesPart(part: string, plan: GoalCoveragePlan): boolean {
  const content = wordsOf(part).filter(word => !FILLER.has(word.text));
  const edits = content.flatMap(word => editOf(word.text) ?? []);
  const planText = [...plan.intent.map(item => item.say), JSON.stringify(plan.steps)].join(' ').toLowerCase();
  return edits.length > 0 ? edits.every(edit => edit.done.test(planText)) : saidByPlan(content, plan.intent.map(item => item.say));
}

/** What is still not done after a follow-up: earlier parts the follow-up does not take up, then its own. */
export function carryNotAddressed(earlier: readonly string[], direction: string, own: readonly string[]): readonly string[] {
  const said = wordsOf(direction).filter(word => !FILLER.has(word.text));
  const takenUp = (part: string) => wordsOf(part).some(word => !FILLER.has(word.text) && said.some(entry =>
    nearlySame(entry.text, word.text) || editOf(word.text) !== undefined && editOf(word.text) === editOf(entry.text)));
  return Object.freeze([...new Set([...earlier.filter(part => !takenUp(part)), ...own])]);
}

/** The request parts the critic answers for: each quote of the person's words a planned intent claims, on that intent's layer. */
export function goalPartsForReview(goal: string, coverage: readonly LayerProgramCoverageEntry[] | undefined, intent: readonly LayerIntent[]): readonly Readonly<{ layerId: string; quote: string }>[] {
  const words = wordsOf(goal);
  return (coverage ?? []).flatMap(entry => {
    const item = intent.find(candidate => candidate.id === entry.by || candidate.layerId === entry.by);
    // Words the person never wrote would have the critic fail a correct photo.
    const said = wordsOf(entry.quote);
    return item && said.length > 0 && said.every(word => words.some(own => nearlySame(own.text, word.text))) ? [{ layerId: item.layerId, quote: entry.quote.replace(/\s+/gu, ' ').trim() }] : [];
  });
}
