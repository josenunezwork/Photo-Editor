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
 * Admit one stored file exactly as `ReviewedProcedureWorkspace` does — unwrap
 * an envelope first and hand its `procedure` plus its `sourceDigest` to the
 * unchanged closed dispatcher — and reduce the answer to a comparable verdict.
 *
 * This is the shell's admission order expressed as a value so it can be
 * replayed. The shell itself is not re-implemented: both the intake route and
 * the tab render the same `ReviewedProcedureWorkspace` module (proved by
 * `StepsPauseWorkspace.identity.test.ts`), so there is exactly one admission
 * path in production and this reproduces its two steps.
 */
export async function stepsIntakeVerdictV1(json: string): Promise<string> {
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
