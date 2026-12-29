import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { takeBackStepName } from './takeBackFollowUp';

/** "Put the stranger back" (`brings`: what a step took away or changed), or "undo the flip" (the step itself). */
export interface NamedTakeBack {
  /** What was named, as Ask says it back: "the stranger". */
  readonly said: string;
  readonly brings: boolean;
  /** What must stay: "… but keep the flip". */
  readonly keeps?: string;
}

/** A step of History, with what it was asked for in Ask, if it was. */
export interface NameableStep {
  readonly label: string;
  /** The person's words; more than one where a Keep settled several requests. */
  readonly words: readonly string[];
  /** What one click took out. It alone names the step then: the words may name other things too. */
  readonly thing?: string | undefined;
}

const THING = '((?:the|my|our|his|her|their|its|that|those|these) [\\p{L}\\p{N}\' &-]+?)';
/** Where a thing stood before is no new place for it. */
const AS_BEFORE = '(?: (?:where|how|as|like|the way) (?:it|he|she|they) (?:was|were|stood|looked)| (?:as|like) before| (?:in|into|to|on) (?:the|my) (?:photo|picture|image))?';
const BRINGS = [
  `(?:put|bring|get|give(?: me)?|take|turn|change|set|return|let me have) ${THING} back(?: in| on| again)?`,
  // "Change the background again" is a new wish: only words of getting bring a thing back by "again" alone.
  `(?:bring|get|give(?: me)?|let me have) ${THING} again`,
  `(?:put|bring|get|give(?: me)?) back ${THING}(?: again)?`,
  `(?:i(?:'d| would)? (?:want|like|need)|i want to (?:have|see)|(?:can|could|may) i (?:have|get)|let me have|show(?: me)?) ${THING} (?:back|again)(?: in| on| again)?`,
  `(?:let )?${THING} (?:should|can|must|has to|needs to|may)? ?(?:come|be|go) (?:back|there again)(?: in| on| again)?`,
  `(?:return|restore) ${THING}`,
].map(form => new RegExp(`^${form}${AS_BEFORE}$`, 'u'));
const UNDOES = [
  `(?:undo|revert|reverse|roll back|take back|cancel) ${THING}(?: again)?`,
  `(?:take|get) ${THING} (?:off|away|out) again`,
].map(form => new RegExp(`^${form}$`, 'u'));

/** "Undo the warmth but keep the flip": the end names what stays, never what goes. */
const BUT_KEEPS = new RegExp(`^(?<goes>.+?)(?:,? but|,? and|,) (?:please )?(?:keep|leave|not|don't (?:undo|touch|take back)) ${THING}(?: (?:as it is|as is|alone|in|there|on))?$`, 'u');

/** The two halves of such a sentence, or null. */
export function whatStays(sentence: string): { readonly goes: string; readonly stays: string } | null {
  const parts = BUT_KEEPS.exec(sentence), stays = parts?.at(-1), goes = parts?.groups?.goes;
  return goes && stays ? { goes, stays: `the ${stays.replace(/^\S+ /u, '')}` } : null;
}

/** Words that name no thing in the photo and no step of their own. */
const NOTHING_NAMED = /^(?:photo|picture|image|pic|shot|it|one|ones|thing|things|way|change|changes|edit|edits|step|steps|action|effect|filter|adjustment|look|version|draft|rest|everything|all|last|first|start|beginning)$/u;
const FILLER = /^(?:the|a|an|my|our|his|her|their|its|that|this|those|these|old|original|previous|earlier|former|first|whole|same|very|own|real|and|or|of|with|in|on|at|from|to|for|by|next|behind|beside|little|bit)$/u;
/** The thing itself ends where its place or its company begins: "the man with the umbrella". */
const COMPANY = /^(?:with|in|on|at|from|of|behind|beside|next|by|near|under|over|who|that)$/u;

/** Words people use for one another. The first of a group stands for all of them. */
const SAME = new Map([
  ['person', 'man', 'woman', 'guy', 'girl', 'boy', 'stranger', 'people', 'tourist', 'hiker', 'lady', 'passerby', 'somebody', 'someone', 'figure', 'bystander', 'men', 'women', 'child', 'kid'],
  ['background', 'backdrop'], ['cloud', 'sky'], ['cable', 'wire', 'cord'], ['text', 'caption', 'lettering', 'word', 'writing'],
  ['light', 'bright', 'dark', 'exposure', 'brighten', 'darken'], ['warm', 'cool', 'cold', 'temperature'], ['turn', 'rotate', 'rotation', 'rotat'], ['flip', 'mirror'],
].flatMap(([first, ...rest]) => rest.map(word => [stemOf(word), stemOf(first!)] as const)));
/** What takes the color out of a photo, or changes every color in it: "bring the colors back". */
const CHANGES_COLOR = /\b(?:black (?:and|&) white|b&w|gr[ae]y ?scale|monochrome|noir|sepia|invert\w*|desaturat\w*|posteri[sz]e\w*|duotone|colou?rs?)\b/iu;

function stemOf(word: string): string {
  const plain = word.toLowerCase().replace(/colour/u, 'color').replace(/'s$/u, '').replace(/(?:ies)$/u, 'y');
  const cut = plain.replace(/(?:ening|iness|ness|izing|ising|ing|ize|ise|ized|ised|ed|es|er|e|s|th)$/u, '');
  return cut.length >= 3 ? cut.replace(/([bdfgklmnprt])\1$/u, '$1') : plain;
}
const stem = (word: string): string => { const own = stemOf(word); return SAME.get(own) ?? own; };
const wordsOf = (text: string): readonly string[] => text.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}']+/gu) ?? [];
const contentOf = (text: string): readonly string[] => wordsOf(text).filter(word => !FILLER.test(word));

/** Reads a sentence that names what is to come back, or null: a new wish, a place for the thing, or no name at all ("put it back"). */
export function readNamedTakeBack(sentence: string): NamedTakeBack | null {
  const plain = sentence.normalize('NFKC').replace(/[’‘]/gu, "'").trim().toLowerCase().replace(/[.!?]+$/u, '');
  const said = stripConversationalEdgesV1(plain).replace(/^(?:(?:no|oh|ok|okay|sorry|actually|wait|please|but|and|now|then)[, ]+)+/u, '').replace(/[, ]+(?:please|though|now|thanks|after all)$/u, '');
  for (const whole of new Set([said, plain])) {
    const parts = whatStays(whole), text = parts?.goes ?? whole;
    for (const [forms, brings] of [[BRINGS, true], [UNDOES, false]] as const) {
      const thing = forms.map(form => form.exec(text)?.[1]).find(found => found !== undefined);
      if (!thing) continue;
      const head = headOf(thing);
      if (head === null || NOTHING_NAMED.test(head)) return null;
      return { said: `the ${thing.replace(/^\S+ /u, '')}`, brings, ...(parts ? { keeps: parts.stays } : {}) };
    }
  }
  return null;
}

/** "Put the old background back": only a step can have changed it, so it is never a wish for a new one. */
export function namesOldBackground(sentence: string): string | null {
  const named = readNamedTakeBack(sentence);
  return named?.brings && /^the (?:old|original|previous|first|former|real) (?:background|backdrop|sky)$/u.test(named.said) ? named.said.replace(/^the \S+ /u, '') : null;
}

/** "The old blue background" is about the background, "the man with the umbrella" about the man. */
function headOf(thing: string): string | null {
  const words = wordsOf(thing), end = words.findIndex((word, at) => at > 0 && COMPANY.test(word));
  return words.slice(0, end < 0 ? undefined : end).filter(word => !FILLER.test(word)).at(-1) ?? null;
}

const ADDS = /^(?:add|put|place|insert|write|type|paste|draw|import|duplicate|copy|give (?:it|me|the \w+) an?)$/u;
const TAKES_AWAY = /\b(?:remove|take|erase|delete|clear|hide|cut|get rid|without|lose|clean|drop|replace|wipe|heal|retouch|new|swap)\b/u;

/** How well a step answers to the name; 0 when it does not. */
function fitOf({ said, brings }: NamedTakeBack, step: NameableStep): number {
  const head = stem(headOf(said)!), asked = contentOf(said).map(stem);
  const label = takeBackStepName(step.label);
  let best = 0;
  for (const text of step.thing ? [step.thing] : [...step.words, label]) {
    const content = contentOf(text), stems = content.map(stem), at = stems.indexOf(head);
    const byColor = brings && /^colou?rs?$/u.test(headOf(said)!) && CHANGES_COLOR.test(text);
    if (at < 0 && !byColor) continue;
    // "The stranger in the background" took out a stranger, no background.
    if (step.thing && stem(headOf(step.thing) ?? '') !== head) continue;
    if (brings && !step.thing && !byColor) {
      const lead = wordsOf(text)[0] ?? '';
      // What a step brought in or made does not come back by taking the step away: "bring the text back", "bring the blur back".
      if (ADDS.test(lead) || /^Add\b/u.test(step.label) && text === label) continue;
      if (!TAKES_AWAY.test(text.toLowerCase()) && !new RegExp(`\\b(?:the|my|our|his|her|their|its|a|an)\\b[^,.]*\\b${escapeOf(content[at]!)}`, 'iu').test(text)) continue;
    }
    // "The white background" after "give me a white background" is the new one; only a removal can bring that back.
    const others = asked.filter(word => word !== head && stems.includes(word)).length;
    if (brings && !step.thing && others > 0 && !/\b(?:remove|take|erase|delete|hide)\b/iu.test(text)) return 0;
    best = Math.max(best, 1 + others);
  }
  return best;
}
const escapeOf = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/** The newest step that answers best to the name, by its place in `steps` (oldest first), or -1. */
export function findNamedStep(named: NamedTakeBack, steps: readonly NameableStep[]): number {
  let found = -1, best = 0;
  steps.forEach((step, at) => { const fit = fitOf(named, step); if (fit > 0 && fit >= best) { best = fit; found = at; } });
  return found;
}

type NamedStep = Pick<NameableStep, 'label' | 'thing'>;
/** The names of some steps as a person reads them, each once: "Content-aware fill (spoon, crumbs)", "Clear Sky". */
export function nameSteps(steps: readonly NamedStep[]): readonly string[] {
  const things = new Map<string, Set<string>>();
  for (const { label, thing } of steps) {
    const name = takeBackStepName(label), known = things.get(name) ?? new Set<string>();
    if (thing) known.add(thing);
    if (name) things.set(name, known);
  }
  return [...things].map(([name, of]) => (of.size > 0 ? `${name} (${[...of].join(', ')})` : name));
}

const SHOWN = 3;
/** "Warmer, +16%, Clear Sky and 2 more steps", newest first. */
function listSteps(steps: readonly NamedStep[]): string {
  const names = nameSteps(steps), rest = names.length - SHOWN;
  const shown = rest > 0 ? [...names.slice(0, SHOWN), `${rest} more ${rest === 1 ? 'step' : 'steps'}`] : names;
  return shown.length < 2 ? shown[0] ?? '' : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

export const NAMED_TAKE_BACK_COPY = Object.freeze({
  alsoTakesBack: ({ said, brings }: NamedTakeBack, above: readonly NamedStep[]) => `${brings ? `Going back to ${said}` : `Undoing ${said}`} also takes back ${listSteps(above)}.`,
  /** The step that must stay was made after the one that is to go. */
  cannotStay: (goes: NamedStep, stays: NamedStep) => `Nothing was undone. ${listSteps([stays])} came after ${listSteps([goes])}, and Undo goes back in order, so it would go too. To lose only ${listSteps([goes])}, go back to before it in History, then do ${listSteps([stays])} again.`,
  theDraft: 'the draft',
  /** One wish of a draft goes, and the others stay in it. */
  leftDraft: ({ said, brings }: NamedTakeBack, stays: readonly string[]) => `${brings ? `Back to ${said}` : `Took back ${said}`}. Still in the draft: ${stays.join(', ')}.`,
  noStepFor: (thing: string) => `There is no step to take back for the ${thing}.`,
  goBack: 'Go Back',
  tookBack: (steps: readonly NamedStep[]) => `Took back ${listSteps(steps)}.`,
});
