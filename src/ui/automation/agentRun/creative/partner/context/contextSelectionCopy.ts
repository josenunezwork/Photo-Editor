import { countNoun } from '@/lib/shell/copyFormat';

export const CONTEXT_SELECTION_COPY = Object.freeze({
  title: 'Included Context Selection', edit: 'Edit Included Context', cancel: 'Cancel Context Selection', close: 'Close Context Selection',
  apply: 'Apply Context Selection', review: 'Review Updated List',
  meaning: 'Choose the complete context for this ask. Choices stay local until you apply them; saving and model sharing remain separate actions.',
  consequence: 'Applying changed context ends the current unkept candidate review and releases its retained drafts. Kept edits remain in editor History.',
  proposed: 'Choose for This Context Selection', proposedBrief: 'Choose Project Brief for This Context Selection',
  ready: 'Review the content below, then apply the complete selection once or cancel.',
  pending: 'Confirming the selected context…', included: 'The exact reviewed selection is included in this assignment. Actual use is shown separately on the context cards.',
  unchanged: 'The selection is unchanged. Context and candidate review were left as they were.',
  stale: 'The inventory, brief or installed context changed or could no longer be confirmed. Proposed choices are inert. Review the updated list before changing or applying them.',
  reviewMeaning: 'Reviewing the updated list keeps eligible proposed choices, omits removed or unavailable choices, and leaves newly saved items unselected. It does not include context.',
  summaryMeaning: 'Additions and removals compare these choices with the context installed when this list was reviewed.',
  empty: 'This selection is empty. Use the separate Start Fresh action to leave saved context out of this ask, or choose context again. Apply never starts fresh.',
  failed: 'Context inclusion could not be confirmed. Earlier context may already have been withdrawn and unkept candidates released. No context was reinstalled or retried. Refresh Context, then review the updated list, or use the separate Start Fresh recovery.',
  briefActualIncluded: 'Project Brief Included in This Assignment', briefActualExcluded: 'Project Brief Not Included in This Assignment',
  briefChanged: 'The proposed brief changed or is no longer available. Review its current contents before including it.',
  changedChoice: (id: string) => `Proposed item “${id}” changed or is unavailable. Its earlier choice is retained for review.`,
  summary: (selected: number, additions: number, removals: number) =>
    `${countNoun(selected, 'context item')} selected · ${countNoun(additions, 'addition')} · ${countNoun(removals, 'removal')}`,
});
