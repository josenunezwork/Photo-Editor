/**
 * The portable procedure envelope: an additive wrapper a file may carry around
 * a procedure document — `{ version, sourceDigest, manifest, procedure }`,
 * exact key set, nothing else.
 *
 * This parser is deliberately NOT a fourth version in
 * `agentProcedureVersionedWorkspacePolicy.ts`'s closed dispatcher. The import
 * shell unwraps an envelope first — behind its own byte fence — and then hands
 * `procedure` to the *unchanged* dispatcher with `sourceDigest` as the shipped
 * `expectedDigest` argument, so `digest-mismatch` is enforced by the same
 * fail-closed comparison the compiler already owns. Anything this parser
 * refuses simply takes today's path and dies as `unsupported-version`.
 *
 * `declaredManifest` is a claim, never evidence: the review card always
 * recomputes the manifest from the admitted procedure and renders a
 * discrepancy line where the claim differs. The digest proves only that bytes
 * did not change since it was computed — integrity, never identity.
 *
 * Written with the same reflection discipline as `ordinaryVersion` in the
 * dispatcher: plain root only, no own symbols, descriptor-based reads (never
 * property reads, so no user accessor runs), exact key set, a confirming
 * re-read against descriptor churn, and every uncertain outcome → `null`.
 */
const OWN = Object.prototype.hasOwnProperty;
const ARRAY_IS_ARRAY = Array.isArray;
const OBJECT_GET_OWN_PROPERTY_DESCRIPTOR = Object.getOwnPropertyDescriptor;
const OBJECT_GET_OWN_PROPERTY_NAMES = Object.getOwnPropertyNames;
const OBJECT_GET_OWN_PROPERTY_SYMBOLS = Object.getOwnPropertySymbols;
const OBJECT_GET_PROTOTYPE_OF = Object.getPrototypeOf;

const DIGEST = /^[a-f0-9]{64}$/;
const ENVELOPE_KEYS = Object.freeze([
  'version',
  'sourceDigest',
  'manifest',
  'procedure',
] as const);

export const AGENT_PROCEDURE_ENVELOPE_VERSION =
  'agent-procedure-envelope-v1' as const;

export interface AgentProcedureEnvelopeV1 {
  readonly sourceDigest: string;
  /** A claim, rendered as such, never trusted as the manifest. */
  readonly declaredManifest: unknown;
  /** Handed straight to the shipped, unchanged admission call. */
  readonly procedure: unknown;
}

/** Reads one own enumerable data property by descriptor, or throws-to-null. */
function dataValue(root: object, key: string): unknown {
  const descriptor = OBJECT_GET_OWN_PROPERTY_DESCRIPTOR(root, key);
  if (
    !descriptor ||
    !descriptor.enumerable ||
    !OWN.call(descriptor, 'value')
  )
    throw new Error('non-data property');
  return descriptor.value;
}

export function parseAgentProcedureEnvelopeV1(
  value: unknown,
): Readonly<AgentProcedureEnvelopeV1> | null {
  try {
    if (value === null || typeof value !== 'object' || ARRAY_IS_ARRAY(value))
      return null;
    if (
      OBJECT_GET_PROTOTYPE_OF(value) !== Object.prototype ||
      OBJECT_GET_OWN_PROPERTY_SYMBOLS(value).length !== 0
    )
      return null;
    const names = OBJECT_GET_OWN_PROPERTY_NAMES(value);
    if (names.length !== ENVELOPE_KEYS.length) return null;
    for (let index = 0; index < ENVELOPE_KEYS.length; index += 1)
      if (!OWN.call(value, ENVELOPE_KEYS[index]!)) return null;
    const version = dataValue(value, 'version');
    if (version !== AGENT_PROCEDURE_ENVELOPE_VERSION) return null;
    const sourceDigest = dataValue(value, 'sourceDigest');
    if (typeof sourceDigest !== 'string' || !DIGEST.test(sourceDigest))
      return null;
    const declaredManifest = dataValue(value, 'manifest');
    const procedure = dataValue(value, 'procedure');
    // Confirm no descriptor changed while the reads above consulted any traps.
    if (
      dataValue(value, 'version') !== version ||
      dataValue(value, 'sourceDigest') !== sourceDigest ||
      dataValue(value, 'manifest') !== declaredManifest ||
      dataValue(value, 'procedure') !== procedure
    )
      return null;
    return Object.freeze({ sourceDigest, declaredManifest, procedure });
  } catch {
    return null;
  }
}
