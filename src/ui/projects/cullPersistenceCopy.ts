/** Copy for Cull Mode's durable rating and flag writes. */

export type CullPersistenceAction = 'rating' | 'flag';

export const CULL_PERSISTENCE_CONTINUE_LABEL = 'Continue Without Saving';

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
