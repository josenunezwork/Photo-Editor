import { ASK_COPY, ASK_MORE_MOODS, ASK_STARTERS, type AskStarter } from './askCopy';
import { askRequestPartStarter } from './askRequestParts';
import { askNamesUnreadObjectV1 } from './askOnDevice';
import { isGenerationOnlyRequest, isNonPhotoRequest } from './askEnginePrompt';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { CREATIVE_ASSIGNMENT_WORKING_EXAMPLES_V1, creativeAssignmentRefusalExamplesV1, type CreativeAssignmentExampleScopeV1 } from '@/lib/automation/agent/creativePartner/workingExamples';
import { firstWishOfStoryV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentReplyV1 } from '@/lib/automation/agent/creativePartner/assignmentView';

export type AskClarificationAnswer = Readonly<{ label: string; words: string }>;
export type AskClarificationOptions = Readonly<{ question: string; answers: readonly AskClarificationAnswer[] }>;

const PLAIN_CHOICE_MATCHERS: ReadonlyArray<readonly [RegExp, AskClarificationAnswer]> = [
  [/^(?:brighter|lighter|brighten(?: it)?)$/u, { label: 'Brighter', words: 'Make it brighter' }],
  [/^(?:darker|dimmer|darken(?: it)?)$/u, { label: 'Darker', words: 'Make it darker' }],
  [/^(?:warmer|warm(?: it)?(?: up)?)$/u, { label: 'Warmer', words: 'Make it warmer' }],
  [/^(?:cooler|colder|cool(?: it)?(?: down)?)$/u, { label: 'Cooler', words: 'Make it cooler' }],
  [/^(?:sharper|crisper|sharpen(?: it)?)$/u, { label: 'Sharper', words: 'Sharpen it' }],
  [/^(?:softer|gentler|soften(?: it)?)$/u, { label: 'Softer', words: 'Softer' }],
  [/^(?:more )?contrast(?:y|ier)?$/u, { label: 'More contrast', words: 'More contrast' }],
  [/^less contrast$/u, { label: 'Less contrast', words: 'Less contrast' }],
  [/^(?:more )?(?:colou?rful|vivid|vibrant|saturated)$/u, { label: 'More colorful', words: 'Make it more colorful' }],
  [/^(?:less (?:colou?rful|vivid|vibrant|saturated)|muted)$/u, { label: 'Less saturated', words: 'Less saturated' }],
  [/^(?:black (?:and|&) white|b ?& ?w|monochrome|gr[ae]yscale)$/u, { label: 'Black and white', words: 'Make it black and white' }],
  [/^(?:pop|punchy|punchier)$/u, { label: 'Make it pop', words: 'Make it pop' }],
  [/^(?:to |into |as )?(?:a )?(?:square|1:1)$/u, { label: 'Square crop', words: 'Crop to square' }],
  [/^(?:to |into |as )?(?:4:5|portrait)$/u, { label: '4:5 portrait', words: 'Crop 4:5 portrait' }],
  [/^(?:to |into |as )?(?:16:9|widescreen)$/u, { label: '16:9 widescreen', words: 'Crop 16:9' }],
  [/^(?:a )?white background$/u, { label: 'White background', words: 'Make the background white' }],
  [/^blur(?: the)? background$/u, { label: 'Blur background', words: 'Blur the background' }],
  [/^remove(?: the)? background$/u, { label: 'Remove background', words: 'Remove the background' }],
  [/^(?:darken(?: the)?|darker) (?:corners|edges)$/u, { label: 'Darker corners', words: 'Darken the corners' }],
  [/^(?:brighten(?: the)?|lighter|brighter) (?:corners|edges)$/u, { label: 'Brighter corners', words: 'Brighten the corners' }],
];

const AMBIGUOUS_TOPIC_CHOICES: ReadonlyArray<readonly [RegExp, readonly AskClarificationAnswer[]]> = [
  [/\b(?:soft|sharp(?:en|ness)?|focus|blur)\b/u, [
    { label: 'Sharper', words: 'Sharpen it' },
    { label: 'Softer', words: 'Softer' },
  ]],
  [/\b(?:warm(?:th)?|cool|cold|temperature)\b/u, [
    { label: 'Warmer', words: 'Make it warmer' },
    { label: 'Cooler', words: 'Make it cooler' },
  ]],
  [/\b(?:bright(?:ness)?|dark|light|lighting|exposure|dim)\b/u, [
    { label: 'Brighter', words: 'Make it brighter' },
    { label: 'Darker', words: 'Make it darker' },
    { label: 'Fix the lighting', words: 'Fix the lighting' },
  ]],
  [/\b(?:colou?rs?|saturation|vibran|tint)\b/u, [
    { label: 'More colorful', words: 'Make it more colorful' },
    { label: 'Less saturated', words: 'Less saturated' },
    { label: 'Fix the colors', words: 'Fix the colors' },
  ]],
  [/\b(?:contrast|flat|dull|pop|punch)\b/u, [
    { label: 'More contrast', words: 'More contrast' },
    { label: 'Less contrast', words: 'Less contrast' },
    { label: 'Make it pop', words: 'Make it pop' },
  ]],
];

const CLARIFICATION_NEGATED_RE = /^(?:(?:no|nope),?\s+)?(?:don'?t|do not|never|no\b|not\b|i (?:don'?t|do not) want|without\b|avoid\b|stop\b|skip\b)|\b(?:don'?t|do not|never)\s+(?:make|turn|darken|brighten|blur|sharpen|crop|warm|cool|add|remove|delete|put|change|straighten)\b|\bi (?:don'?t|do not) want\b/u;
const CLARIFICATION_FILENAME_OR_URL_RE = /:\/\/|[\\/]|_|(?:\.[a-z0-9]{2,5})\b/iu;
const CLARIFICATION_NARRATIVE_RE = /\b(?:yesterday|last (?:week|month|year)|remember|was|were|went|drove|wore|said|told|took|spent|died|because)\b/u;
const CLARIFICATION_DIRECTIONAL_COMPLAINT_RE = /\btoo (?:dark|bright|light|warm|cool|cold|blurry|sharp|soft|saturated|flat|dull|noisy|grainy|yellow|orange|blue|green)\b/u;

function matchPlainChoice(piece: string): AskClarificationAnswer | null {
  const cleaned = stripConversationalEdgesV1(piece)
    .replace(/^(?:make|turn|crop) (?:it|this) /u, '')
    .replace(/^a (?:bit|little|touch) /u, '');
  if (!cleaned) return null;
  for (const [pattern, answer] of PLAIN_CHOICE_MATCHERS) {
    if (pattern.test(cleaned)) return answer;
  }
  const starter = askRequestPartStarter(cleaned, [...ASK_STARTERS, ...ASK_MORE_MOODS]);
  return starter ? { label: starter.label, words: starter.text } : null;
}

/**
 * When Ask has to ask back, offers the two or three plain-word things the request may mean as clickable buttons.
 * Returns null for unread-object questions, negations, directional complaints, filenames, and non-edit stories.
 */
export function askClarificationOptions(
  words: string,
  reply: CreativeAssignmentReplyV1 | null | undefined,
  onDraft = false,
): AskClarificationOptions | null {
  if (reply?.kind === 'hint' && reply.reason === 'which-quality') {
    return reply.choices && reply.choices.length >= 2
      ? { question: reply.text, answers: reply.choices }
      : null;
  }
  if (!words.trim() || askNamesUnreadObjectV1(words) || isNonPhotoRequest(words) || isGenerationOnlyRequest(words)) return null;
  if (CLARIFICATION_FILENAME_OR_URL_RE.test(words)) return null;
  const cleaned = stripConversationalEdgesV1(words);
  if (!cleaned || CLARIFICATION_NEGATED_RE.test(cleaned)) return null;
  // Explicit "A or B" choice: turn each recognizable side into a plain-word button.
  if (/\bor\b/u.test(cleaned)) {
    const body = cleaned
      .replace(/^(?:should (?:i|we)|would it be better to) /u, '')
      .replace(/^(?:make|turn|crop) (?:it|this|(?:the|this|my) (?:photo|image|picture)) /u, '');
    const pieces = body.split(/\s*(?:,\s*or\s+|\s+or\s+|,\s*)\s*/u).filter(Boolean);
    if (pieces.length >= 2 && pieces.length <= 3) {
      const matched = pieces.map(matchPlainChoice).filter((item): item is AskClarificationAnswer => item !== null);
      const unique = [...new Map(matched.map(item => [item.label, item])).values()];
      if (unique.length >= 2) {
        return { question: 'Which one would you like?', answers: unique.slice(0, 3) };
      }
    }
  }
  // Ambiguous short photo-quality remarks ("a bit soft", "adjust the brightness"): never stories or complaints.
  if (cleaned.split(/\s+/u).length > 6 || CLARIFICATION_NARRATIVE_RE.test(cleaned) || CLARIFICATION_DIRECTIONAL_COMPLAINT_RE.test(cleaned)) {
    return null;
  }
  for (const [pattern, answers] of AMBIGUOUS_TOPIC_CHOICES) {
    if (pattern.test(cleaned)) {
      return { question: ASK_COPY.clarification(words, onDraft), answers };
    }
  }
  return null;
}

/**
 * Showcase item 6: a several-part request the quick edits could not read as one is answered by naming its parts and
 * the starting points they match; a chip sends words the quick edits can draft (both at once, or one), never a preset
 * that only shares a word with the request.
 */
export function askPartsOptions(parts: readonly string[]): { question: string; answers: readonly { label: string; words: string }[] } {
  const matched = parts.map(part => askRequestPartStarter(part, [...ASK_STARTERS, ...ASK_MORE_MOODS]));
  const starters = [...new Map(matched.filter((starter): starter is AskStarter => starter !== null).map(starter => [starter.id, starter])).values()];
  const all = starters.length === parts.length;
  return {
    question: ASK_COPY.partsQuestion(parts, starters.map(starter => starter.label)),
    answers: [...all && starters.length > 1 ? [{ label: ASK_COPY.partsBoth(starters.length), words: starters.map(starter => starter.text).join(' and ') }] : [],
      ...starters.map(starter => ({ label: starter.label, words: starter.text }))],
  };
}

/** The wish a question is about: one left beside a draft, or the first of a story that drafted nothing. What the engine button hands over stays the whole message. */
export function askUnclearWish(besideDraft: string | null, story: string) {
  const wish = besideDraft ?? firstWishOfStoryV1(story);
  if (wish === null) return null;
  const { answers } = askPartsOptions([wish]);
  return { wish, options: besideDraft !== null || answers.length > 0 ? { question: ASK_COPY.clarification(wish), answers } : null };
}

/** The refusal's named examples as chips: on-device starters that send the example's own words. */
export const ASK_REFUSAL_EXAMPLE_STARTERS: Readonly<Record<CreativeAssignmentExampleScopeV1, readonly AskStarter[]>> = Object.freeze({
  'whole-photo': CREATIVE_ASSIGNMENT_WORKING_EXAMPLES_V1['whole-photo'].map(example => Object.freeze({ id: `working-whole-photo-${example.id}`, label: example.label, text: example.text })),
  area: creativeAssignmentRefusalExamplesV1('area').map(example => Object.freeze({ id: `working-area-${example.id}`, label: example.label, text: example.text })),
});

/** Those of the whole photo that have to do with the words that were refused. "Keep the navy color" asks for no color. */
export const askRefusalStartersFor = (words: string): readonly AskStarter[] => creativeAssignmentRefusalExamplesV1('whole-photo', words.replace(/\b(?:keep|leave|do not|don['’]?t)\b[^.!?\n]*/giu, ''))
  .flatMap(({ text }) => ASK_REFUSAL_EXAMPLE_STARTERS['whole-photo'].filter(starter => starter.text === text));

/** A graph's edits by their operation instances, which an Undo that restores a Keep as the draft carries over. */
export const keptEdits = (graph: Readonly<{ operations: readonly Readonly<{ instanceId: string }>[] }>) => graph.operations.map(op => op.instanceId).join(' ');
/** A kept graph's operations by instance, each as its own content. */
export const keptOperationContents = (graph: Readonly<{ operations: readonly Readonly<{ instanceId: string }>[] }>): ReadonlyMap<string, string> =>
  new Map(graph.operations.map(op => [op.instanceId, JSON.stringify(op)]));
/**
 * The instances a standing Keep already holds as they are; null when the draft is that Keep's own graph. A later request
 * can move a slider on an operation the Keep made (warmth brings its own brightness and contrast step, and "more
 * contrast" then raises that one), so ids alone would call the whole graph kept and name the draft by the earlier Keep.
 */
export const unchangedKeptOperations = (kept: ReadonlyMap<string, string>, graph: Readonly<{ operations: readonly Readonly<{ instanceId: string }>[] }>): ReadonlySet<string> | null => {
  const same = graph.operations.filter(op => kept.get(op.instanceId) === JSON.stringify(op)).map(op => op.instanceId);
  return same.length === graph.operations.length && same.length === kept.size ? null : new Set(same);
};
/**
 * The draft's graph with what the Keep already did taken out of a brightness and contrast step both share, for naming
 * only: the kept brightness is not this request's change ("Darker −11% · Contrast +14%" for "more contrast").
 */
export const graphSinceKeep = <G extends CreativeAssignmentGraphV1>(kept: ReadonlyMap<string, string>, graph: G): G => ({
  ...graph,
  operations: graph.operations.map(op => {
    const before = op.kind === 'brightness-contrast' ? kept.get(op.instanceId) : undefined;
    if (op.kind !== 'brightness-contrast' || before === undefined) return op;
    const was = JSON.parse(before) as typeof op;
    return { ...op, brightnessPermille: op.brightnessPermille === was.brightnessPermille ? 0 : op.brightnessPermille,
      contrastPermille: op.contrastPermille === was.contrastPermille ? 0 : op.contrastPermille };
  }),
});

/** The group of answers under a question, and its heading. */
export const ASK_OPTION_GROUP_CLASS = 'grid gap-0.5 border-t border-border pt-2', ASK_OPTION_GROUP_LABEL_CLASS = 'px-2 pb-0.5 text-[11px] font-medium leading-4 text-secondary';
