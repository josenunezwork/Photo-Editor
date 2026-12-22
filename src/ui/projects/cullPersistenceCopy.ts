/** Copy for Cull's durable rating and flag writes. */

export type CullPersistenceAction = 'rating' | 'flag';

export const CULL_PERSISTENCE_CONTINUE_LABEL = 'Continue Without Saving';
export const CULL_PERSISTENCE_CLOSE_NOW_LABEL = 'Close Now';
export const CULL_PERSISTENCE_CLOSE_NOW_EXPLANATION =
  'Close Now lets this save finish on its own. You will be told if it fails.';

/** Close Now leaves at once, so marks still waiting behind the current save never start. */
export function cullPersistenceCloseNowDrops(waiting: number): string {
  return `Close Now drops the ${waiting === 1 ? 'mark' : `${waiting} marks`} still waiting to be saved.`;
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

/** `waiting` counts the marks queued behind the save now running. "Change" also covers an Undo being saved. */
export function cullPersistenceClosingAfterSave(waiting: number): string {
  return waiting === 0
    ? 'Saving your last change… Cull closes when it is saved.'
    : 'Saving your last changes… Cull closes when they are saved.';
}

export function cullPersistenceCloseNowLabel(action: CullPersistenceAction, title: string): string {
  return `Close Cull now while saving the ${action} for “${title}”`;
}
