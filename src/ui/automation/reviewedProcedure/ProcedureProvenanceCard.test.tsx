// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  createDefaultAgentOperationPolicyV1,
  setAgentOperationPolicyClassV1,
  unreadableAgentOperationPolicyResolutionV1,
  type AgentOperationPolicyResolutionV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import { admitAgentProcedureWorkspacePolicyV3 } from '@/lib/automation/procedure/agentProcedureWorkspacePolicyV3';
import { buildAgentProcedureProvenanceManifestV1 } from '@/lib/automation/procedure/agentProcedureProvenanceV1';

import { ProcedureProvenanceCard } from './ProcedureProvenanceCard';

afterEach(() => cleanup());

const readyPolicy = (): AgentOperationPolicyResolutionV1 =>
  Object.freeze({
    status: 'ready' as const,
    origin: 'stored' as const,
    policy: createDefaultAgentOperationPolicyV1(),
  });

const source = {
  version: 'agent-procedure-v3',
  title: 'Even out the mood board',
  policy: { review: 'after-every-mutation', assertionFailure: 'stop-for-review' },
  roles: [{ key: 'subject', label: 'Layer 3 is my subject', accepts: ['raster'] }],
  targetSets: [],
  body: [
    {
      kind: 'inspect',
      id: 'measure',
      title: 'Measure contrast',
      bind: 'before',
      tool: 'gimpshop.inspect_image',
      args: { scope: 'document', metrics: ['contrast'] },
    },
    {
      kind: 'call',
      id: 'warm',
      title: 'Warm the subject',
      tool: 'gimpshop.set_layer_properties',
      target: { kind: 'role', role: 'subject' },
      args: { opacityBps: 4_500, blendMode: 'multiply' },
    },
  ],
};

async function admitted() {
  const result = await admitAgentProcedureWorkspacePolicyV3(source);
  if (result.status !== 'admitted') throw new Error(`fixture rejected: ${result.code}`);
  return result;
}

describe('ProcedureProvenanceCard', () => {
  it('renders the recomputed tools, capability classes with policy state, ranges, bounds, digests, and text inventory', async () => {
    const { procedure, audit } = await admitted();
    render(
      <ProcedureProvenanceCard
        procedure={procedure}
        audit={audit}
        operationPolicy={readyPolicy()}
      />,
    );
    expect(screen.getByText(/gimpshop\.inspect_image, gimpshop\.set_layer_properties/)).toBeTruthy();
    expect(screen.getByText(/closed to exactly two tools/i)).toBeTruthy();
    expect(screen.getByText('inspect-document')).toBeTruthy();
    expect(screen.getByText('layer-properties')).toBeTruthy();
    expect(screen.getAllByText(/your policy: allow/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Agent Run preference/i)).toBeTruthy();
    expect(screen.getByText(/Opacity 45% to 45%/)).toBeTruthy();
    expect(screen.getByText(/multiply/)).toBeTruthy();
    expect(screen.getByText(audit.sourceDigest)).toBeTruthy();
    expect(screen.getByText(audit.executionDigest)).toBeTruthy();
    expect(screen.getByText(/does not identify who sent this file/i)).toBeTruthy();
    expect(screen.getByText(/Human-authored text this file carries \(4\)/)).toBeTruthy();
    expect(screen.queryByText(/declared provenance claim/i)).toBeNull();
  });

  it('names a blocked class and an unreadable-policy state without ever calling either a verdict', async () => {
    const { procedure, audit } = await admitted();
    let policy = createDefaultAgentOperationPolicyV1();
    const edited = setAgentOperationPolicyClassV1(policy, 'layer-properties', 'block');
    if (!edited.ok) throw new Error('fixture edit refused');
    policy = edited.policy;
    render(
      <ProcedureProvenanceCard
        procedure={procedure}
        audit={audit}
        operationPolicy={Object.freeze({ status: 'ready' as const, origin: 'stored' as const, policy })}
      />,
    );
    expect(screen.getAllByText(/your policy: block/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/not allowed/i)).toBeNull();
    cleanup();

    render(
      <ProcedureProvenanceCard
        procedure={procedure}
        audit={audit}
        operationPolicy={unreadableAgentOperationPolicyResolutionV1('policy-storage-unavailable')}
      />,
    );
    expect(screen.getByText(/could not be read/i)).toBeTruthy();
    expect(screen.getAllByText(/your policy: unreadable/i).length).toBe(2);
  });

  it('always renders the recomputed manifest and names a discrepancy without ever substituting the declared claim (M3)', async () => {
    const { procedure, audit } = await admitted();
    const recomputed = buildAgentProcedureProvenanceManifestV1(procedure, audit);
    expect(recomputed.capabilityClasses).toEqual(['inspect-document', 'layer-properties']);

    render(
      <ProcedureProvenanceCard
        procedure={procedure}
        audit={audit}
        operationPolicy={readyPolicy()}
        declaredManifest={{ ...recomputed, capabilityClasses: ['inspect-document'] }}
      />,
    );
    // The recomputed manifest is what renders, not the (narrower) declared claim.
    expect(screen.getByText('inspect-document')).toBeTruthy();
    expect(screen.getByText('layer-properties')).toBeTruthy();
    expect(screen.getByText(/does not match what was recomputed/i)).toBeTruthy();
    cleanup();

    render(
      <ProcedureProvenanceCard
        procedure={procedure}
        audit={audit}
        operationPolicy={readyPolicy()}
        declaredManifest={recomputed}
      />,
    );
    expect(screen.getByText(/matches what was recomputed/i)).toBeTruthy();
  });
});
