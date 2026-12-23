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

const UNDO_VERB = '(undo|revert|reverse|cancel|remove|drop|lose|take off|get rid of)';
const UNDO_ITEM = `(?:(?:the|that|my|this) )?(?:${[...EFFECT_NAMES].join('|')})(?: (?:look|edit|change|effect|filter|adjustment|grade)s?)?|(?:the|that|my|this) [a-z]+(?: [a-z]+)? (?:look|edit|effect|filter|grade)`;
const UNDO_ITEM_RE = new RegExp(`^(?:${UNDO_ITEM})$`, 'u');
const UNDO_SENTENCE_RE = new RegExp(`^${UNDO_VERB} (?:that|it|${UNDO_ITEM})$`, 'u');
/** The verb of a sentence that takes one thing back, or null: "undo the warmth", "remove the grain look". */
export const undoVerbOf = (words: string): string | null =>
  UNDO_SENTENCE_RE.exec(stripConversationalEdgesV1(repairAskSpellingV1(words).text))?.[1] ?? null;

/** "Undo A, B and C" is "undo A", "undo B" and "undo C": each item gets the verb, until words that are not an item. */
export function expandUndoList(text: string): string {
  const parts = text.split(/(\s*[,;&\n][\s,;&]*(?:(?:and|as well as)\s+)?|\s+(?:and|as well as)\s+)/iu);
  let verb = undoVerbOf(parts[0]!);
  for (let index = 2; index < parts.length; index += 2) {
    const item = parts[index]!;
    // "Then sepia" and "try sepia" ask for something new, though both words are filler elsewhere.
    if (verb && !/^(?:then|but|so|with|just|try)\b/iu.test(item) && UNDO_ITEM_RE.test(stripConversationalEdgesV1(repairAskSpellingV1(item).text))) {
      parts[index - 1] = ', ';
      parts[index] = `${verb} ${item.replace(/^(?:also|please)\s+/iu, '')}`;
    } else verb = undoVerbOf(item);
  }
  return parts.join('');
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
  interpret(input: Input): Interpretation | CreativeAssignmentRefusedV1;
  /** Whether the words step the newest change back, rather than take a named one out. */
  stepsBack(words: string, input: Input): boolean;
  moved(before: Program, after: Program): boolean;
}>): Interpretation | CreativeAssignmentRefusedV1 {
  let end = from;
  while (end < words.length && undoVerbOf(words[end]!) !== null) end += 1;
  // "Then" joins them because no undo list runs across it.
  const texts = [words.slice(0, from).join(' then '), ...words.slice(from, end), words.slice(end).join(' then ')].filter(Boolean);
  let { program, brief } = input;
  let lastChange = input.conversation?.lastChange ?? null;
  const steps = [...input.conversation?.draftSteps ?? []];
  const submitted = new Set<string>();
  // A step that did nothing is added at the end: a later step must not build on it, or drop the proof of an undo before it.
  const unmet: { text: string; clauses: readonly CreativeAssignmentClauseV1[] }[] = [];
  for (const [index, text] of texts.entries()) {
    const request: Input = { ...input, text, program, brief,
      stepOffset: (input.stepOffset ?? 0) + index * budget,
      conversation: input.conversation ? { ...input.conversation, lastChange, lastStep: steps.at(-1) ?? null, firstStep: steps[0] ?? null,
        draftSteps: steps, steeringTrail: index === 0 ? input.conversation.steeringTrail : [] } : null };
    const result = use.interpret(request);
    if (result.code === 'refused') return result;
    const own = result.brief.clauses.filter(clause => result.submittedClauseIds.includes(clause.clauseId));
    if (!own.some(clause => clause.support === 'executable')) {
      unmet.push({ text, clauses: own });
      continue;
    }
    const step = { before: program, after: result.program };
    if (use.stepsBack(text, request)) {
      steps.pop();
      lastChange = steps.length > 0 ? { ...steps.at(-1)!, wordings: [] } : null;
    } else if (use.moved(step.before, step.after)) {
      steps.push(step);
      lastChange = { ...step, wordings: [text] };
    }
    ({ program, brief } = result);
    for (const { clauseId } of own) submitted.add(clauseId);
  }
  const live = brief.clauses.filter(clause => submitted.has(clause.clauseId)).map(clause => clause.clauseId);
  const room = Math.max(0, budget - live.length);
  const named = unmet.slice(0, room).flatMap(item => item.clauses);
  const overflow = unmet.slice(room).map(item => item.text);
  const ids = [...live, ...named.map(clause => clause.clauseId)];
  const nextBrief = parseCreativeAssignmentBriefV1({ ...brief, clauses: consolidateCreativeAssignmentClausesV1({
    clauses: [...brief.clauses.filter(clause => !named.some(item => item.clauseId === clause.clauseId)), ...named],
    operations: program.pre.map(layer => layer.operation), submittedIds: new Set(ids) }) });
  if (!nextBrief) return { code: 'refused', reason: 'invalid-input' };
  return { code: 'interpreted', program, brief: nextBrief, submittedClauseIds: Object.freeze(ids),
    ...(overflow.length > 0 ? { clauseBudgetExceeded: true, appliedWordings: texts.filter(text => !overflow.includes(text)), overflowWordings: overflow } : {}) };
}
