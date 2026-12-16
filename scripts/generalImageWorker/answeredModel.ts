/**
 * Remembers, for one worker run, the models whose provider answered as another model. Providers redirect a retired name,
 * and only the named model has a reviewed price here, so the first such reply is the last call to that model.
 */
export function createAnsweredModelGuard() {
  const replaced = new Set<string>();
  return {
    replaced: (model: string): boolean => replaced.has(model),
    /** True, and remembered, when a reply names another model. A reply that names none is an ordinary bad reply. */
    record(model: string, answered: unknown): boolean {
      if (typeof answered !== 'string' || answered === model) return false;
      replaced.add(model);
      return true;
    },
  };
}
