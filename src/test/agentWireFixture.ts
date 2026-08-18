/**
 * Makes an Agent Run provider fixture match the shape the workspace really gets.
 *
 * Both provider transports rebuild the validated envelope into inert JSON
 * containers before it crosses the async boundary —
 * `hostedAgentTransport.inertWire` and `agentCompanion.agentCompanionWire` both
 * end their array branch with `Object.setPrototypeOf(output, null)`. Every array
 * the workspace receives from a real hosted or companion turn therefore has NO
 * `Array.prototype`: `.map`, `.filter`, `.slice`, spread and `for…of` are all
 * `undefined` on it, while `tsc` still sees an ordinary `readonly T[]`.
 *
 * A fixture that returns a plain array literal is consequently not a stand-in
 * for the wire. It lets a consumer that calls an array instance method stay
 * green in the suite and throw `TypeError` in the browser — the exact way the
 * Creative Studio evidence list reached the editor's error boundary, and the
 * way `plan-proposal` steps did in `AgentRunWorkspace`. Route provider fixtures
 * through this so the tests exercise the real thing.
 *
 * Only arrays are detached. `inertWire` also rebuilds records onto
 * `Object.create(null)`; that half is deliberately NOT modelled here, because
 * record-prototype admission is a separate question from this bug class and
 * modelling it silently would widen what these fixtures claim to prove.
 */
export function detachWireArrays<T>(value: T): T {
  if (Array.isArray(value)) {
    const output: unknown[] = [];
    for (let index = 0; index < value.length; index += 1)
      output[index] = detachWireArrays(value[index] as unknown);
    return Object.setPrototypeOf(output, null) as T;
  }
  if (value === null || typeof value !== 'object') return value;
  const source = value as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  for (const key of Object.keys(source)) output[key] = detachWireArrays(source[key]);
  return output as T;
}
