import { ASK_COPY, ASK_MORE_MOODS, ASK_STARTERS, type AskStarter } from './askCopy';
import { askRequestPartStarter } from './askRequestParts';
import { creativeAssignmentRefusalExamplesV1, type CreativeAssignmentExampleScopeV1 } from '@/lib/automation/agent/creativePartner/workingExamples';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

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
