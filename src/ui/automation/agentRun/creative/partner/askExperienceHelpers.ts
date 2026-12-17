import { ASK_COPY, ASK_MORE_MOODS, ASK_STARTERS, type AskStarter } from './askCopy';
import { askRequestPartStarter } from './askRequestParts';
import { creativeAssignmentRefusalExamplesV1, type CreativeAssignmentExampleScopeV1 } from '@/lib/automation/agent/creativePartner/workingExamples';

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

/** The refusal's named examples as chips: on-device starters that send the example's own words. */
export const ASK_REFUSAL_EXAMPLE_STARTERS: Readonly<Record<CreativeAssignmentExampleScopeV1, readonly AskStarter[]>> = Object.freeze({
  'whole-photo': creativeAssignmentRefusalExamplesV1('whole-photo').map(example => Object.freeze({ id: `working-whole-photo-${example.id}`, label: example.label, text: example.text })),
  area: creativeAssignmentRefusalExamplesV1('area').map(example => Object.freeze({ id: `working-area-${example.id}`, label: example.label, text: example.text })),
});

/** A graph's edits by their operation instances, which an Undo that restores a Keep as the draft carries over. */
export const keptEdits = (graph: Readonly<{ operations: readonly Readonly<{ instanceId: string }>[] }>) => graph.operations.map(op => op.instanceId).join(' ');
