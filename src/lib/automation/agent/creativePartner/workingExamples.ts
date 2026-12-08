/**
 * Requests Ask's on-device interpreter drafts as they are worded, per scope: the whole photo, or a marked area. A
 * refusal names the first few of its scope, so it never suggests something that would be refused in turn, and the
 * chips under a refusal can be drawn from the same list (`workingExamples.test.ts` runs every entry through the
 * interpreter in its scope).
 */
export type CreativeAssignmentWorkingExampleV1 = Readonly<{ id: string; label: string; text: string }>;
export type CreativeAssignmentExampleScopeV1 = 'whole-photo' | 'area';

export const CREATIVE_ASSIGNMENT_WORKING_EXAMPLES_V1: Readonly<Record<CreativeAssignmentExampleScopeV1, readonly CreativeAssignmentWorkingExampleV1[]>> = Object.freeze({
  'whole-photo': Object.freeze([
    Object.freeze({ id: 'warmer', label: 'Warmer', text: 'Make it warmer' }),
    Object.freeze({ id: 'contrast', label: 'More contrast', text: 'More contrast' }),
    Object.freeze({ id: 'brighter', label: 'Brighter', text: 'Make it brighter' }),
    Object.freeze({ id: 'black-and-white', label: 'Black and white', text: 'Make it black and white' }),
    Object.freeze({ id: 'more-colourful', label: 'More colourful', text: 'Make it more colourful' }),
  ]),
  area: Object.freeze([
    Object.freeze({ id: 'brighter', label: 'Brighter', text: 'Make it brighter' }),
    Object.freeze({ id: 'blur', label: 'Blur', text: 'Blur it' }),
    Object.freeze({ id: 'black-and-white', label: 'Black and white', text: 'Make it black and white' }),
    Object.freeze({ id: 'warmer', label: 'Warmer', text: 'Make it warmer' }),
    Object.freeze({ id: 'sharpen', label: 'Sharpen', text: 'Sharpen it' }),
    Object.freeze({ id: 'darker', label: 'Darker', text: 'Make it darker' }),
    Object.freeze({ id: 'more-colourful', label: 'More colourful', text: 'Make it more colourful' }),
    Object.freeze({ id: 'pixelate', label: 'Pixelate', text: 'Pixelate it' }),
    Object.freeze({ id: 'own-layer', label: 'Own layer', text: 'Put it on its own layer' }),
    Object.freeze({ id: 'duplicate', label: 'Duplicate', text: 'Duplicate it' }),
  ]),
});

/** How many examples the plain refusal names per scope; its chips show exactly these, in this order. */
export const CREATIVE_ASSIGNMENT_REFUSAL_EXAMPLE_COUNT_V1: Readonly<Record<CreativeAssignmentExampleScopeV1, number>> = Object.freeze({ 'whole-photo': 2, area: 3 });

/** The examples a refusal in `scope` names, in the order it names them: the sentence and its chips read this. */
export function creativeAssignmentRefusalExamplesV1(scope: CreativeAssignmentExampleScopeV1): readonly CreativeAssignmentWorkingExampleV1[] {
  return CREATIVE_ASSIGNMENT_WORKING_EXAMPLES_V1[scope].slice(0, CREATIVE_ASSIGNMENT_REFUSAL_EXAMPLE_COUNT_V1[scope]);
}

/** “A” or “B”, or “A”, “B” or “C”: the first `count` examples of a scope, quoted. */
export function quoteCreativeAssignmentWorkingExamplesV1(scope: CreativeAssignmentExampleScopeV1, count: number = CREATIVE_ASSIGNMENT_REFUSAL_EXAMPLE_COUNT_V1[scope]): string {
  const quoted = CREATIVE_ASSIGNMENT_WORKING_EXAMPLES_V1[scope].slice(0, Math.max(1, count)).map(example => `“${example.text}”`);
  return quoted.length > 1 ? `${quoted.slice(0, -1).join(', ')} or ${quoted.at(-1)!}` : quoted[0]!;
}
