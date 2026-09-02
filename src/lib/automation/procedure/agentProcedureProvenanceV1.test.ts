import { describe, expect, it } from 'vitest';

import {
  createDefaultAgentOperationPolicyV1,
  setAgentOperationPolicyClassV1,
  unreadableAgentOperationPolicyResolutionV1,
  type AgentOperationPolicyResolutionV1,
  type AgentOperationPolicyStateV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import {
  admitAgentProcedureWorkspacePolicyV3,
  type AgentProcedureWorkspaceAuditV3,
} from './agentProcedureWorkspacePolicyV3';
import { parseAgentProcedureV3, type AgentProcedureV3 } from './agentProcedureV3';
import {
  buildAgentProcedureProvenanceManifestV1,
  collectAgentProcedureHumanAuthoredTextV1,
  diffAgentProcedureProvenanceAgainstPolicyV1,
} from './agentProcedureProvenanceV1';

// `agentProcedureV2.ts`'s `allRolesReferenced` (the V2 compatibility oracle
// `compileAgentProcedureV3` round-trips through) requires every declared V3
// role to be the target of at least one `call` node. Fixtures below that use
// both roles must reference both from the body; fixtures that only need one
// role pass a single-role override so real admission succeeds.
const BOTH_ROLES = [
  { key: 'subject', label: 'Layer 3 is my subject', accepts: ['raster'] },
  { key: 'caption', label: 'Caption', accepts: ['text', 'raster'] },
];
const BOTH_TARGET_SETS = [
  { key: 'both', label: 'Both targets', roles: ['subject', 'caption'] },
];
const SUBJECT_ONLY_ROLE = [BOTH_ROLES[0]!];

const source = (
  body: readonly unknown[],
  roles: readonly unknown[] = BOTH_ROLES,
  targetSets: readonly unknown[] = BOTH_TARGET_SETS,
) => ({
  version: 'agent-procedure-v3',
  title: 'Even out the mood board',
  policy: {
    review: 'after-every-mutation',
    assertionFailure: 'stop-for-review',
  },
  roles,
  targetSets,
  body,
});

const inspectNode = {
  kind: 'inspect',
  id: 'measure',
  title: 'Measure contrast',
  bind: 'before',
  tool: 'gimpshop.inspect_image',
  args: { scope: 'document', metrics: ['contrast'] },
};

const callNode = (
  id: string,
  args: Record<string, unknown>,
  role = 'subject',
) => ({
  kind: 'call',
  id,
  title: `Adjust ${id}`,
  tool: 'gimpshop.set_layer_properties',
  target: { kind: 'role', role },
  args,
});

async function admitted(
  body: readonly unknown[],
  roles?: readonly unknown[],
  targetSets?: readonly unknown[],
) {
  const result = await admitAgentProcedureWorkspacePolicyV3(
    source(body, roles, targetSets),
  );
  if (result.status !== 'admitted') throw new Error(`rejected: ${result.code}`);
  return result;
}

/**
 * `allRolesReferenced` makes a real admitted, inspect-only V3 procedure
 * unreachable: V3's only `call` tool (`gimpshop.set_layer_properties`) is
 * always a mutation (`agentToolSurface.ts:153`), so a declared role can only
 * be satisfied by a mutating step. `parseAgentProcedureV3` alone (unlike the
 * full `admitAgentProcedureWorkspacePolicyV3` admission) does not enforce
 * that invariant, so it is used directly here to build a real `procedure`
 * value; the paired `audit` is hand-built in the same shape
 * `admitAgentProcedureWorkspacePolicyV3` would have produced, to exercise the
 * manifest builder's `mutating` derivation against an input shape the live
 * admission path can never itself produce.
 */
function inspectOnlyFixture(): {
  procedure: AgentProcedureV3;
  audit: AgentProcedureWorkspaceAuditV3;
} {
  const procedure = parseAgentProcedureV3(source([inspectNode]));
  if (!procedure) throw new Error('fixture procedure did not parse');
  const compiledSteps: AgentProcedureWorkspaceAuditV3['compiledSteps'] = [
    Object.freeze({
      id: 'measure',
      title: 'Measure contrast',
      tool: 'gimpshop.inspect_image',
      canonicalArgsJson:
        '{"metrics":["contrast"],"scope":"document"}',
      sourceNodeId: 'measure',
      kind: 'inspect' as const,
    }),
  ];
  Object.setPrototypeOf(compiledSteps, null);
  const instructions: AgentProcedureWorkspaceAuditV3['instructions'] = [];
  Object.setPrototypeOf(instructions, null);
  const audit: AgentProcedureWorkspaceAuditV3 = Object.freeze({
    title: procedure.title,
    roles: procedure.roles,
    targetSets: procedure.targetSets,
    sourceDigest: '0'.repeat(64),
    executionDigest: '1'.repeat(64),
    sourceNodeCount: 1,
    expandedPrimitiveCount: 1,
    worstCasePrimitiveExecutions: 1,
    worstCaseMutations: 0,
    worstCaseInspections: 1,
    worstCaseAssertions: 0,
    worstCaseInstructions: 1,
    worstCaseReviews: 0,
    previewsCaptured: 0 as const,
    reviewPolicy: procedure.policy.review,
    assertionFailurePolicy: procedure.policy.assertionFailure,
    compiledSteps,
    instructions,
    execution: 'local-only' as const,
    providerContacted: false as const,
    durability: 'in-tab-only' as const,
  });
  return { procedure, audit };
}

function readyPolicy(
  overrides: readonly Readonly<{
    operationClass: string;
    state: AgentOperationPolicyStateV1;
  }>[] = [],
): AgentOperationPolicyResolutionV1 {
  let policy = createDefaultAgentOperationPolicyV1();
  for (const override of overrides) {
    const edited = setAgentOperationPolicyClassV1(
      policy,
      override.operationClass,
      override.state,
    );
    if (!edited.ok) throw new Error('fixture edit refused');
    policy = edited.policy;
  }
  return Object.freeze({
    status: 'ready' as const,
    origin: 'stored' as const,
    policy,
  });
}

function collectKeys(value: unknown, keys: string[] = []): string[] {
  if (value === null || typeof value !== 'object') return keys;
  for (const key of Object.getOwnPropertyNames(value)) {
    if (!Array.isArray(value)) keys.push(key);
    collectKeys((value as Record<string, unknown>)[key], keys);
  }
  return keys;
}

describe('agent procedure provenance manifest', () => {
  it('projects a full manifest from a real admission whose audit arrays are null-prototyped', async () => {
    const { procedure, audit } = await admitted([
      inspectNode,
      callNode('warm', { opacityBps: 4_500, blendMode: 'multiply' }),
      callNode('cool', { opacityBps: 7_200, visible: true }),
      callNode('hide', { visible: false }, 'caption'),
    ]);
    // Guard for the M2 mutation: if this ever gains a prototype, the
    // "no Array.prototype over the audit" proof below is vacuous.
    expect(Object.getPrototypeOf(audit.compiledSteps)).toBeNull();
    expect(Object.getPrototypeOf(audit.roles)).toBeNull();

    const manifest = buildAgentProcedureProvenanceManifestV1(procedure, audit);
    expect(manifest.version).toBe('agent-procedure-provenance-v1');
    expect(manifest.sourceDigest).toBe(audit.sourceDigest);
    expect(manifest.executionDigest).toBe(audit.executionDigest);
    expect(manifest.tools).toEqual([
      'gimpshop.inspect_image',
      'gimpshop.set_layer_properties',
    ]);
    expect(manifest.capabilityClasses).toEqual([
      'inspect-document',
      'layer-properties',
    ]);
    expect(manifest.mutating).toBe(true);
    expect(manifest.worstCase).toEqual({
      executions: audit.worstCasePrimitiveExecutions,
      mutations: audit.worstCaseMutations,
      inspections: audit.worstCaseInspections,
      assertions: audit.worstCaseAssertions,
      reviews: audit.worstCaseReviews,
      instructions: audit.worstCaseInstructions,
    });
    expect(manifest.worstCase.mutations).toBe(3);
    expect(manifest.reviewPolicy).toBe('after-every-mutation');
    expect(manifest.roleAccepts).toEqual(['raster', 'text']);
    expect(manifest.parameterRanges.opacityBps).toEqual({
      min: 4_500,
      max: 7_200,
    });
    expect(manifest.parameterRanges.blendModes).toEqual(['multiply']);
    expect(manifest.parameterRanges.visible).toEqual([false, true]);
    expect(Object.isFrozen(manifest)).toBe(true);
    expect(Object.isFrozen(manifest.tools)).toBe(true);
    expect(Object.isFrozen(manifest.humanAuthoredText)).toBe(true);
  });

  it('derives capability classes from the tool table for a call-only procedure', async () => {
    const { procedure, audit } = await admitted(
      [callNode('solo', { visible: true })],
      SUBJECT_ONLY_ROLE,
      [],
    );
    const manifest = buildAgentProcedureProvenanceManifestV1(procedure, audit);
    expect(manifest.tools).toEqual(['gimpshop.set_layer_properties']);
    expect(manifest.capabilityClasses).toEqual(['layer-properties']);
    expect(manifest.parameterRanges.opacityBps).toBeNull();
    expect(manifest.parameterRanges.blendModes).toEqual([]);
    expect(manifest.parameterRanges.visible).toEqual([true]);
  });

  it('reads mutating from the table sideEffect, not the tool name: an inspect-only procedure is read-only', () => {
    const { procedure, audit } = inspectOnlyFixture();
    const manifest = buildAgentProcedureProvenanceManifestV1(procedure, audit);
    expect(manifest.tools).toEqual(['gimpshop.inspect_image']);
    expect(manifest.capabilityClasses).toEqual(['inspect-document']);
    expect(manifest.mutating).toBe(false);
    expect(manifest.worstCase.mutations).toBe(0);
  });

  it('keeps identity out of the manifest: sender prose lives only in humanAuthoredText', async () => {
    const { procedure, audit } = await admitted([
      callNode('warm', { opacityBps: 4_500 }),
      callNode('caption-note', { visible: true }, 'caption'),
    ]);
    const manifest = buildAgentProcedureProvenanceManifestV1(procedure, audit);
    for (const key of collectKeys(manifest))
      expect(key).not.toMatch(/layer|handle|^id$|goal|skill|createdAt/i);
    const withoutText = JSON.stringify({
      ...manifest,
      humanAuthoredText: [],
    });
    expect(withoutText).not.toContain('Layer 3');
    expect(manifest.humanAuthoredText).toEqual([
      'Even out the mood board',
      'Layer 3 is my subject',
      'Caption',
      'Both targets',
      'Adjust warm',
      'Adjust caption-note',
    ]);
  });

  it('collects the four free-text kinds in document order, descending into if/foreach bodies', async () => {
    const nested = [
      {
        kind: 'foreach',
        id: 'sweep',
        title: 'Sweep both targets',
        targetSet: 'both',
        as: 'target',
        body: [
          {
            ...callNode('dim', { opacityBps: 2_500 }),
            target: { kind: 'loop-target', variable: 'target' },
          },
        ],
      },
    ];
    const { procedure } = await admitted(nested);
    expect(collectAgentProcedureHumanAuthoredTextV1(procedure)).toEqual([
      'Even out the mood board',
      'Layer 3 is my subject',
      'Caption',
      'Both targets',
      'Sweep both targets',
      'Adjust dim',
    ]);
  });
});

describe('agent procedure provenance policy diff', () => {
  it('fails closed on an unreadable policy: null states, one gap, never clean', async () => {
    const { procedure, audit } = await admitted(
      [inspectNode, callNode('warm', { opacityBps: 4_500 })],
      SUBJECT_ONLY_ROLE,
      [],
    );
    const manifest = buildAgentProcedureProvenanceManifestV1(procedure, audit);
    const diff = diffAgentProcedureProvenanceAgainstPolicyV1(
      manifest,
      unreadableAgentOperationPolicyResolutionV1('policy-storage-unavailable'),
    );
    expect(diff.clean).toBe(false);
    expect(diff.gaps).toEqual([
      { kind: 'policy-unreadable', operationClass: null },
    ]);
    for (const row of diff.rows) expect(row.state).toBeNull();
    expect(diff.rows).toHaveLength(2);
  });

  it('names block and ask states as gaps and is clean only when every used class is allow', async () => {
    const { procedure, audit } = await admitted(
      [inspectNode, callNode('warm', { opacityBps: 4_500 })],
      SUBJECT_ONLY_ROLE,
      [],
    );
    const manifest = buildAgentProcedureProvenanceManifestV1(procedure, audit);

    const blocked = diffAgentProcedureProvenanceAgainstPolicyV1(
      manifest,
      readyPolicy([{ operationClass: 'layer-properties', state: 'block' }]),
    );
    expect(blocked.clean).toBe(false);
    expect(blocked.rows).toEqual([
      { operationClass: 'inspect-document', state: 'allow' },
      { operationClass: 'layer-properties', state: 'block' },
    ]);
    expect(blocked.gaps).toEqual([
      { kind: 'blocked-class', operationClass: 'layer-properties' },
    ]);

    const asked = diffAgentProcedureProvenanceAgainstPolicyV1(
      manifest,
      readyPolicy([{ operationClass: 'inspect-document', state: 'ask' }]),
    );
    expect(asked.clean).toBe(false);
    expect(asked.gaps).toEqual([
      { kind: 'ask-class', operationClass: 'inspect-document' },
    ]);

    const clean = diffAgentProcedureProvenanceAgainstPolicyV1(
      manifest,
      readyPolicy(),
    );
    expect(clean.clean).toBe(true);
    expect(clean.gaps).toEqual([]);
  });
});
