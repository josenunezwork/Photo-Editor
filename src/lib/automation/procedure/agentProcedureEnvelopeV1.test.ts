import { describe, expect, it } from 'vitest';

import {
  digestAgentProcedureV3,
  parseAgentProcedureV3,
} from './agentProcedureV3';
import { admitAgentProcedureVersionedWorkspacePolicy } from './agentProcedureVersionedWorkspacePolicy';
import {
  AGENT_PROCEDURE_ENVELOPE_VERSION,
  parseAgentProcedureEnvelopeV1,
} from './agentProcedureEnvelopeV1';

const procedure = () => ({
  version: 'agent-procedure-v3',
  title: 'Show the subject',
  policy: {
    review: 'after-every-mutation',
    assertionFailure: 'stop-for-review',
  },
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

async function sourceDigest(): Promise<string> {
  const parsed = parseAgentProcedureV3(procedure());
  if (!parsed) throw new Error('fixture procedure did not parse');
  return digestAgentProcedureV3(parsed);
}

function envelope(digest: string): Record<string, unknown> {
  return {
    version: AGENT_PROCEDURE_ENVELOPE_VERSION,
    sourceDigest: digest,
    manifest: { claimed: true },
    procedure: procedure(),
  };
}

describe('agent procedure envelope parsing', () => {
  it('parses an exact-key envelope and returns the claim and procedure untouched', async () => {
    const digest = await sourceDigest();
    const parsed = parseAgentProcedureEnvelopeV1(envelope(digest));
    expect(parsed).not.toBeNull();
    expect(parsed!.sourceDigest).toBe(digest);
    expect(parsed!.declaredManifest).toEqual({ claimed: true });
    expect(Object.isFrozen(parsed)).toBe(true);
  });

  it('refuses every uncertain root shape as null', async () => {
    const digest = await sourceDigest();
    expect(parseAgentProcedureEnvelopeV1(null)).toBeNull();
    expect(parseAgentProcedureEnvelopeV1('text')).toBeNull();
    expect(parseAgentProcedureEnvelopeV1([envelope(digest)])).toBeNull();
    expect(
      parseAgentProcedureEnvelopeV1(
        Object.assign(Object.create(null), envelope(digest)),
      ),
    ).toBeNull();
    const symboled = envelope(digest);
    (symboled as Record<symbol, unknown>)[Symbol('x')] = 1;
    expect(parseAgentProcedureEnvelopeV1(symboled)).toBeNull();
  });

  it('refuses a wrong key set: missing, extra, or renamed keys', async () => {
    const digest = await sourceDigest();
    const missing = envelope(digest);
    delete missing.manifest;
    expect(parseAgentProcedureEnvelopeV1(missing)).toBeNull();
    expect(
      parseAgentProcedureEnvelopeV1({ ...envelope(digest), extra: 1 }),
    ).toBeNull();
    const renamed = envelope(digest);
    delete renamed.procedure;
    renamed.payload = procedure();
    expect(parseAgentProcedureEnvelopeV1(renamed)).toBeNull();
  });

  it('refuses accessor properties and non-envelope versions and malformed digests', async () => {
    const digest = await sourceDigest();
    const accessor = envelope(digest);
    Object.defineProperty(accessor, 'procedure', {
      enumerable: true,
      configurable: true,
      get: () => procedure(),
    });
    expect(parseAgentProcedureEnvelopeV1(accessor)).toBeNull();
    expect(
      parseAgentProcedureEnvelopeV1({
        ...envelope(digest),
        version: 'agent-procedure-v3',
      }),
    ).toBeNull();
    expect(
      parseAgentProcedureEnvelopeV1({
        ...envelope(digest),
        sourceDigest: digest.toUpperCase(),
      }),
    ).toBeNull();
    expect(
      parseAgentProcedureEnvelopeV1({
        ...envelope(digest),
        sourceDigest: digest.slice(0, 63),
      }),
    ).toBeNull();
  });

  it('feeds the unchanged dispatcher, which rejects a procedure edited after the digest was minted', async () => {
    const digest = await sourceDigest();
    const tampered = envelope(digest);
    (
      (tampered.procedure as { body: { args: Record<string, unknown> }[] })
        .body[0]!.args
    ).visible = false;
    const parsed = parseAgentProcedureEnvelopeV1(tampered);
    expect(parsed).not.toBeNull();
    const result = await admitAgentProcedureVersionedWorkspacePolicy(
      parsed!.procedure,
      parsed!.sourceDigest,
    );
    expect(result).toEqual({ status: 'rejected', code: 'digest-mismatch' });

    const intact = parseAgentProcedureEnvelopeV1(envelope(digest));
    const admitted = await admitAgentProcedureVersionedWorkspacePolicy(
      intact!.procedure,
      intact!.sourceDigest,
    );
    expect(admitted.status).toBe('admitted');
  });
});
