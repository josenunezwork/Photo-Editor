import { countNoun } from '@/lib/shell/copyFormat';
import type { ProjectTileCullOutcome } from './projectTileCullModel';

export const PROJECT_TILE_CULL_COPY = {
  dismiss: 'Dismiss Result',
  dismissLabel: 'Dismiss the photo rating or flag result',
  excluded: 'The filters hide it now.',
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
    case 'no-op': return `${name} is already ${metadataValue(outcome, true)}.`;
    case 'absent': return `${name} is no longer in this project.`;
    case 'missing': return `The project was not found, so this was not saved.`;
    case 'unconfirmed': return `Could not confirm the change to ${name}. It may have been saved; check the photo before trying again.`;
  }
}
