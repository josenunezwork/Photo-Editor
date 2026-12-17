import { countNoun } from '@/lib/shell/copyFormat';

export const toolGeometryDraftCopy = {
  position: 'Position',
  angle: 'Angle',
  retired: 'The layer or editing context changed. Enter a fresh value.',
  invalid: 'Enter a number, at most ' + countNoun(32, 'character') + '.',
  unavailable: 'Finish the current canvas edit before changing the layer position or angle.',
  refused: 'The change wasn\'t applied. The current value is shown.',
  uncertain: 'Couldn\'t confirm the change. Check the current value and History before editing again.',
  angleSame: (typed: number, shown: number) => typed + '° is the same as ' + shown + '°.',
  appliedWithFailure: 'The change was recorded in History, but something went wrong afterward.',
};
