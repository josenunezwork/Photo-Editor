/** Copy for Cull Mode's durable rating and flag writes. */

export type CullPersistenceAction = 'rating' | 'flag';

export const CULL_PERSISTENCE_CONTINUE_LABEL = 'Continue Without Saving';
export const CULL_PERSISTENCE_CLOSE_NOW_LABEL = 'Close Now';
export const CULL_PERSISTENCE_CLOSE_NOW_EXPLANATION =
  'The save continues after Cull closes. A failed save will appear as an error toast.';

/** Close Now leaves at once, so marks still waiting behind the current save never start. */
export function cullPersistenceCloseNowDrops(waiting: number): string {
  return `Close Now leaves without ${waiting === 1 ? '1 mark' : `${waiting} marks`} still waiting to be saved.`;
}

export function cullPersistenceWaitingLost(waiting: number): string {
  return waiting === 1 ? '1 waiting mark was not saved.' : `${waiting} waiting marks were not saved.`;
}

export function cullPersistenceFailure(action: CullPersistenceAction, title: string): string {
  return `Could not save the ${action} for “${title}”.`;
}

export function cullPersistenceRetryLabel(action: CullPersistenceAction, title: string): string {
  return `Retry ${action} for “${title}”`;
}

export function cullPersistenceContinueLabel(action: CullPersistenceAction, title: string): string {
  return `Continue without saving the ${action} for “${title}”`;
}

export function cullPersistenceSaving(action: CullPersistenceAction, title: string): string {
  return `Saving the ${action} for “${title}”…`;
}

export function cullPersistenceClosingAfterSave(action: CullPersistenceAction, title: string): string {
  return `Saving the ${action} for “${title}”… Cull will close after the save succeeds.`;
}

export function cullPersistenceCloseNowLabel(action: CullPersistenceAction, title: string): string {
  return `Close Cull now while saving the ${action} for “${title}”`;
}
