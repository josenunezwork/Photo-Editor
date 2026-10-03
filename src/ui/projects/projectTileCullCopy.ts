import { countNoun } from '@/lib/shell/copyFormat';
import type { ProjectTileCullOutcome } from './projectTileCullModel';

export const PROJECT_TILE_CULL_COPY = {
  dismiss: 'Dismiss Result',
  dismissLabel: 'Dismiss the photo rating or flag result',
  excluded: 'The saved photo did not match the filters used for this edit.',
  historical: 'This result records the returned saved metadata; later edits may differ.',
};

function metadataValue(outcome: ProjectTileCullOutcome, returned = false): string {
  const value = returned ? outcome.returnedValue : outcome.edit.value;
  if (outcome.edit.kind === 'rating') return typeof value === 'number' ? countNoun(value, 'star') : 'unrated';
  return value === 'pick' ? 'pick' : value === 'reject' ? 'reject' : 'unflagged';
}

export function projectTileCullMessage(outcome: ProjectTileCullOutcome): string {
  const name = `“${outcome.target.title}”`;
  switch (outcome.status) {
    case 'pending': return `Saving ${name} as ${metadataValue(outcome)}…`;
    case 'changed': return `Saved ${name} as ${metadataValue(outcome, true)}.`;
    case 'no-op': return `No change was saved for ${name}; the returned photo is ${metadataValue(outcome, true)}.`;
    case 'absent': return `${name} was absent from the returned project.`;
    case 'missing': return `The project was not found; this edit was not saved.`;
    case 'unconfirmed': return `The edit to ${name} is unconfirmed. It may have been saved; review the photo before editing again.`;
  }
}
