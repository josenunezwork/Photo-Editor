/**
 * The one rule for whether a provider's reply names the model the engine asked for and priced. Providers answer with a
 * resource path or a pinned snapshot of the same model, so the exact name, with or without "models/", optionally followed
 * by a date (-YYYY-MM-DD or -YYYYMMDD) or a three-digit version (-001), is that model at its price. Anything else is
 * another model: a preview, latest, lite or flash form, a different number, or a longer name that only starts with ours.
 */
export function answeredModelName(model: string, answered: unknown): string | null {
  if (typeof answered !== 'string' || model.length === 0) return null;
  const name = answered.startsWith('models/') ? answered.slice('models/'.length) : answered;
  if (name === model) return name;
  if (!name.startsWith(`${model}-`)) return null;
  const suffix = name.slice(model.length + 1);
  if (/^\d{3}$/.test(suffix)) return name;
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(suffix) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(suffix);
  if (!date) return null;
  const [year, month, day] = [Number(date[1]), Number(date[2]), Number(date[3])];
  const calendar = new Date(Date.UTC(year, month - 1, day));
  return calendar.getUTCFullYear() === year && calendar.getUTCMonth() === month - 1 && calendar.getUTCDate() === day ? name : null;
}

/** True when a reply's model name is the requested model under the rule above. */
export const isAnsweredAsModel = (model: string, answered: unknown): boolean => answeredModelName(model, answered) !== null;

/**
 * A provider's model name in the form a ledger stores (a plain id of at most 100 characters): without "models/", with any
 * other character replaced by "_". Our own model's forms pass unchanged; another model's name never becomes ours.
 */
export function recordableModelName(answered: unknown): string | null {
  if (typeof answered !== 'string') return null;
  const name = (answered.startsWith('models/') ? answered.slice('models/'.length) : answered).slice(0, 100).replace(/[^A-Za-z0-9._-]/g, '_');
  return name.length > 0 ? name : null;
}

/** What a person reads when a call is refused because its model answered as another one earlier in this worker run. */
export const ANSWERED_AS_ANOTHER_MODEL_MESSAGE = 'The provider answered with a different model from the one the engine has a price for, so the engine stopped calling it.';

/**
 * Remembers, for one worker run, the models whose provider answered as another model. Providers redirect a retired name,
 * and only the named model has a reviewed price here, so the first such reply is the last call to that model.
 */
export function createAnsweredModelGuard() {
  const replaced = new Map<string, string>();
  return {
    replaced: (model: string): boolean => replaced.has(model),
    /** The name the provider really sent the first time it answered as another model, bounded to 128 characters. */
    answeredAs: (model: string): string | undefined => replaced.get(model),
    /** True, and remembered, when a reply names another model. A reply that names none is an ordinary bad reply. */
    record(model: string, answered: unknown): boolean {
      if (typeof answered !== 'string' || isAnsweredAsModel(model, answered)) return false;
      if (!replaced.has(model)) replaced.set(model, answered.slice(0, 128));
      return true;
    },
  };
}
export type AnsweredModelGuard = ReturnType<typeof createAnsweredModelGuard>;
