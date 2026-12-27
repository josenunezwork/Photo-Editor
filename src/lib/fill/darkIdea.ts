/** So much of a model's picture may be darker than nearly all that lies around the hole. */
const DARK_IDEA = 0.08;
const NEARLY_ALL = 0.05;

/** Whether a model drew the rest of a shadow on into the hole of `view`: the place would look burnt, and the surround alone does better. */
export function isDarkIdea(view: Uint8Array, picture: Uint8ClampedArray): boolean {
  const around: number[] = [], drawn: number[] = [];
  for (let i = 0; i < view.length; i += 4) { const known = view[i + 3]! > 0, from = known ? view : picture; (known ? around : drawn).push(from[i]! + 2 * from[i + 1]! + from[i + 2]!); }
  const darkest = around.sort((a, b) => a - b)[Math.floor(around.length * NEARLY_ALL)] ?? 0;
  return drawn.filter((v) => v < darkest).length > drawn.length * DARK_IDEA;
}
