export const GENERAL_IMAGE_COLLECTION_INDIVIDUAL_COPY = Object.freeze({
  ready: 'The original photo is open as a new document. Review the request and visual criteria, check the worker, and choose sharing and allowances before starting. This individual task has its own allowance and does not change the collection’s recorded outcome.',
  stale: 'This original photo or recorded collection item has changed. Use Current Photo to capture a fresh source before starting.',
  criteria: 'Visual Criteria',
  criteriaMeaning: 'These are editable request details from the collection. They are included with your desired result only when you select Start.',
  recordedFailure: 'Recorded Collection Outcome',
  outcomes: { 'needs-repair': 'The collection recorded this photo as needing repair.', unresolved: 'The collection recorded an unresolved outcome for this photo.' },
  advisory: 'This describes an earlier collection attempt. It is not a review of the current document or proof that a visual criterion is met.',
  requestTooLong: 'Shorten the desired result or visual criteria before starting.',
  requestCriteria: 'Visual criteria:',
});

/** Editable draft criteria join the ordinary request only on Start; historical outcomes stay outside it. */
export function collectionIndividualRequestGoal(goal: string, criteria: string): string {
  return criteria.trim() ? `${goal}\n\n${GENERAL_IMAGE_COLLECTION_INDIVIDUAL_COPY.requestCriteria}\n${criteria}` : goal;
}
