/** Copy for Cull Mode's durable rating and flag writes. */

export type CullPersistenceAction = 'rating' | 'flag';

export function cullPersistenceFailure(action: CullPersistenceAction, title: string): string {
  return `Could not save the ${action} for “${title}”.`;
}

export function cullPersistenceRetryLabel(action: CullPersistenceAction, title: string): string {
  return `Retry ${action} for “${title}”`;
}

export function cullPersistenceSaving(action: CullPersistenceAction, title: string): string {
  return `Saving the ${action} for “${title}”…`;
}
