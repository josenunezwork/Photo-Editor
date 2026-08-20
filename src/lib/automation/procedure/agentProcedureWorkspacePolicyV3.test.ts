import { describe, expect, it } from 'vitest';
import {
  digestAgentProcedureV3,
  parseAgentProcedureV3,
} from './agentProcedureV3';
import { admitAgentProcedureWorkspacePolicyV3 } from './agentProcedureWorkspacePolicyV3';

const call = (id: string, visible: boolean) => ({
  kind: 'call',
  id,
  title: `Set ${id}`,
  tool: 'gimpshop.set_layer_properties',
  target: { kind: 'role', role: 'subject' },
  args: { visible },
});
const source = () => ({
  version: 'agent-procedure-v3',
  title: 'Review tonal consistency',
  policy: {
    review: 'after-every-mutation',
    assertionFailure: 'stop-for-review',
  },
  roles: [{ key: 'subject', label: 'Subject', accepts: ['raster'] }],
  targetSets: [],
  body: [call('show', true)],
});

describe('agent procedure V3 workspace admission', () => {
  it('admits a compiler-backed, inert audit with symbolic expansion and no captured preview', async () => {
    const parsed = parseAgentProcedureV3(source());
    expect(parsed).not.toBeNull();
    const digest = await digestAgentProcedureV3(parsed!);
    const result = await admitAgentProcedureWorkspacePolicyV3(source(), digest);
    expect(result).toMatchObject({
      status: 'admitted',
      audit: {
        title: 'Review tonal consistency',
        sourceDigest: digest,
        roles: [{ key: 'subject', label: 'Subject', accepts: ['raster'] }],
        sourceNodeCount: 1,
        expandedPrimitiveCount: 1,
        worstCasePrimitiveExecutions: 1,
        worstCaseMutations: 1,
        worstCaseInspections: 0,
        worstCaseAssertions: 0,
        worstCaseInstructions: 1,
        worstCaseReviews: 2,
        previewsCaptured: 0,
        reviewPolicy: 'after-every-mutation',
        assertionFailurePolicy: 'stop-for-review',
        compiledSteps: [
          {
            id: 'v3step-1',
            tool: 'gimpshop.set_layer_properties',
            canonicalArgsJson: '{"visible":true}',
            sourceNodeId: 'show',
            kind: 'call',
            targetRole: 'subject',
          },
        ],
        execution: 'local-only',
        providerContacted: false,
        durability: 'in-tab-only',
      },
    });
    if (result.status !== 'admitted') throw new Error('Expected V3 admission.');
    expect(Object.isFrozen(result.audit)).toBe(true);
    expect(Object.isFrozen(result.audit.compiledSteps)).toBe(true);
  });

  it('retains postcondition source and target correlation in the inert audit', async () => {
    const result = await admitAgentProcedureWorkspacePolicyV3({
      ...source(),
      body: [
        {
          ...call('show', true),
          postcondition: {
            id: 'verify-show',
            bind: 'after',
            inspect: { scope: 'document', metrics: ['contrast'] },
            assert: {
              op: 'gte',
              left: {
                kind: 'inspection-value',
                variable: 'after',
                metric: 'contrast',
                field: 'p01ToP99',
              },
              right: { kind: 'basis-points', value: 0 },
            },
            onFailure: 'stop-for-review',
          },
        },
      ],
    });
    expect(result).toMatchObject({
      status: 'admitted',
      audit: {
        worstCaseInstructions: 1,
        compiledSteps: [
          {
            sourceNodeId: 'show',
            kind: 'call',
            targetRole: 'subject',
          },
          {
            sourceNodeId: 'verify-show',
            kind: 'postcondition',
            targetRole: 'subject',
            postconditionParentId: 'show',
          },
        ],
      },
    });

    const foreachResult = await admitAgentProcedureWorkspacePolicyV3({
      ...source(),
      roles: [
        { key: 'first', label: 'First', accepts: ['raster'] },
        { key: 'second', label: 'Second', accepts: ['raster'] },
      ],
      targetSets: [{ key: 'both', label: 'Both', roles: ['first', 'second'] }],
      body: [
        {
          kind: 'foreach',
          id: 'each',
          title: 'Each target',
          targetSet: 'both',
          as: 'item',
          body: [
            {
              ...call('show', true),
              target: { kind: 'loop-target', variable: 'item' },
              postcondition: {
                id: 'verify-show',
                bind: 'after',
                inspect: { scope: 'document', metrics: ['contrast'] },
                assert: {
                  op: 'gte',
                  left: {
                    kind: 'inspection-value',
                    variable: 'after',
                    metric: 'contrast',
                    field: 'p01ToP99',
                  },
                  right: { kind: 'basis-points', value: 0 },
                },
                onFailure: 'stop-for-review',
              },
            },
          ],
        },
      ],
    });
    expect(foreachResult).toMatchObject({
      status: 'admitted',
      audit: {
        worstCaseInstructions: 3,
        compiledSteps: [
          {
            kind: 'call',
            targetRole: 'first',
            foreachIterationRole: 'first',
            foreachIterationOrdinal: 0,
          },
          {
            sourceNodeId: 'verify-show',
            kind: 'postcondition',
            targetRole: 'first',
            foreachIterationRole: 'first',
            foreachIterationOrdinal: 0,
            postconditionParentId: 'show',
          },
          {
            kind: 'call',
            targetRole: 'second',
            foreachIterationRole: 'second',
            foreachIterationOrdinal: 1,
          },
          {
            sourceNodeId: 'verify-show',
            kind: 'postcondition',
            targetRole: 'second',
            foreachIterationRole: 'second',
            foreachIterationOrdinal: 1,
            postconditionParentId: 'show',
          },
        ],
      },
    });
  });

  it('uses the mounted four-mutation worst-case cap and exact source digest', async () => {
    const atCap = source();
    atCap.body = [
      call('one', true),
      call('two', false),
      call('three', true),
      call('four', false),
    ];
    await expect(
      admitAgentProcedureWorkspacePolicyV3(atCap),
    ).resolves.toMatchObject({
      status: 'admitted',
      audit: { worstCaseMutations: 4, worstCaseReviews: 5 },
    });
    const over = source();
    over.body = [
      call('one', true),
      call('two', false),
      call('three', true),
      call('four', false),
      call('five', true),
    ];
    await expect(admitAgentProcedureWorkspacePolicyV3(over)).resolves.toEqual({
      status: 'rejected',
      code: 'mutation-budget-exceeded',
    });
    await expect(
      admitAgentProcedureWorkspacePolicyV3(source(), '0'.repeat(64)),
    ).resolves.toEqual({ status: 'rejected', code: 'digest-mismatch' });
    await expect(
      admitAgentProcedureWorkspacePolicyV3(source(), 'wrong'),
    ).resolves.toEqual({ status: 'rejected', code: 'invalid-expected-digest' });
  });

  it('admits Procedure M through its closed sixteen-mutation envelope only', async () => {
    const procedureM = {
      ...source(),
      policy: {
        review: 'human-approved-checked-local-milestones',
        assertionFailure: 'stop-for-review',
      },
      body: Array.from({ length: 16 }, (_, index) =>
        call(`milestone-${index}`, index % 2 === 0),
      ),
    };
    await expect(admitAgentProcedureWorkspacePolicyV3(procedureM)).resolves.toMatchObject({
      status: 'admitted',
      audit: { worstCaseMutations: 16, worstCaseReviews: 5 },
    });
    await expect(admitAgentProcedureWorkspacePolicyV3({
      ...procedureM,
      body: [...procedureM.body, call('too-many', true)],
    })).resolves.toEqual({
      // The compiler's frozen grammar rejects the seventeenth mutation before
      // policy admission; either way Procedure M cannot exceed its profile.
      status: 'rejected', code: 'compilation-rejected',
    });
  });

  it('reports milestone-spelled blend calls under the effective legacy review policy', async () => {
    await expect(admitAgentProcedureWorkspacePolicyV3({
      ...source(),
      policy: {
        review: 'human-approved-checked-local-milestones',
        assertionFailure: 'stop-for-review',
      },
      body: [
        { ...call('blend', true), args: { blendMode: 'multiply' } },
        call('show', true),
      ],
    })).resolves.toMatchObject({
      status: 'admitted',
      audit: {
        reviewPolicy: 'after-every-mutation',
        worstCaseMutations: 2,
        worstCaseReviews: 3,
      },
    });
  });

  it('rejects an import whose complete in-tab checkpoint cannot fit the frozen V3 grammar', async () => {
    const inspections = Array.from({ length: 16 }, (_, index) => ({
      kind: 'inspect',
      id: `read-${index}`,
      title: `Read ${index}`,
      bind: `sample-${index}`,
      tool: 'gimpshop.inspect_image',
      args: { scope: 'document', metrics: ['contrast'] },
    }));
    await expect(
      admitAgentProcedureWorkspacePolicyV3({
        ...source(),
        body: [...inspections, call('show', true)],
      }),
    ).resolves.toEqual({
      status: 'rejected',
      code: 'checkpoint-capacity-exceeded',
    });

    await expect(
      admitAgentProcedureWorkspacePolicyV3({
        ...source(),
        roles: [
          { key: 'one', label: 'One', accepts: ['raster'] },
          { key: 'two', label: 'Two', accepts: ['raster'] },
          { key: 'three', label: 'Three', accepts: ['raster'] },
          { key: 'four', label: 'Four', accepts: ['raster'] },
        ],
        targetSets: [
          {
            key: 'all',
            label: 'All',
            roles: ['one', 'two', 'three', 'four'],
          },
        ],
        body: [
          ...inspections.slice(0, 12),
          {
            kind: 'foreach',
            id: 'each',
            title: 'Each',
            targetSet: 'all',
            as: 'item',
            body: [
              {
                ...call('show', true),
                target: { kind: 'loop-target', variable: 'item' },
              },
            ],
          },
        ],
      }),
    ).resolves.toMatchObject({
      status: 'admitted',
      audit: {
        worstCaseInspections: 12,
        worstCaseMutations: 4,
      },
    });
  });

  it('rejects hostile imports and raw JSON beyond the V3 bound', async () => {
    const accessor = source();
    Object.defineProperty(accessor, 'version', {
      enumerable: true,
      get: () => 'agent-procedure-v3',
    });
    const inherited = Object.create({ version: 'agent-procedure-v3' });
    await expect(
      admitAgentProcedureWorkspacePolicyV3(accessor),
    ).resolves.toEqual({ status: 'rejected', code: 'invalid-procedure' });
    await expect(
      admitAgentProcedureWorkspacePolicyV3(inherited),
    ).resolves.toEqual({ status: 'rejected', code: 'invalid-procedure' });
    await expect(
      admitAgentProcedureWorkspacePolicyV3('{oops'),
    ).resolves.toEqual({ status: 'rejected', code: 'invalid-json' });
    await expect(
      admitAgentProcedureWorkspacePolicyV3('x'.repeat(262_144 * 2)),
    ).resolves.toEqual({ status: 'rejected', code: 'invalid-json' });
  });
});
