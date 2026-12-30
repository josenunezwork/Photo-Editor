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

export const isAnsweredAsModel = (model: string, answered: unknown): boolean => answeredModelName(model, answered) !== null;

export function recordableModelName(answered: unknown): string | null {
  if (typeof answered !== 'string') return null;
  const name = (answered.startsWith('models/') ? answered.slice('models/'.length) : answered).slice(0, 100).replace(/[^A-Za-z0-9._-]/g, '_');
  return name.length > 0 ? name : null;
}

/** What a person reads when a call is refused because its model answered as another one earlier in this worker run. */
export const ANSWERED_AS_ANOTHER_MODEL_MESSAGE = 'The provider answered with a different model from the one the engine has a price for, so the engine stopped calling it.';

export function createAnsweredModelGuard() {
  const replaced = new Map<string, string>();
  return {
    replaced: (model: string): boolean => replaced.has(model),
    answeredAs: (model: string): string | undefined => replaced.get(model),
    record(model: string, answered: unknown): boolean {
      if (typeof answered !== 'string' || isAnsweredAsModel(model, answered)) return false;
      if (!replaced.has(model)) replaced.set(model, answered.slice(0, 128));
      return true;
    },
  };
}
export type AnsweredModelGuard = ReturnType<typeof createAnsweredModelGuard>;
