import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import type { CreativeAssignmentLayerProgramV1 as Program } from './assignmentProgram';
import type { CreativeAssignmentBriefV1, CreativeAssignmentClauseV1, CreativeAssignmentRefusedV1 } from './assignmentTypes';
import { parseCreativeAssignmentBriefV1 } from './assignmentValidation';
import { consolidateCreativeAssignmentClausesV1 } from './clauseLedger';
import { repairAskSpellingV1 } from './spellingRepair';

/** The words that take changes back, and the reading of several in one sentence. What one undo does is `intentCompiler.ts`'s. */

export const UNDO_ALL_RE = /^(?:(?:undo|revert|reverse|clear) (?:it all|all|everything|all of (?:it|that|this|them)|all (?:my|the|your|these|those) (?:changes|edits|looks))|undo everything (?:i|you|we) did|take (?:everything|it all|all of it) (?:off|back))$/u;
export const UNDO_BOTH_RE = /^(?:undo|revert|reverse|take (?:off|back)) (?:both|both of (?:them|those|these)|both (?:changes|edits|looks))$/u;

export const NAMED_CHANGE_RE = /^(undo|revert|reverse|cancel|remove|drop|lose|take off|get rid of) (?:(?:the|that|my|this) )?([a-z]+(?: [a-z]+){0,2}?)( (?:look|edit|change|effect|filter|adjustment|grade))?$/u;
/** Names of an effect rather than of something in the photo: "remove the shadow", "the glare" or "the yellow" stay removals. */
export const EFFECT_NAMES: ReadonlySet<string> = new Set('warmth|coolness|brightness|darkness|contrast|saturation|vibrance|clarity|sharpness|sharpening|grain|film grain|vignette|sepia|glow|blur'.split('|'));
export const CHANGE_NAMES: Readonly<Record<string, string>> = Object.freeze({ coolness: 'cool', darkness: 'dark', brightening: 'bright', darkening: 'dark',
  sharpening: 'sharpen', blurring: 'blur', whitening: 'whiten' });

const VERB = '(undo|revert|reverse|cancel|remove|drop|lose|take off|get rid of)';
const SUFFIX = '(?:look|edit|change|effect|filter|adjustment|grade)';
const HEAD_RE = new RegExp(`^${VERB} [a-z]+`, 'u');
const UNDO_THAT_RE = new RegExp(`^${VERB} (?:that|it|this)$`, 'u');
const ITEM_RE = new RegExp(`^((?:the|that|my|this) )?([a-z]+(?: [a-z]+){0,2}?)( ${SUFFIX})?$`, 'u');
/** A word nobody knows, still said as a thing to take back: "undo the logo", "remove the glamour look". */
const UNKNOWN_RE = new RegExp(`^(?:(?:undo|revert|reverse|cancel) (?:the|that|my|this) [a-z]+|${VERB} (?:the|that|my|this) [a-z]+(?: [a-z]+)? ${SUFFIX})$`, 'u');
const SEPARATOR = /((?:\s*[,;&\n]|\s+(?:and|as well as|also|please)(?=[\s,;&]))+\s*)/iu;
/** "Then", "but", "plus", "with" and a new sentence end a list even without a comma. */
const NEW_REQUEST = /((?:\s*[,;]|\s+and)*\s+(?:then|but|plus|with)\s+|[.!?]+\s+)/iu;

type StepsOfQuality = Readonly<Record<string, Readonly<{ steps: readonly (readonly [string, string, number, ...unknown[]])[] }>>>;
/** Whether a change moved the named quality, the way its name says. */
export function movesNamed({ property, implied }: Readonly<{ property: string; implied: number }>, table: StepsOfQuality) {
  const steps = property === 'exposure' || property === 'brightness' ? [...table.exposure!.steps, ...table.brightness!.steps] : table[property]!.steps;
  return (change: Readonly<{ kind: string; field: string; from: number; to: number }>): boolean => steps.some(([kind, field, step]) => change.kind === kind
    && change.field === field && (implied === 0 || step === 0 || (change.to - change.from) * step * implied > 0));
}

/** Ask's own reader of one named change, and the words it knows. */
export type UndoReader = Readonly<{ names(sentence: string): boolean; vocabulary: Readonly<{ nouns: object; phrases: object }> }>;

const plain = (words: string): string => repairAskSpellingV1(words).text.toLowerCase().trim();
/** Whether a sentence takes one thing back: "undo that", "remove the grain look", or a change the draft may not hold. */
export function isUndoSentence(words: string, reader: UndoReader): boolean {
  const said = stripConversationalEdgesV1(plain(words));
  return UNDO_THAT_RE.test(said) || UNKNOWN_RE.test(said) || reader.names(words);
}

/** "Now sepia", "make it warmer" and a bare "warmer" ask for something new; "the exposure" and "sepia" are names. */
function isListed(item: string, verb: string, { names, vocabulary }: UndoReader): boolean {
  const said = stripConversationalEdgesV1(plain(item));
  const [, article, name = '', suffix] = ITEM_RE.exec(said) ?? [];
  if (!name || !plain(item).startsWith(said) || !names(`${verb} ${item}`)) return false;
  return EFFECT_NAMES.has(name) || Object.hasOwn(CHANGE_NAMES, name) || Object.hasOwn(vocabulary.nouns, name)
    || !!article && (!name.includes(' ') || !!suffix || Object.hasOwn(vocabulary.phrases, name));
}

/** "Undo A, B and C" is "undo A", "undo B" and "undo C": each name gets the verb, up to the first words that are not one. */
export function expandUndoList(text: string, reader: UndoReader): string {
  const requests = text.replace(/[^\S\n]+/gu, ' ').split(NEW_REQUEST);
  for (let at = 0; at < requests.length; at += 2) {
    const parts = requests[at]!.split(SEPARATOR);
    const longest = (from: number, accepts: (words: string) => boolean): string | null => {
      for (let end = Math.min(parts.length, from + 3); end > from; end -= 2) {
        const words = parts.slice(from, end).join('');
        if (accepts(words)) { parts.splice(from, end - from, words); return words; }
      }
      return null;
    };
    let verb: string | null = null;
    for (let index = 0; index < parts.length; index += 2) {
      const own = longest(index, words => isUndoSentence(words, reader));
      if (own) verb = HEAD_RE.exec(stripConversationalEdgesV1(plain(own)))![1]!;
      else if (verb && (longest(index, words => isListed(words, verb!, reader)) || UNKNOWN_RE.test(`${verb} ${plain(parts[index]!)}`))) {
        parts[index - 1] = ', ';
        parts[index] = `${verb} ${parts[index]}`;
      } else verb = null;
    }
    const list = parts.join('');
    // The splitter reads a full stop as part of the last item.
    if (list !== requests[at] && /^[.!?]/u.test(requests[at + 1] ?? '')) requests[at + 1] = ', ';
    requests[at] = list;
  }
  return requests.join('');
}

type Step = Readonly<{ before: Program; after: Program }>;
type UndoListInput = Readonly<{
  text: string; program: Program; brief: CreativeAssignmentBriefV1; stepOffset?: number;
  conversation?: Readonly<{ lastChange: (Step & Readonly<{ wordings: readonly string[] }>) | null; lastStep: Step | null; firstStep?: Step | null;
    draftSteps?: readonly Step[]; steeringTrail?: readonly (Step & Readonly<{ text: string }>)[] }> | null;
}>;
type Interpretation = Readonly<{ code: 'interpreted'; program: Program; brief: CreativeAssignmentBriefV1; submittedClauseIds: readonly string[];
  clauseBudgetExceeded?: boolean; appliedWordings?: readonly string[]; overflowWordings?: readonly string[] }>;

/**
 * An undo list, read as the person saying one undo after another: each is interpreted on what the one before it left, as
 * the coordinator would record it. The words before the list, and those after it, are one step each.
 */
export function interpretUndoList<Input extends UndoListInput>(input: Input, words: readonly string[], from: number, budget: number, use: Readonly<{
  undoes(words: string): boolean;
  interpret(input: Input): Interpretation | CreativeAssignmentRefusedV1;
  /** Whether the words step the newest change back, rather than take a named one out. */
  stepsBack(words: string, input: Input): boolean;
  moved(before: Program, after: Program): boolean;
}>): Interpretation | CreativeAssignmentRefusedV1 {
  let end = from;
  while (end < words.length && use.undoes(words[end]!)) end += 1;
  const groups = [words.slice(0, from), ...words.slice(from, end).map(word => [word]), words.slice(end)].filter(group => group.length > 0);
  let { program, brief } = input;
  let lastChange = input.conversation?.lastChange ?? null;
  const { firstStep: first, lastStep: last } = input.conversation ?? {};
  const alone = first && last && !use.moved(first.before, last.before) && !use.moved(first.after, last.after);
  const steps = [...input.conversation?.draftSteps ?? [alone ? null : first, last].flatMap(step => step ?? [])];
  const submitted = new Set<string>();
  let used = 0;
  // A step that did nothing is added at the end: a later step must not build on it, or drop the proof of an undo before it.
  const unmet: { group: readonly string[]; clauses: readonly CreativeAssignmentClauseV1[] }[] = [];
  const overflow: string[] = [];
  for (const [index, asked] of groups.entries()) {
    // One limit counts what the person wrote, before looks merge: words are left off the end of a group until the rest fit.
    let group = asked, own: readonly CreativeAssignmentClauseV1[] = [], result: Interpretation | CreativeAssignmentRefusedV1, request: Input;
    do {
      request = { ...input, text: group.join(' then '), program, brief, // No undo list runs across "then".
        stepOffset: (input.stepOffset ?? 0) + index * budget,
        conversation: input.conversation ? { ...input.conversation, lastChange, lastStep: steps.at(-1) ?? null, firstStep: steps[0] ?? null,
          draftSteps: steps, steeringTrail: index === 0 ? input.conversation.steeringTrail : [] } : null };
      result = use.interpret(request);
      if (result.code === 'refused') {
        if (result.reason !== 'clause-budget') return result;
        group = [];
        break;
      }
      const { submittedClauseIds, brief: { clauses } } = result;
      own = clauses.filter(clause => submittedClauseIds.includes(clause.clauseId));
      if (!own.some(clause => clause.support === 'executable') || used + Math.max(group.length, own.length) <= budget && !result.clauseBudgetExceeded) break;
      group = group.slice(0, -1);
    } while (group.length > 0);
    overflow.push(...asked.slice(group.length));
    if (result.code === 'refused' || group.length === 0) continue;
    if (!own.some(clause => clause.support === 'executable')) {
      unmet.push({ group, clauses: own });
      continue;
    }
    used += Math.max(group.length, own.length);
    const step = { before: program, after: result.program };
    if (use.stepsBack(request.text, request)) {
      steps.pop();
      lastChange = steps.length > 0 ? { ...steps.at(-1)!, wordings: [] } : null;
    } else if (use.moved(step.before, step.after)) {
      steps.push(step);
      lastChange = { ...step, wordings: [request.text] };
    }
    ({ program, brief } = result);
    for (const { clauseId } of own) submitted.add(clauseId);
  }
  const live = brief.clauses.filter(clause => submitted.has(clause.clauseId)).map(clause => clause.clauseId);
  const named: CreativeAssignmentClauseV1[] = [];
  for (const { group, clauses } of unmet) {
    const count = Math.max(group.length, clauses.length);
    if (used + count > budget) { overflow.push(...group); continue; }
    used += count;
    named.push(...clauses);
  }
  if (live.length === 0 && overflow.length > 0) return { code: 'refused', reason: 'clause-budget' };
  const ids = [...live, ...named.map(clause => clause.clauseId)];
  const nextBrief = parseCreativeAssignmentBriefV1({ ...brief, clauses: consolidateCreativeAssignmentClausesV1({
    clauses: [...brief.clauses.filter(clause => !named.some(item => item.clauseId === clause.clauseId)), ...named],
    operations: program.pre.map(layer => layer.operation), submittedIds: new Set(ids) }) });
  if (!nextBrief) return { code: 'refused', reason: 'invalid-input' };
  return { code: 'interpreted', program, brief: nextBrief, submittedClauseIds: Object.freeze(ids),
    ...(overflow.length > 0 ? { clauseBudgetExceeded: true, appliedWordings: words.filter(word => !overflow.includes(word)), overflowWordings: overflow } : {}) };
}
