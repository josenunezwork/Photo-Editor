import type { CreativeAssignmentGraphV1, CreativeAssignmentSupportV1 } from './assignmentTypes';
import type { CreativeAssignmentReplyPartV1, CreativeAssignmentReplyV1 } from './assignmentView';
import { parseCreativeAssignmentGraphV1 } from './assignmentValidation';
import {
  CREATIVE_ASSIGNMENT_STEPS_V1, creativeAssignmentFieldChangesV1, creativeAssignmentFollowUpV1, creativeAssignmentNamedTreatmentV1,
  type CreativeAssignmentConversationV1, type CreativeAssignmentFieldChangeV1,
} from './intentCompiler';

/**
 * MAGIC1 L5: Ask's reply line. The one product sentence a domain module writes, because it is a
 * deterministic description of the graph a request produced — never a model's words — and every
 * surface that shows a draft must say the same thing about it. Copy lives in this table only.
 */
export const CREATIVE_ASSIGNMENT_REPLY_COPY_V1 = Object.freeze({
  noLastChange: 'Say what to change first, for example “Make it warmer” or “More contrast”.',
  nothingToUndo: 'There is no draft change to undo yet; try “Make it warmer” or “Brighter”.',
  alreadyKept: 'That change is already kept. You can undo it in History.',
  whichQuality: (direction: 'more' | 'less', qualities: readonly string[]) =>
    `${direction === 'more' ? 'More' : 'Less'} of which: ${joinWords(qualities, 'or')}?`,
  lookElsewhere: (label: string) => `“${label}” is in Looks; Ask can’t draft that look on the photo yet.`,
  notUnderstood: 'I can’t make that change here yet; try “Make it warmer” or “More contrast”.',
  undone: (wording: string) => `Took back “${wording}”`,
  look: (label: string) => `${label} look`,
  noChange: 'No change',
});

type Words = Readonly<{ quality: string; more: string; less: string; lessOfMore: string; lessOfLess: string }>;
/** The words for each amount field, in the direction its value moves. Tint has no words of its own. */
const FIELD_WORDS: Readonly<Record<string, Words>> = Object.freeze({
  temperaturePermille: { quality: 'warmth', more: 'Warmer', less: 'Cooler', lessOfMore: 'less warm', lessOfLess: 'less cool' },
  exposureMilliEv: { quality: 'brightness', more: 'Brighter', less: 'Darker', lessOfMore: 'less bright', lessOfLess: 'less dark' },
  brightnessPermille: { quality: 'brightness', more: 'Brighter', less: 'Darker', lessOfMore: 'less bright', lessOfLess: 'less dark' },
  contrastPermille: { quality: 'contrast', more: 'More contrast', less: 'Less contrast', lessOfMore: 'less contrast', lessOfLess: 'more contrast' },
  vibrancePermille: { quality: 'vividness', more: 'More vivid', less: 'Less vivid', lessOfMore: 'less vivid', lessOfLess: 'more vivid' },
  saturationPermille: { quality: 'saturation', more: 'More saturated', less: 'Less saturated', lessOfMore: 'less saturated', lessOfLess: 'more saturated' },
  amountPermille: { quality: 'clarity', more: 'More clarity', less: 'Softer', lessOfMore: 'less clarity', lessOfLess: 'less soft' },
  stdDevMilliPixels: { quality: 'blur', more: 'Blurred', less: 'Less blur', lessOfMore: 'less blur', lessOfLess: 'more blur' },
  scalePermille: { quality: 'sharpness', more: 'Sharper', less: 'Less sharp', lessOfMore: 'less sharp', lessOfLess: 'sharper' },
});
const REVERSED_RECIPES: Readonly<Record<string, string>> = Object.freeze({
  'More pop': 'Less pop', Moodier: 'Less moody', 'Vintage feel': 'Less vintage', 'Cinematic feel': 'Less cinematic', Softer: 'Crisper',
});

function joinWords(words: readonly string[], connective: 'and' | 'or'): string {
  return words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} ${connective} ${words[words.length - 1]}`;
}
const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const lower = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);
const signed = (value: number, digits: number): string => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(digits).replace(/\.0+$/u, '')}`;
/** Rough amount in the slider's own terms: per-cent of its range, EV, or pixels. */
function amount(change: CreativeAssignmentFieldChangeV1): string {
  if (change.field === 'exposureMilliEv') return `${signed(change.to / 1000, 2).replace(/(\.\d)0$/u, '$1')} EV`;
  if (change.kind === 'gaussian-blur') return `${(change.to / 1000).toFixed(1).replace(/\.0$/u, '')} px`;
  return `${signed(Math.round(change.to / 10), 0)} %`;
}

type Phrase = Readonly<{ part: CreativeAssignmentReplyPartV1; words: string; reduction: boolean; change: CreativeAssignmentFieldChangeV1 }>;
function phrases(changes: readonly CreativeAssignmentFieldChangeV1[], small: boolean): readonly Phrase[] {
  const out: Phrase[] = [];
  const vivid = changes.some(item => item.field === 'vibrancePermille') && changes.some(item => item.field === 'saturationPermille')
    && Math.sign(changes.find(item => item.field === 'vibrancePermille')!.to - changes.find(item => item.field === 'vibrancePermille')!.from)
      === Math.sign(changes.find(item => item.field === 'saturationPermille')!.to - changes.find(item => item.field === 'saturationPermille')!.from);
  for (const change of changes) {
    const words = FIELD_WORDS[change.field];
    if (!words || vivid && change.field === 'saturationPermille') continue;
    const delta = change.to - change.from;
    const reduction = change.from !== 0 && Math.abs(change.to) < Math.abs(change.from) && Math.sign(change.to) !== -Math.sign(change.from);
    const direction: 'more' | 'less' = delta > 0 ? 'more' : 'less';
    let text: string;
    if (reduction) {
      const little = small;
      text = `${little ? 'a little ' : ''}${change.from > 0 ? words.lessOfMore : words.lessOfLess}`;
    } else text = lower(delta > 0 ? words.more : words.less);
    if (out.some(item => item.words === text)) continue;
    out.push({ part: Object.freeze({ quality: words.quality, direction }), words: text, reduction, change });
  }
  return out;
}

/**
 * The reply for a settled draft: what the change from `before` to `after` does, named the way the
 * request named it — a look by its Looks name, a recipe by its label, a follow-up as a correction
 * ("A little less warm"), one property with its rough amount ("Warmer, +48 %"), several joined
 * ("Brighter and more contrast"). Null only when there is no change to describe and no words.
 */
export function describeCreativeAssignmentDraftReplyV1(input: Readonly<{
  text: string; before: CreativeAssignmentGraphV1; after: CreativeAssignmentGraphV1; undone?: boolean;
}>): CreativeAssignmentReplyV1 | null {
  const before = parseCreativeAssignmentGraphV1(input.before), after = parseCreativeAssignmentGraphV1(input.after);
  if (!before || !after || typeof input.text !== 'string') return null;
  const copy = CREATIVE_ASSIGNMENT_REPLY_COPY_V1;
  const wording = input.text.trim().replace(/[.!?]+$/u, '').slice(0, 120);
  const changes = creativeAssignmentFieldChangesV1(before, after);
  const follow = creativeAssignmentFollowUpV1(input.text);
  // "A little" only when the person asked for a little: the words decide, not the size of the step.
  const listed = phrases(changes, follow ? follow.small : /\b(?:bit|little|slightly|touch|tad)\b/iu.test(input.text));
  const parts = Object.freeze(listed.map(item => item.part));
  const reply = (text: string): CreativeAssignmentReplyV1 => Object.freeze({ kind: 'draft', text, parts });
  if (input.undone === true) return reply(copy.undone(wording));
  if (changes.length === 0) return reply(copy.noChange);
  const named = follow ? null : creativeAssignmentNamedTreatmentV1(input.text);
  if (named?.kind === 'look' && named.look.operations) return reply(copy.look(named.look.label));
  if (named?.kind === 'recipe') {
    const spec = Object.values(CREATIVE_ASSIGNMENT_STEPS_V1).find(item => item.label === named.label);
    const first = spec?.steps[0];
    const forward = first ? changes.some(item => item.field === first[1] && Math.sign(item.to - item.from) === Math.sign(first[2])) : true;
    return reply(forward ? named.label : REVERSED_RECIPES[named.label] ?? named.label);
  }
  if (listed.length === 0) return reply(copy.noChange);
  if (listed.length === 1 && !listed[0]!.reduction) return reply(`${capitalise(listed[0]!.words)}, ${amount(listed[0]!.change)}`);
  return reply(capitalise(joinWords(listed.map(item => item.words), 'and')));
}

/**
 * The reply when a request changed nothing: what to ask instead, for the cases Ask can say something
 * useful about. Null when the surface's own refusal copy already says it (a duplicate, a target, a
 * number out of range).
 */
export function describeCreativeAssignmentHintV1(input: Readonly<{
  unserved: readonly Readonly<{ wording: string; support: CreativeAssignmentSupportV1 }>[];
  conversation: CreativeAssignmentConversationV1 | null;
}>): CreativeAssignmentReplyV1 | null {
  const copy = CREATIVE_ASSIGNMENT_REPLY_COPY_V1;
  const hint = (reason: Extract<CreativeAssignmentReplyV1, { kind: 'hint' }>['reason'], text: string): CreativeAssignmentReplyV1 => Object.freeze({ kind: 'hint', reason, text });
  for (const clause of input.unserved) {
    const follow = creativeAssignmentFollowUpV1(clause.wording);
    const changesOf = (change: Readonly<{ before: CreativeAssignmentGraphV1; after: CreativeAssignmentGraphV1 }> | null | undefined) => {
      const before = change ? parseCreativeAssignmentGraphV1(change.before) : null, after = change ? parseCreativeAssignmentGraphV1(change.after) : null;
      return before && after ? creativeAssignmentFieldChangesV1(before, after) : [];
    };
    const changes = changesOf(input.conversation?.lastChange);
    if (follow?.kind === 'undo') {
      if (changesOf(input.conversation?.lastStep).length > 0) continue;
      return changes.length > 0 ? hint('already-kept', copy.alreadyKept) : hint('nothing-to-undo', copy.nothingToUndo);
    }
    if (follow) {
      if (changes.length === 0) return hint('no-last-change', copy.noLastChange);
      const qualities = [...new Set(phrases(changes, false).map(item => item.part.quality))];
      if (clause.support === 'needs-clarification' && qualities.length > 1) {
        return hint('which-quality', copy.whichQuality(follow.kind === 'more' || follow.kind === 'double' ? 'more' : 'less', qualities));
      }
      continue;
    }
    const named = creativeAssignmentNamedTreatmentV1(clause.wording);
    if (named?.kind === 'look' && !named.look.operations) return hint('look-elsewhere', copy.lookElsewhere(named.look.label));
    if (clause.support === 'unsupported') return hint('not-understood', copy.notUnderstood);
  }
  return null;
}
