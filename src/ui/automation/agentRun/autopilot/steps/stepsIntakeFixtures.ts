import { parseAgentProcedureEnvelopeV1 } from '@/lib/automation/procedure/agentProcedureEnvelopeV1';
import { admitAgentProcedureVersionedWorkspacePolicy } from '@/lib/automation/procedure/agentProcedureVersionedWorkspacePolicy';
import { sha256Text } from '@/lib/automation/core/index';

/**
 * OAS M3 (ADR 0088 § Receipt) — the four formats a user may already hold, as
 * stored bytes.
 *
 * ADR 0088 promises "no format break: `agent-procedure-v1`, `-v2`, `-v3` and
 * `procedure-envelope-v1` stay readable with no upgrade path". These are the
 * exact JSON strings that promise is measured on. They are *stored bytes*, not
 * builders: a file a person saved last month does not get rebuilt when a type
 * changes, so neither do these. Change one byte and
 * `stepsIntakeReplay.test.ts` goes red against its pinned base-tree verdicts —
 * which is the point, and the mutation receipt this milestone owes.
 */
export const STEPS_INTAKE_FIXTURE_V1 = JSON.stringify({
  version: 'agent-procedure-v1',
  title: 'Reviewed procedure',
  steps: [
    { id: 'status', title: 'Step status', tool: 'gimpshop.get_status', args: {} },
  ],
});

export const STEPS_INTAKE_FIXTURE_V2 = JSON.stringify({
  version: 'agent-procedure-v2',
  title: 'Reviewed Procedure',
  roles: [{ key: 'base', label: 'Base Layer', accepts: ['raster'] }],
  steps: [
    {
      id: 'hide',
      title: 'Step hide',
      tool: 'gimpshop.set_layer_properties',
      args: { visible: false },
      target: { kind: 'layer-role', role: 'base' },
    },
  ],
});

export const STEPS_INTAKE_FIXTURE_V3 = JSON.stringify({
  version: 'agent-procedure-v3',
  title: 'Reviewed Procedure V3',
  policy: { review: 'after-every-mutation', assertionFailure: 'stop-for-review' },
  roles: [{ key: 'subject', label: 'Subject', accepts: ['raster'] }],
  targetSets: [],
  body: [
    {
      kind: 'call',
      id: 'show',
      title: 'Show subject',
      tool: 'gimpshop.set_layer_properties',
      target: { kind: 'role', role: 'subject' },
      args: { visible: true },
    },
  ],
});

/**
 * The envelope wraps the V3 document above and declares its source digest.
 * The digest is a stored literal for the same reason the documents are: a
 * recomputed one could never catch a change in how the digest is computed.
 */
export const STEPS_INTAKE_FIXTURE_ENVELOPE = JSON.stringify({
  version: 'agent-procedure-envelope-v1',
  sourceDigest:
    '1cfeea8f5cf4517f692e58a23fb2414e38f77dc652b4932e047d663084b615cc',
  manifest: { version: 'agent-procedure-provenance-v1', tools: [] },
  procedure: JSON.parse(STEPS_INTAKE_FIXTURE_V3) as unknown,
});

export const STEPS_INTAKE_FIXTURES: ReadonlyArray<
  Readonly<{ format: string; json: string }>
> = Object.freeze([
  Object.freeze({ format: 'agent-procedure-v1', json: STEPS_INTAKE_FIXTURE_V1 }),
  Object.freeze({ format: 'agent-procedure-v2', json: STEPS_INTAKE_FIXTURE_V2 }),
  Object.freeze({ format: 'agent-procedure-v3', json: STEPS_INTAKE_FIXTURE_V3 }),
  Object.freeze({
    format: 'procedure-envelope-v1',
    json: STEPS_INTAKE_FIXTURE_ENVELOPE,
  }),
]);

/**
 * OAS M4 item 8(b) — the import fence, ON the replay path.
 *
 * M3's audit found the replay reproduced the shell's admission order but began
 * one step too late: the shell refuses anything over 262,144 bytes BEFORE it
 * unwraps or dispatches, and the replay never asked. So a fence change could
 * not go red here, and a file the product refuses could still be "admitted" by
 * the receipt that exists to say what the product does with stored files.
 *
 * The bound is the shell's own, pinned to the shell's source by
 * `stepsIntakeReplay.test.ts` so raising it there without raising it here is a
 * red test rather than a silent divergence.
 */
export const STEPS_INTAKE_MAX_IMPORT_BYTES_V1 = 262_144;

/** A stored file the fence refuses: one byte over, and valid JSON otherwise. */
export function stepsIntakeOverFenceFixtureV1(): string {
  const padded = {
    ...(JSON.parse(STEPS_INTAKE_FIXTURE_V3) as Record<string, unknown>),
    title: 'V'.repeat(STEPS_INTAKE_MAX_IMPORT_BYTES_V1),
  };
  const json = JSON.stringify(padded);
  /* c8 ignore next */
  if (new TextEncoder().encode(json).byteLength <= STEPS_INTAKE_MAX_IMPORT_BYTES_V1)
    throw new Error('the over-fence fixture no longer exceeds the fence');
  return json;
}

/** The verdict for a file the fence refused, distinct from every admission. */
export const STEPS_INTAKE_OVER_FENCE_VERDICT_V1 = Object.freeze({
  status: 'refused',
  code: 'import-limit-exceeded',
});

/**
 * Admit one stored file exactly as `ReviewedProcedureWorkspace` does — refuse
 * it outright when it is over the import fence, otherwise unwrap an envelope
 * first and hand its `procedure` plus its `sourceDigest` to the unchanged
 * closed dispatcher — and reduce the answer to a comparable verdict.
 *
 * This is the shell's admission order expressed as a value so it can be
 * replayed. The shell itself is not re-implemented: both the intake route and
 * the tab render the same `ReviewedProcedureWorkspace` module (proved by
 * `StepsPauseWorkspace.identity.test.ts`), so there is exactly one admission
 * path in production and this reproduces its three steps.
 */
export async function stepsIntakeVerdictV1(json: string): Promise<string> {
  if (
    new TextEncoder().encode(json).byteLength >
    STEPS_INTAKE_MAX_IMPORT_BYTES_V1
  )
    return sha256Text(JSON.stringify(STEPS_INTAKE_OVER_FENCE_VERDICT_V1));
  let admissionInput: unknown = json;
  let expectedDigest: string | undefined;
  try {
    const envelope = parseAgentProcedureEnvelopeV1(JSON.parse(json) as unknown);
    if (envelope) {
      admissionInput = envelope.procedure;
      expectedDigest = envelope.sourceDigest;
    }
  } catch {
    // Not JSON, or not an envelope: admit the text itself, unchanged.
  }
  const admitted = await admitAgentProcedureVersionedWorkspacePolicy(
    admissionInput,
    expectedDigest,
  );
  const verdict =
    admitted.status === 'admitted'
      ? {
          status: admitted.status,
          version: admitted.version,
          // The whole admitted audit, not one field: V1/V2 carry `digest`
          // and V3 carries `sourceDigest`/`executionDigest` plus its derived
          // counts, and a replay that compared only what all three share
          // would be blind to exactly the drift this receipt is for.
          audit: admitted.audit,
        }
      : { status: admitted.status, code: admitted.code };
  return sha256Text(JSON.stringify(verdict));
}
