import { countNoun } from '@/lib/shell/copyFormat';

export const toolGeometryDraftCopy = {
  position: 'Position',
  angle: 'Angle',
  retired: 'The layer or editing context changed. Enter a fresh value.',
  invalid: 'Enter a complete finite number using at most ' + countNoun(32, 'character') + '.',
  unavailable: 'Finish the current canvas edit before changing layer geometry.',
  refused: 'The geometry edit was not applied. The current value is shown.',
  uncertain: 'The geometry result could not be confirmed. Inspect the current value and History before editing again.',
  appliedWithFailure: 'The geometry edit was recorded in History, but its completion reported a failure.',
};
