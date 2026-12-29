import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { whatStays, type NamedTakeBack } from './namedTakeBack';

/**
 * The words people use to ask Ask about its own work and to take part of it back. Both lists are closed and read whole
 * sentences only, so no wish for a photo ever lands here; what the answer is stands in `askWorkStateTurn.ts`.
 */

/** Which photos: numbers count from 1 in the order of the step they belong to; -1 is the last. */
export type NamedPhotos = 'all' | 'selected' | readonly number[];

export type WorkQuestion =
  | { readonly about: 'last-step' | 'steps' | 'photos' | 'left' | 'unsent' | 'changed-since' | 'sent' | 'export-went' | 'opened' | 'unsaved' | 'held' | 'before' | 'undoable' | 'dated' }
  /** "How many did you sharpen", "which ones are brighter now", "did you export the sharpened ones". */
  | { readonly about: 'named'; readonly named: NamedTakeBack; readonly sent: boolean }
  /** What became of one photo, or whether it went out. */
  | { readonly about: 'one-photo'; readonly photo: number | 'selected'; readonly sent: boolean };

export type WorkTakeBack =
  | { readonly kind: 'undo'; /** Steps from the newest, all of them, those Ask made, or the one named. */ readonly steps: number | 'all' | 'asks' | NamedTakeBack;
      /** Nothing but what was named may go. */ readonly only: boolean; readonly photos: NamedPhotos; readonly except: NamedPhotos | null }
  | { readonly kind: 'redo' }
  | { readonly kind: 'less' };

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'];
const COUNTS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const NTH = `(?:${ORDINALS.join('|')}|last)`;
const COUNT = `(?:\\d{1,3}|${COUNTS.join('|')}|couple(?: of)?)`;
const countOf = (word: string): number => word.startsWith('couple') ? 2 : COUNTS.indexOf(word) + 1 || Number(word);

const PIC = '(?:photos?|pictures?|images?|pics?|shots?|ones?)';
const PHOTOS = `(?:${PIC} )?(?:#|number |no\\.? ?)?\\d{1,4}(?:(?:, ?| and |, and | & )#?\\d{1,4})*|(?:the |only the |just the )?${NTH}(?:(?:, | and |, and )(?:the )?${NTH})*(?: ${PIC})?`;
const SELECTED = `(?:these|those|this (?:one|photo|picture|image)|that one|this|(?:the |my )?(?:selected|chosen|marked|picked)(?: ${PIC})?|the ones? (?:i )?(?:selected|chose|picked|marked)|(?:these|those) (?:${COUNT} ?)?${PIC})`;
const WHOLE = new RegExp(`^(?:${PHOTOS})$`, 'u'), IS_SELECTED = new RegExp(`^${SELECTED}$`, 'u');

function photosNamed(text: string): NamedPhotos | null {
  if (IS_SELECTED.test(text)) return 'selected';
  if (!WHOLE.test(text)) return null;
  const figures = [...text.matchAll(/\d+/gu)].map(([figure]) => Number(figure));
  return figures.length ? figures : [...text.matchAll(new RegExp(`\\b${NTH}\\b`, 'gu'))].map(([word]) => word === 'last' ? -1 : ORDINALS.indexOf(word) + 1);
}

function plainSentence(text: string): string {
  const said = text.normalize('NFKC').replace(/[’‘]/gu, "'").toLowerCase().replace(/\s+/gu, ' ').trim().replace(/[\s.!?]+$/u, '');
  return stripConversationalEdgesV1(said).replace(/^(?:(?:oops|ups|oh|no|hmm|ok|okay|hey|so|and|well|wait|sorry|actually|please|(?:can|could) you(?: please)?)[,.!]? )+/u, '')
    .replace(/,? (?:please|again please|thanks|thank you|for me)$/u, '').replace(/[\s.!?,]+$/u, '');
}

const YOU = '(?:you|we|i|ask)';
const ONES = `(?:ones|(?:of )?(?:the |my )?${PIC}|of them)`;
const TODAY = '(?: (?:so far|today|now|just now|here|this (?:morning|time|session)|already|to (?:them|it|these|this project|the project|(?:the|my) (?:photos|pictures))|in (?:this|the) project|with (?:them|it|these|the photos)))*';
const DID = '(?:do|change|edit|make|fix|adjust|touch)';
const QUESTIONS: readonly (readonly [WorkQuestion extends infer Q ? Q extends { about: infer A } ? Exclude<A, 'named' | 'one-photo'> : never : never, readonly string[]])[] = [
  ['last-step', [`what (?:did ${YOU}|have ${YOU}) just (?:${DID}|done|changed|edited)${TODAY}`, `what (?:was|is) the (?:last|latest|newest) (?:thing|step|change|edit)(?: ${YOU} (?:did|made))?${TODAY}`, 'what (?:just )?happened(?: just now)?']],
  ['steps', [`(?:tell me |say |show me |list )?(?:everything |all )?what (?:all )?(?:did ${YOU}|have ${YOU}|${YOU}(?:'ve| have)?) (?:all )?(?:${DID}|done|did|changed|edited|made)${TODAY}`, `(?:show me|list|tell me) (?:the|your|all|all the|my) (?:changes|steps|edits)${TODAY}`, `what (?:has|have) (?:been )?(?:done|changed)${TODAY}`, `what (?:changes|edits) (?:did|have) ${YOU} (?:make|made|done)${TODAY}`, `what's (?:been )?(?:done|changed)${TODAY}`]],
  ['photos', [`(?:which|what) ${ONES} (?:did|have) ${YOU} (?:just )?(?:${DID}|changed|edited|done|touched|fixed)${TODAY}`, `(?:which|what) ${ONES} (?:were|are|got|have been) (?:changed|edited|done|touched)${TODAY}`, `to which ${ONES}`, `how many (?:${PIC} |of them )?(?:did|have) ${YOU} (?:just )?(?:change|edit|do|changed|edited|done)${TODAY}`]],
  ['left', [`what(?:'s| is|s)? (?:still )?(?:left|missing|open|to do|undone|unfinished)(?: to (?:do|be done))?${TODAY}`, `what(?:'s| is) still (?:left|missing|open|to do|to be done)(?: to do)?${TODAY}`, `what (?:do ${YOU}|must ${YOU}) (?:still )?(?:have to|need to)? ?do(?: next)?`, `(?:are ${YOU}|am i|is (?:it|this|everything|the project)) (?:all )?(?:finished|done|ready|complete)${TODAY}`, `how (?:far|many) (?:are|is) (?:${YOU}|it|left|still left|to go)(?: to go)?`, `how many (?:${PIC} |of them )?(?:are|is) (?:still )?(?:done|finished|ready|left|missing|to go|open)${TODAY}`, `how far (?:along )?are ${YOU}`, 'how (?:does|is) (?:the|this|my) project (?:stand|doing|going)']],
  ['unsent', [`(?:which|what) ${ONES} (?:are|were|have|did|do) ?(?:not|n't)(?: been)?(?: yet)? (?:exported|sent|delivered|out|gone out|go out)(?: yet)?`, `(?:which|what) ${ONES} (?:aren't|weren't|haven't|didn't) (?:been )?(?:exported|sent|delivered|out|gone out|go out)(?: yet)?`, `(?:which|what|how many) (?:${ONES} )?(?:are )?(?:still|left) (?:to|need to|have to|must) (?:be )?(?:export|exported|send|sent|go out)`, `how many (?:${PIC} |of them )?(?:are|have) (?:not|n't)(?: been)?(?: yet)? (?:exported|sent|out)(?: yet)?`]],
  ['changed-since', [`(?:which|what|how many)(?: ${ONES})? (?:have |has |was |were )?(?:been )?(?:changed|edited|new|different|are different|are new)(?: ones)? since (?:the|my|our)(?: last)? (?:export|delivery)`, `(?:did|has|have) (?:anything|something|any of them) changed? since (?:the|my)(?: last)? (?:export|delivery)`]],
  ['sent', [`what (?:have|did) ${YOU} (?:already )?(?:sent|send|export|exported|deliver|delivered)(?: (?:to|for) (?:the )?(?:shop|store|client|customer|web ?shop))?${TODAY}`, `(?:which|what|how many)(?: ${ONES})? (?:went|have gone|are|were|got|have been) (?:out|exported|sent|delivered)${TODAY}`, `(?:which|what|how many)(?: ${ONES})? (?:did|have) ${YOU} (?:already )?(?:export|exported|send|sent)${TODAY}`, `when did ${YOU} (?:last )?(?:export|send (?:them|it|the photos))(?: last| the last time)?`, 'when was (?:the|my) last (?:export|delivery)']],
  ['export-went', [`did (?:the|my)(?: last)? (?:export|delivery) (?:work|go through|finish|succeed)(?: out)?`, `(?:was|is) (?:the|my)(?: last)? export (?:ok|okay|fine|complete|finished|done|successful)`, `where (?:did|are|have) (?:the|my)(?: exported)? (?:files|photos|exports|pictures) (?:go|gone|saved|now)?`, 'where (?:are|did you put) (?:the|my) (?:files|exports|exported files|exported photos)']],
  ['opened', [`(?:who|has anyone|has anybody|did anyone|did anybody|did (?:the|my) (?:client|customer|shop)) (?:has )?(?:opened?|seen?|looked at|viewed?|downloaded?|got|get|received?) (?:the |my )?(?:files?|photos?|them|it|exports?|pictures?)(?: .{1,40})?`]],
  ['unsaved', [`(?:is|are) (?:everything|it all|all of (?:it|them)|this|it|all|they|this (?:photo|one|picture)|(?:my|the) (?:photos?|work|changes|project)) (?:all )?saved${TODAY}`, `(?:is )?(?:there )?(?:anything|something) (?:that is |that's )?(?:not|un) ?saved(?: yet)?`, `(?:which|what)(?: ${ONES})? (?:is|are|isn't|aren't) (?:not |still not |still )?(?:un)?saved(?: yet)?`, `what(?:'s| is) (?:not|un) ?saved(?: yet)?`, `did ${YOU} save (?:it|this|everything|them|my work)`]],
  ['held', [`(?:which|what|how many|do any|are there any that)(?: (?:ones|of them|(?:of )?(?:the )?${PIC}))? (?:need|needs|wait for|are waiting for) (?:me|my help|a check|checking|a look|attention)`, `(?:are|is|were) (?:any(?: of them)?|any ${PIC}|something|anything) (?:held(?: back)?|on hold|waiting(?: for me)?|flagged)`, `(?:which|what|how many)(?: ${ONES})? (?:are|were|did ${YOU}) (?:held(?: back)?|on hold|hold back|flagged)`, 'what do you need (?:from me|me for)']],
  ['before', [`how (?:was|did) (?:it|this|that|they|the (?:photo|picture)s?) (?:look )?(?:before|earlier|originally)`, `what (?:did|was) (?:it|this|that|they|the (?:photo|picture)s?) (?:look )?(?:like )?(?:before|earlier|originally)`, `(?:show|let) me (?:see )?(?:how it was|what it looked like|the) before`]],
  ['undoable', [`what (?:can|could) ${YOU} (?:still )?(?:undo|take back)(?: here| now)?`, `(?:can|could) ${YOU} still undo (?:that|it|this|everything)`, `how (?:far|many steps) can ${YOU} (?:undo|go back)`]],
  ['dated', ['(?:do |make (?:it|them) |use )?(?:it )?(?:the )?same (?:thing )?(?:as|like) (?:last (?:week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|yesterday|the (?:other|last) (?:day|week)|on (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))',
    `what did ${YOU} (?:do|change|export|edit) (?:last (?:week|month|year)|yesterday|on (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))`]],
];
const ASKED = QUESTIONS.map(([about, forms]) => [about, new RegExp(`^(?:${forms.join('|')})$`, 'u')] as const);

/** The name of a change inside a question: "sharpen", "brighter", "the white background". */
const NAMED_FORMS = [
  `(?:which|what|how many)(?: ${ONES})? (?:did|have) ${YOU} (?:just )?(?:make |made )?(?<name>[a-z]+(?: [a-z]+)?)${TODAY}`,
  `(?:which|what|how many)(?: ${ONES})? (?:are|were|got|have been|became) (?:made )?(?<name>[a-z]+(?:er|ened|ed|ped))(?: now)?${TODAY}`,
  `did ${YOU} (?:make )?(?<name>[a-z]+) (?:all of them|them all|all(?: ${ONES})?|everything|every one|every photo|them)(?: (?<more>[a-z]+er))?${TODAY}`,
].map(form => new RegExp(`^${form}$`, 'u'));
const SENT_FORM = new RegExp(`^(?:did ${YOU} (?:export|send)|(?:were|are|have)) (?:the |my )?(?<name>[a-z]+(?:er|ened|ed)) (?:ones|photos|pictures)(?: (?:exported|sent|out|been exported|been sent))?(?: yet| too)?$`, 'u');
const ONE_PHOTO = new RegExp(`^what (?:did ${YOU} do|have ${YOU} done|happened|did ${YOU} change|have ${YOU} changed) (?:to|with|on|in|about) (?<photo>${SELECTED}|${PHOTOS})$`, 'u');
const ONE_SENT = new RegExp(`^(?:was|were|is|are|did ${YOU} (?:export|send)|have ${YOU} (?:exported|sent)|has|have) (?<photo>${SELECTED}|${PHOTOS})(?: (?:already|been))*(?: (?:exported|sent|delivered|out|gone out))?(?: (?:already|yet))?$`, 'u');

/** "Sharpen" and "sharpened" are the step "sharpening". */
const stepNoun = (name: string): string => name.replace(/en(?:ed)?$/u, 'ening');

export function readWorkQuestion(text: string): WorkQuestion | null {
  const said = plainSentence(text);
  if (!said || said.length > 120) return null;
  for (const [about, form] of ASKED) if (form.test(said)) return { about };
  const one = ONE_PHOTO.exec(said)?.groups?.photo, photo = one ? photosNamed(one) : null;
  if (photo === 'selected' || photo && photo !== 'all' && photo.length === 1) return { about: 'one-photo', photo: photo === 'selected' ? photo : photo[0]!, sent: false };
  const out = /\b(?:export|send|exported|sent|delivered|out)\b/u.test(said) ? ONE_SENT.exec(said)?.groups?.photo : undefined, went = out ? photosNamed(out) : null;
  if (went === 'selected' || went && went !== 'all' && went.length === 1) return { about: 'one-photo', photo: went === 'selected' ? went : went[0]!, sent: true };
  const sent = SENT_FORM.exec(said)?.groups?.name;
  if (sent) return { about: 'named', named: { said: stepNoun(sent), brings: false }, sent: true };
  for (const form of NAMED_FORMS) {
    const groups = form.exec(said)?.groups;
    if (groups?.name) return { about: 'named', named: { said: stepNoun(groups.more ?? groups.name), brings: false }, sent: false };
  }
  return null;
}

const UNDO = '(?:undo|take back|revert|reverse|roll back|put back|bring back)';
const IT = '(?:it|that|this|them)';
/** "Put these back how they were": the photos stand inside the taking back. */
const AROUND = new RegExp(`^(?:put|take|bring|change|turn|set|get) (?<photos>${SELECTED}|${PHOTOS}) back(?: (?:how|the way|like|as) (?:it|they) (?:was|were)| to (?:how|the way) (?:it|they) (?:was|were)| again)?$`, 'u');
const FOR = new RegExp(`^(?<head>.+?) (?:for|on|of|from|in|only for|only on|just for|just on) (?<photos>${SELECTED}|${PHOTOS})(?: only)?$`, 'u');
const DIRECT = new RegExp(`^(?:only |just )?${UNDO} (?:only |just )?(?<photos>${SELECTED}|(?:the )?${NTH} ${PIC}|${PIC} (?:#|number )?\\d{1,4}(?:(?:, ?| and |, and | & )#?\\d{1,4})*|#\\d{1,4}(?:(?:, ?| and |, and | & )#?\\d{1,4})*|the (?:${ORDINALS.join('|')}))$`, 'u');
const EXCEPT = new RegExp(`^(?<head>.+?),? (?:for |on )?(?:all |everything |every one |the rest |the others )?(?:but|except(?: for)?|apart from|without|other than|not) (?:for |on )?(?<photos>${SELECTED}|${PHOTOS})$`, 'u');
const KEEP_THESE = new RegExp(`^(?:keep|leave) (?<photos>${SELECTED}|${PHOTOS})(?: (?:as (?:it is|they are)|alone))?(?:,| and|, and| but|, but) ${UNDO} (?:the )?(?:others|rest|other ones)$`, 'u');
const LAST_STEPS = new RegExp(`^(?:${UNDO}|go back) (?:the )?(?:last |latest |past )?(?<count>${COUNT})(?: (?:things|steps|changes|edits|times))?$`, 'u');
const STEP_WORD = new RegExp(`^(?:only |just )?${UNDO} (?:only |just )?(?:(?:the )?(?:last|latest|newest)|(?:the|that) (?:last |latest |newest |one )?(?:thing|step|change|edit|action|move))(?: one)?$`, 'u');
/** What the other half of "the last edit ruined it, take it back" must speak of: a step, never a thing in a photo. */
const OF_A_STEP = /\b(?:last (?:one|thing|step|change|edit|move)|(?:you|i) (?:just )?did|by (?:accident|mistake)|a mistake|the change)\b/u;
const EVERYTHING = new RegExp(`^(?:${UNDO} (?:everything|it all|all(?: of (?:it|that|them))?|all (?:the |my )?(?:changes|steps|edits))|put everything back(?: (?:how|the way) it was)?)$`, 'u');
const ASKS_OWN = new RegExp(`^${UNDO} (?:everything|all(?: of it| that)?|all the changes|what|whatever) (?:that )?(?:you|ask)(?:'ve| have)? (?:did|made|done|changed)$`, 'u');
const ONLY_NAMED = new RegExp(`^(?:(?:only|just) )?(?:(?:${UNDO}|take|put|bring|get) )?(?:(?<only>only|just) )?(?<name>(?:the |that )[a-z]+(?: (?!back|off|away|again)[a-z]+)?)(?: (?:back|off|away|again))?$`, 'u');
const REDO = new RegExp(`^(?:redo(?: ${IT}| the last (?:one|step))?|(?:bring|put|get) (?:back )?(?:what|the one|the thing) (?:i|you|we) (?:just )?(?:undid|took back)(?: back)?|undo the undo|do ${IT} again after all)$`, 'u');
const LESS = /^(?:half(?: of)? (?:that|it|as much)|only half(?: of (?:that|it))?|half as (?:much|strong))$/u;
/** Ways to say "take the newest back" that name nothing else. */
const NEWEST = new RegExp(`^(?:undo(?: ${IT})?|${UNDO} ${IT}|(?:put|take|change|bring|turn|set|get) ${IT} back(?: (?:how|the way|like|as) (?:it|they) (?:was|were)| to (?:how|the way) (?:it|they) (?:was|were)| again)?|go back(?: (?:one|a) step)?|(?:one|a) step back|step back)$`, 'u');

function stepsNamed(said: string): Pick<Extract<WorkTakeBack, { kind: 'undo' }>, 'steps' | 'only'> | null {
  if (NEWEST.test(said) || STEP_WORD.test(said)) return { steps: 1, only: false };
  if (ASKS_OWN.test(said)) return { steps: 'asks', only: false };
  if (EVERYTHING.test(said)) return { steps: 'all', only: false };
  const count = LAST_STEPS.exec(said)?.groups?.count;
  if (count) return { steps: countOf(count), only: false };
  const named = ONLY_NAMED.exec(said)?.groups;
  if (named?.name && !photosNamed(named.name) && (/^(?:only|just) /u.test(said) ? / (?:back|off|away)$/u.test(said) || new RegExp(`\\b${UNDO}\\b`, 'u').test(said)
    : new RegExp(`^${UNDO} `, 'u').test(said) || / back$/u.test(said))) return { steps: { said: named.name, brings: false }, only: named.only !== undefined || /^(?:only|just) /u.test(said) };
  const halves = said.split(/[,.;!]+ /u);
  return halves.length === 2 && NEWEST.test(halves[1]!) && OF_A_STEP.test(halves[0]!) ? { steps: 1, only: false } : null;
}

/** Null for anything that is not plainly a wish to take work back, and for "undo that and make it warmer", which goes on with a wish of its own. */
export function readWorkTakeBack(text: string): WorkTakeBack | null {
  if (/\?\s*$/u.test(text) || text.length > 160) return null;
  const whole = plainSentence(text), said = whole.replace(/^not (?:that|this)(?: one)?, (?=\S)/u, '');
  if (REDO.test(said)) return { kind: 'redo' };
  if (LESS.test(said)) return { kind: 'less' };
  if (/\bundid\b/u.test(said)) return null;
  const keep = KEEP_THESE.exec(said)?.groups?.photos, kept = keep ? photosNamed(keep) : null;
  if (kept) return { kind: 'undo', steps: 1, only: false, photos: 'all', except: kept };
  const except = EXCEPT.exec(said)?.groups, spared = except?.photos ? photosNamed(except.photos) : null, exceptHead = except?.head ? stepsNamed(except.head) : null;
  if (spared && exceptHead) return { kind: 'undo', ...exceptHead, photos: 'all', except: spared };
  const inside = (AROUND.exec(said) ?? DIRECT.exec(said))?.groups?.photos, own = inside && !NEWEST.test(said) && !STEP_WORD.test(said) ? photosNamed(inside) : null;
  if (own) return { kind: 'undo', steps: 1, only: false, photos: own, except: null };
  const part = FOR.exec(said)?.groups, chosen = part?.photos ? photosNamed(part.photos) : null, head = part?.head ? stepsNamed(part.head) : null;
  if (chosen && head) return { kind: 'undo', ...head, photos: chosen, except: null };
  const halves = whatStays(said), goes = halves && stepsNamed(halves.goes);
  if (goes && typeof goes.steps === 'object') return { kind: 'undo', ...goes, steps: { ...goes.steps, keeps: halves.stays }, photos: 'all', except: null };
  const steps = stepsNamed(said);
  return steps ? { kind: 'undo', ...steps, photos: 'all', except: null } : null;
}
