export const GENERAL_IMAGE_COLLECTION_LEARNING_COPY = Object.freeze({
  back: 'Back to Collection',
  ready: 'This photo is open as a new document. Review the request, check the worker, and choose sharing and allowances before starting. Learning uses its own allowance; the collection remains a separate draft.',
  stale: 'This learning photo or collection draft has changed. Use Current Photo to capture a fresh source before starting.',
  criteria: 'Visual criteria:',
});

/** Criteria remain editable request text; they carry no repair receipt or collection authority. */
export function collectionLearningRequestGoal(goal: string, requirements: readonly Readonly<{ text: string }>[]): string {
  const criteria = [...new Set(requirements.map(requirement => requirement.text.trim()).filter(text => text && text !== goal.trim()))];
  return criteria.length ? `${goal}\n\n${GENERAL_IMAGE_COLLECTION_LEARNING_COPY.criteria}\n${criteria.map(text => `• ${text}`).join('\n')}` : goal;
}
