// This intentionally builds hostile, heterogeneous untrusted DTOs; static
// narrowing would erase the malformed shapes the parser must reject.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- the suppression above is the point of the file: @ts-expect-error is per-line and cannot replace a file-wide one, and annotating these ~970 lines of deliberately ill-typed fixtures would re-narrow the very shapes the parser is being proven to reject.
// @ts-nocheck
import { describe, expect, it } from 'vitest';

import {
  compileAgentProcedureV3,
  digestAgentProcedureV3,
  parseAgentProcedureV3,
} from './agentProcedureV3';

function source() {
  return {
    version: 'agent-procedure-v3',
    title: 'Normalize visibility',
    policy: {
      review: 'after-every-mutation',
      assertionFailure: 'stop-for-review',
    },
    roles: [{ key: 'subject', label: 'Subject', accepts: ['raster'] }],
    targetSets: [{ key: 'subjects', label: 'Subjects', roles: ['subject'] }],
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
        kind: 'if',
        id: 'decide',
        title: 'Decide visibility',
        when: {
          op: 'lt',
          left: {
            kind: 'inspection-value',
            variable: 'before',
            metric: 'contrast',
            field: 'p01ToP99',
          },
          right: { kind: 'basis-points', value: 5000 },
        },
        then: [
          {
            kind: 'call',
            id: 'show',
            title: 'Show subject',
            tool: 'gimpshop.set_layer_properties',
            target: { kind: 'role', role: 'subject' },
            args: { visible: true },
            postcondition: {
              id: 'verify',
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
                right: { kind: 'basis-points', value: 5000 },
              },
              onFailure: 'stop-for-review',
            },
          },
        ],
        else: [],
      },
    ],
  };
}

describe('agent procedure V3', () => {
  it('parses and compiles a closed, V2-oracled audit-only procedure', async () => {
    const parsed = parseAgentProcedureV3(source());
    expect(parsed).not.toBeNull();
    const compiled = await compileAgentProcedureV3(parsed!);
    expect(compiled).toMatchObject({
      version: 'agent-procedure-v3-ir-v1',
      budget: {
        primitiveTemplates: 3,
        mutations: 1,
        inspections: 2,
        assertions: 1,
      },
    });
    expect(compiled?.primitiveLinks).toEqual([
      {
        primitiveIndex: 0,
        templateId: 'v3step-1',
        sourceNodeId: 'measure',
        kind: 'inspect',
      },
      {
        primitiveIndex: 1,
        templateId: 'v3step-2',
        sourceNodeId: 'show',
        kind: 'call',
        targetRole: 'subject',
      },
      {
        primitiveIndex: 2,
        templateId: 'v3step-3',
        sourceNodeId: 'verify',
        kind: 'postcondition',
        targetRole: 'subject',
        postconditionParentId: 'show',
      },
    ]);
  });

  it('rejects hostile keys, mismatched metrics, branch leaks, and stale values', () => {
    const hostile = source();
    (hostile as { provider?: string }).provider = 'no';
    expect(parseAgentProcedureV3(hostile)).toBeNull();
    const mismatch = source();
    (
      mismatch.body[1]! as unknown as { when: { left: { field: string } } }
    ).when.left.field = 'red';
    expect(parseAgentProcedureV3(mismatch)).toBeNull();
    const branchLeak = source();
    (branchLeak.body as unknown as unknown[]).push({
      kind: 'call',
      id: 'late',
      title: 'Late',
      tool: 'gimpshop.set_layer_properties',
      target: { kind: 'role', role: 'subject' },
      args: { visible: false },
      postcondition: {
        id: 'late-verify',
        bind: 'late-after',
        inspect: { scope: 'document', metrics: ['contrast'] },
        assert: {
          op: 'gte',
          left: {
            kind: 'inspection-value',
            variable: 'before',
            metric: 'contrast',
            field: 'p01ToP99',
          },
          right: { kind: 'basis-points', value: 0 },
        },
        onFailure: 'stop-for-review',
      },
    });
    expect(parseAgentProcedureV3(branchLeak)).toBeNull();
  });

  it('requires every inspection operand metric to have been requested by its bind', () => {
    const wrongMetric = source();
    (
      wrongMetric.body[1]! as unknown as {
        when: {
          left: {
            kind: string;
            variable: string;
            metric: string;
            field: string;
          };
        };
      }
    ).when.left = {
      kind: 'inspection-value',
      variable: 'before',
      metric: 'clipping',
      field: 'highlights',
    };
    expect(parseAgentProcedureV3(wrongMetric)).toBeNull();
    const wrongPostcondition = source();
    const call = (
      wrongPostcondition.body[1]! as unknown as {
        then: Array<{
          postcondition: {
            assert: { left: { metric: string; field: string } };
          };
        }>;
      }
    ).then[0]!;
    call.postcondition.assert.left.metric = 'clipping';
    call.postcondition.assert.left.field = 'highlights';
    expect(parseAgentProcedureV3(wrongPostcondition)).toBeNull();
  });

  it('has stable source digests and changes them when reviewed source changes', async () => {
    const first = parseAgentProcedureV3(source())!;
    const second = parseAgentProcedureV3(source())!;
    expect(await digestAgentProcedureV3(first)).toBe(
      await digestAgentProcedureV3(second),
    );
    const changed = source();
    changed.title = 'Normalize opacity';
    expect(await digestAgentProcedureV3(first)).not.toBe(
      await digestAgentProcedureV3(parseAgentProcedureV3(changed)!),
    );
  });

  it('accepts direct roles without sets and expands foreach targets deterministically', async () => {
    const direct = source();
    direct.targetSets = [];
    direct.body = [
      {
        kind: 'call',
        id: 'direct',
        title: 'Direct',
        tool: 'gimpshop.set_layer_properties',
        target: { kind: 'role', role: 'subject' },
        args: { visible: true },
      },
    ];
    expect(parseAgentProcedureV3(direct)).not.toBeNull();
    const loop = source();
    loop.roles = [
      { key: 'first', label: 'First', accepts: ['raster'] },
      { key: 'second', label: 'Second', accepts: ['raster'] },
    ];
    loop.targetSets = [
      { key: 'both', label: 'Both', roles: ['first', 'second'] },
    ];
    loop.body = [
      {
        kind: 'foreach',
        id: 'each',
        title: 'Each target',
        targetSet: 'both',
        as: 'item',
        body: [
          {
            kind: 'call',
            id: 'set',
            title: 'Set visibility',
            tool: 'gimpshop.set_layer_properties',
            target: { kind: 'loop-target', variable: 'item' },
            args: { visible: true },
            postcondition: {
              id: 'verify-set',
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
    ];
    const compiled = await compileAgentProcedureV3(
      parseAgentProcedureV3(loop)!,
    );
    expect(compiled?.primitiveTemplates).toMatchObject([
      { id: 'v3step-1', target: { role: 'first' } },
      { id: 'v3step-2' },
      { id: 'v3step-3', target: { role: 'second' } },
      { id: 'v3step-4' },
    ]);
    expect(compiled?.instructions[0]).toMatchObject({
      kind: 'foreach',
      iterations: ['first', 'second'],
    });
    expect(compiled?.primitiveLinks).toEqual([
      {
        primitiveIndex: 0,
        templateId: 'v3step-1',
        sourceNodeId: 'set',
        kind: 'call',
        targetRole: 'first',
        foreachIterationRole: 'first',
        foreachIterationOrdinal: 0,
      },
      {
        primitiveIndex: 1,
        templateId: 'v3step-2',
        sourceNodeId: 'verify-set',
        kind: 'postcondition',
        targetRole: 'first',
        foreachIterationRole: 'first',
        foreachIterationOrdinal: 0,
        postconditionParentId: 'set',
      },
      {
        primitiveIndex: 2,
        templateId: 'v3step-3',
        sourceNodeId: 'set',
        kind: 'call',
        targetRole: 'second',
        foreachIterationRole: 'second',
        foreachIterationOrdinal: 1,
      },
      {
        primitiveIndex: 3,
        templateId: 'v3step-4',
        sourceNodeId: 'verify-set',
        kind: 'postcondition',
        targetRole: 'second',
        foreachIterationRole: 'second',
        foreachIterationOrdinal: 1,
        postconditionParentId: 'set',
      },
    ]);
  });

  it('rejects exact-key, target-set, nesting, numeric, and identity violations', () => {
    const variants: unknown[] = [];
    const extra = source();
    (extra.body[0] as unknown as { extra?: boolean }).extra = true;
    variants.push(extra);
    const unknownSet = source();
    unknownSet.targetSets[0]!.roles = ['missing'];
    variants.push(unknownSet);
    const emptySet = source();
    emptySet.targetSets[0]!.roles = [];
    variants.push(emptySet);
    const nested = source();
    nested.body = [
      {
        kind: 'foreach',
        id: 'outer',
        title: 'Outer',
        targetSet: 'subjects',
        as: 'outer',
        body: [
          {
            kind: 'foreach',
            id: 'inner',
            title: 'Inner',
            targetSet: 'subjects',
            as: 'inner',
            body: [],
          },
        ],
      },
    ];
    variants.push(nested);
    const badBps = source();
    (
      badBps.body[1] as unknown as { when: { right: { value: number } } }
    ).when.right.value = 10_001;
    variants.push(badBps);
    const badTool = source();
    (
      badTool.body[1] as unknown as { then: Array<{ tool: string }> }
    ).then[0]!.tool = 'gimpshop.apply_recipe';
    variants.push(badTool);
    const badTarget = source();
    (
      badTarget.body[1] as unknown as { then: Array<{ target: unknown }> }
    ).then[0]!.target = { kind: 'role', role: 'layer-1' };
    variants.push(badTarget);
    for (let index = 0; index < variants.length; index += 1)
      expect(parseAgentProcedureV3(variants[index])).toBeNull();
  });

  it('fails closed for accessors, symbols, prototypes, sparse arrays, cycles, and shared nodes', () => {
    const accessor = source();
    Object.defineProperty(accessor, 'title', {
      enumerable: true,
      get: () => 'No',
    });
    const symbol = source();
    Object.defineProperty(symbol, Symbol('x'), { value: true });
    const inherited = Object.create(source()) as object;
    const sparse = source();
    sparse.body = new Array(1) as unknown as typeof sparse.body;
    const cyclic = source();
    (cyclic.body[0] as unknown as { args: unknown }).args = cyclic;
    const shared = source();
    shared.body.push(shared.body[0]!);
    for (const input of [accessor, symbol, inherited, sparse, cyclic, shared])
      expect(parseAgentProcedureV3(input)).toBeNull();
  });

  it('materializes descriptor data before parsing, without Proxy get reads', () => {
    let gets = 0;
    const transparent = new Proxy(source(), {
      get(target, property, receiver) {
        gets += 1;
        return Reflect.get(target, property, receiver);
      },
    });
    expect(parseAgentProcedureV3(transparent)).not.toBeNull();
    expect(gets).toBe(0);

    let titleReads = 0;
    const inconsistent = new Proxy(source(), {
      getOwnPropertyDescriptor(target, property) {
        const descriptor = Reflect.getOwnPropertyDescriptor(target, property);
        if (property !== 'title' || !descriptor) return descriptor;
        titleReads += 1;
        return {
          ...descriptor,
          value: titleReads % 2 === 0 ? 'Normalize opacity' : descriptor.value,
        };
      },
    });
    expect(parseAgentProcedureV3(inconsistent)).toBeNull();

    let descriptorReads = 0;
    const oversized = new Proxy(
      Object.assign(
        source(),
        Object.fromEntries(
          Array.from({ length: 8_200 }, (_, index) => [
            `extra-${index}`,
            index,
          ]),
        ),
      ),
      {
        getOwnPropertyDescriptor(target, property) {
          descriptorReads += 1;
          return Reflect.getOwnPropertyDescriptor(target, property);
        },
      },
    );
    expect(parseAgentProcedureV3(oversized)).toBeNull();
    expect(descriptorReads).toBeLessThanOrEqual(2);

    let largeStringDescriptorReads = 0;
    const hugePadding = 'x'.repeat(32 * 1024 * 1024);
    const largeStringFirst = new Proxy(
      Object.fromEntries([
        ['padding', hugePadding],
        ...Object.entries(source()),
      ]),
      {
        getOwnPropertyDescriptor(target, property) {
          largeStringDescriptorReads += 1;
          return Reflect.getOwnPropertyDescriptor(target, property);
        },
      },
    );
    expect(parseAgentProcedureV3(largeStringFirst)).toBeNull();
    // The first descriptor is rejected by the materialization byte budget;
    // no canonical string is built and the remaining DTO is never traversed.
    expect(largeStringDescriptorReads).toBeLessThanOrEqual(2);
  });

  it('rejects concrete local identities in every human-facing label and title', () => {
    const locations = [
      'title',
      'role',
      'set',
      'inspect',
      'if',
      'foreach',
    ] as const;
    for (let index = 0; index < locations.length; index += 1) {
      const candidate = source();
      const location = locations[index]!;
      if (location === 'title') candidate.title = 'Use layer-1';
      if (location === 'role') candidate.roles[0]!.label = 'Layer layer-1';
      if (location === 'set') candidate.targetSets[0]!.label = 'Set layer-1';
      if (location === 'inspect') candidate.body[0]!.title = 'Inspect layer-1';
      if (location === 'if') candidate.body[1]!.title = 'If layer-1';
      if (location === 'foreach')
        candidate.body = [
          {
            kind: 'foreach',
            id: 'each',
            title: 'For layer-1',
            targetSet: 'subjects',
            as: 'item',
            body: [
              {
                kind: 'call',
                id: 'edit',
                title: 'Edit',
                tool: 'gimpshop.set_layer_properties',
                target: { kind: 'loop-target', variable: 'item' },
                args: { visible: true },
              },
            ],
          },
        ];
      expect(parseAgentProcedureV3(candidate)).toBeNull();
    }
  });

  it('rejects UUID-shaped local identities in every human-facing label and title', () => {
    const uuid = 'layer-123e4567-e89b-42d3-a456-426614174000';
    const locations = [
      'title',
      'role',
      'set',
      'inspect',
      'if',
      'foreach',
    ] as const;
    for (let index = 0; index < locations.length; index += 1) {
      const candidate = source();
      const location = locations[index]!;
      if (location === 'title') candidate.title = `Use ${uuid}`;
      if (location === 'role') candidate.roles[0]!.label = `Role ${uuid}`;
      if (location === 'set') candidate.targetSets[0]!.label = `Set ${uuid}`;
      if (location === 'inspect') candidate.body[0]!.title = `Inspect ${uuid}`;
      if (location === 'if') candidate.body[1]!.title = `If ${uuid}`;
      if (location === 'foreach')
        candidate.body = [
          {
            kind: 'foreach',
            id: 'each',
            title: `For ${uuid}`,
            targetSet: 'subjects',
            as: 'item',
            body: [
              {
                kind: 'call',
                id: 'edit',
                title: 'Edit',
                tool: 'gimpshop.set_layer_properties',
                target: { kind: 'loop-target', variable: 'item' },
                args: { visible: true },
              },
            ],
          },
        ];
      expect(parseAgentProcedureV3(candidate)).toBeNull();
    }
  });

  it('invalidates bindings after every possible mutation path', () => {
    const staleAfterCall = source();
    (staleAfterCall.body as unknown as unknown[]).push({
      kind: 'if',
      id: 'late',
      title: 'Late',
      when: {
        op: 'eq',
        left: {
          kind: 'inspection-value',
          variable: 'before',
          metric: 'contrast',
          field: 'p01ToP99',
        },
        right: { kind: 'basis-points', value: 0 },
      },
      then: [],
      else: [],
    });
    expect(parseAgentProcedureV3(staleAfterCall)).toBeNull();
    const staleAfterLoop = source();
    staleAfterLoop.body = [
      {
        kind: 'inspect',
        id: 'read',
        title: 'Read',
        bind: 'before',
        tool: 'gimpshop.inspect_image',
        args: { scope: 'document', metrics: ['contrast'] },
      },
      {
        kind: 'foreach',
        id: 'loop',
        title: 'Loop',
        targetSet: 'subjects',
        as: 'item',
        body: [
          {
            kind: 'call',
            id: 'mutate',
            title: 'Mutate',
            tool: 'gimpshop.set_layer_properties',
            target: { kind: 'loop-target', variable: 'item' },
            args: { visible: true },
          },
        ],
      },
      {
        kind: 'if',
        id: 'late',
        title: 'Late',
        when: {
          op: 'eq',
          left: {
            kind: 'inspection-value',
            variable: 'before',
            metric: 'contrast',
            field: 'p01ToP99',
          },
          right: { kind: 'basis-points', value: 0 },
        },
        then: [],
        else: [],
      },
    ];
    expect(parseAgentProcedureV3(staleAfterLoop)).toBeNull();
  });

  it('accepts every closed metric-field pair and rejects cross-pair fields', () => {
    const pairs = [
      ['luminance-percentiles', 'p01'],
      ['luminance-percentiles', 'p50'],
      ['luminance-percentiles', 'p99'],
      ['channel-means', 'red'],
      ['channel-means', 'green'],
      ['channel-means', 'blue'],
      ['clipping', 'shadows'],
      ['clipping', 'highlights'],
      ['contrast', 'p01ToP99'],
      ['noise', 'localResidual'],
      ['edge-sharpness', 'adjacentRgbDelta'],
      ['alpha-coverage', 'meanOpacity'],
      ['alpha-coverage', 'nonTransparent'],
    ] as const;
    for (let index = 0; index < pairs.length; index += 1) {
      const [metric, field] = pairs[index]!;
      const candidate = source();
      candidate.body = [
        {
          kind: 'inspect',
          id: 'read',
          title: 'Read',
          bind: 'value',
          tool: 'gimpshop.inspect_image',
          args: { scope: 'document', metrics: [metric] },
        },
        {
          kind: 'if',
          id: 'check',
          title: 'Check',
          when: {
            op: 'gte',
            left: {
              kind: 'inspection-value',
              variable: 'value',
              metric,
              field,
            },
            right: { kind: 'basis-points', value: 0 },
          },
          then: [
            {
              kind: 'call',
              id: 'change',
              title: 'Change',
              tool: 'gimpshop.set_layer_properties',
              target: { kind: 'role', role: 'subject' },
              args: { visible: true },
            },
          ],
          else: [],
        },
      ];
      expect(parseAgentProcedureV3(candidate)).not.toBeNull();
    }
    const crossed = source();
    (
      crossed.body[0] as unknown as { args: { metrics: string[] } }
    ).args.metrics = ['contrast'];
    (
      crossed.body[1] as unknown as { when: { left: { field: string } } }
    ).when.left.field = 'highlights';
    expect(parseAgentProcedureV3(crossed)).toBeNull();
  });

  it('keeps source and execution digests stable, and changes both for a semantic change', async () => {
    const first = parseAgentProcedureV3(source())!;
    const second = parseAgentProcedureV3(source())!;
    const firstIr = await compileAgentProcedureV3(first);
    const secondIr = await compileAgentProcedureV3(second);
    expect(firstIr?.sourceDigest).toBe(secondIr?.sourceDigest);
    expect(firstIr?.executionDigest).toBe(secondIr?.executionDigest);
    expect(firstIr?.primitiveLinks).toHaveLength(
      firstIr?.primitiveTemplates.length ?? 0,
    );
    expect(firstIr?.procedure.body[1]).toMatchObject({
      kind: 'if',
      when: { op: 'lt' },
    });
    expect(firstIr?.instructions).toMatchObject([
      { kind: 'inspect', bind: 'before', args: { metrics: ['contrast'] } },
      {
        kind: 'if',
        when: { op: 'lt' },
        thenInstructions: [
          {
            kind: 'call',
            target: { role: 'subject' },
            postcondition: { bind: 'after', onFailure: 'stop-for-review' },
          },
        ],
      },
    ]);
    const changed = source();
    (changed.body[1] as unknown as { when: { op: string } }).when.op = 'gte';
    const changedIr = await compileAgentProcedureV3(
      parseAgentProcedureV3(changed)!,
    );
    expect(changedIr?.sourceDigest).not.toBe(firstIr?.sourceDigest);
    expect(changedIr?.executionDigest).not.toBe(firstIr?.executionDigest);
    expect(changedIr?.primitiveLinks).toEqual(firstIr?.primitiveLinks);
    const remapped = source();
    (
      remapped.body[1] as unknown as { then: Array<{ id: string }> }
    ).then[0]!.id = 'show-next';
    const remappedIr = await compileAgentProcedureV3(
      parseAgentProcedureV3(remapped)!,
    );
    expect(remappedIr?.primitiveLinks).not.toEqual(firstIr?.primitiveLinks);
    expect(remappedIr?.executionDigest).not.toBe(firstIr?.executionDigest);
  });

  it('enforces primitive, execution, mutation, and inspection compiler limits', async () => {
    const calls = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        kind: 'call',
        id: `edit-${index}`,
        title: `Call ${index}`,
        tool: 'gimpshop.set_layer_properties',
        target: { kind: 'role', role: 'subject' },
        args: { visible: index % 2 === 0 },
      }));
    const reads = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        kind: 'inspect',
        id: `read-${index}`,
        title: `Read ${index}`,
        bind: `read-${index}`,
        tool: 'gimpshop.inspect_image',
        args: { scope: 'document', metrics: ['contrast'] },
      }));
    const atThirtyTwo = source();
    atThirtyTwo.targetSets = [];
    atThirtyTwo.body = [...reads(16), ...calls(16)];
    expect(
      (await compileAgentProcedureV3(parseAgentProcedureV3(atThirtyTwo)!))
        ?.budget.primitiveTemplates,
    ).toBe(32);
    const overThirtyTwo = source();
    overThirtyTwo.targetSets = [];
    overThirtyTwo.body = [...reads(16), ...calls(17)];
    expect(
      await compileAgentProcedureV3(parseAgentProcedureV3(overThirtyTwo)!),
    ).toBeNull();
    const atReads = source();
    atReads.targetSets = [];
    atReads.body = [...reads(16), ...calls(1)];
    expect(
      await compileAgentProcedureV3(parseAgentProcedureV3(atReads)!),
    ).not.toBeNull();
    const overReads = source();
    overReads.targetSets = [];
    overReads.body = [...reads(17), ...calls(1)];
    expect(
      await compileAgentProcedureV3(parseAgentProcedureV3(overReads)!),
    ).toBeNull();
    // Mutations share the 32-template / worst-execution cap; 16 is the portable mutation ceiling.
    const atMutations = source();
    atMutations.targetSets = [];
    atMutations.body = calls(16);
    expect(
      (await compileAgentProcedureV3(parseAgentProcedureV3(atMutations)!))
        ?.budget.mutations,
    ).toBe(16);
    const overMutations = source();
    overMutations.targetSets = [];
    overMutations.body = calls(17);
    expect(
      await compileAgentProcedureV3(parseAgentProcedureV3(overMutations)!),
    ).toBeNull();
  });

  it('enforces source AST, role/set/member, and control-depth boundaries', () => {
    const emptyIf = (index: number) => ({
      kind: 'if',
      id: `if-${index}`,
      title: `If ${index}`,
      when: {
        op: 'eq',
        left: { kind: 'basis-points', value: 0 },
        right: { kind: 'basis-points', value: 0 },
      },
      then: [],
      else: [],
    });
    const atAst = source();
    atAst.targetSets = [];
    atAst.body = [
      ...Array.from({ length: 63 }, (_, index) => emptyIf(index)),
      {
        kind: 'call',
        id: 'edit',
        title: 'Call',
        tool: 'gimpshop.set_layer_properties',
        target: { kind: 'role', role: 'subject' },
        args: { visible: true },
      },
    ];
    expect(parseAgentProcedureV3(atAst)).not.toBeNull();
    const overAst = source();
    overAst.targetSets = [];
    overAst.body = [
      ...Array.from({ length: 64 }, (_, index) => emptyIf(index)),
      {
        kind: 'call',
        id: 'edit',
        title: 'Call',
        tool: 'gimpshop.set_layer_properties',
        target: { kind: 'role', role: 'subject' },
        args: { visible: true },
      },
    ];
    expect(parseAgentProcedureV3(overAst)).toBeNull();
    const roles = Array.from({ length: 16 }, (_, index) => ({
      key: `role-${index}`,
      label: `Role ${index}`,
      accepts: ['raster'],
    }));
    const sets = [
      { key: 'all', label: 'All', roles: roles.map((role) => role.key) },
    ];
    const atRoles = source();
    atRoles.roles = roles;
    atRoles.targetSets = sets;
    atRoles.body = [
      {
        kind: 'foreach',
        id: 'each',
        title: 'Each',
        targetSet: 'all',
        as: 'item',
        body: [
          {
            kind: 'call',
            id: 'change',
            title: 'Change',
            tool: 'gimpshop.set_layer_properties',
            target: { kind: 'loop-target', variable: 'item' },
            args: { visible: true },
          },
        ],
      },
    ];
    expect(parseAgentProcedureV3(atRoles)).not.toBeNull();
    const overMembers = source();
    overMembers.targetSets[0]!.roles = Array.from(
      { length: 17 },
      (_, index) => `role-${index}`,
    );
    expect(parseAgentProcedureV3(overMembers)).toBeNull();
    const nested = (depth: number): unknown =>
      depth === 0
        ? {
            kind: 'call',
            id: 'end',
            title: 'End',
            tool: 'gimpshop.set_layer_properties',
            target: { kind: 'role', role: 'subject' },
            args: { visible: true },
          }
        : {
            kind: 'if',
            id: `depth-${depth}`,
            title: `Depth ${depth}`,
            when: {
              op: 'eq',
              left: { kind: 'basis-points', value: 0 },
              right: { kind: 'basis-points', value: 0 },
            },
            then: [nested(depth - 1)],
            else: [],
          };
    const atDepth = source();
    atDepth.targetSets = [];
    atDepth.body = [nested(4)] as typeof atDepth.body;
    expect(parseAgentProcedureV3(atDepth)).not.toBeNull();
    const overDepth = source();
    overDepth.targetSets = [];
    overDepth.body = [nested(5)] as typeof overDepth.body;
    expect(parseAgentProcedureV3(overDepth)).toBeNull();
  });

  it('digests and compiles a full 64-node source and depth-four postcondition without legacy serializer caps', async () => {
    const emptyIf = (index: number) => ({
      kind: 'if',
      id: `check-${index}`,
      title: `Check ${index}`,
      when: {
        op: 'eq',
        left: { kind: 'basis-points', value: 0 },
        right: { kind: 'basis-points', value: 0 },
      },
      then: [],
      else: [],
    });
    const full = source();
    full.targetSets = [];
    full.body = [
      ...Array.from({ length: 63 }, (_, index) => emptyIf(index)),
      {
        kind: 'call',
        id: 'final-edit',
        title: 'Final edit',
        tool: 'gimpshop.set_layer_properties',
        target: { kind: 'role', role: 'subject' },
        args: { opacityBps: 5000 },
      },
    ];
    const parsedFull = parseAgentProcedureV3(full)!;
    expect((await compileAgentProcedureV3(parsedFull))?.budget.nodes).toBe(64);
    expect(await digestAgentProcedureV3(parsedFull)).toBe(
      await digestAgentProcedureV3(parseAgentProcedureV3(full)!),
    );

    const nested = (depth: number): unknown =>
      depth === 0
        ? {
            kind: 'call',
            id: 'adjust',
            title: 'Adjust subject',
            tool: 'gimpshop.set_layer_properties',
            target: { kind: 'role', role: 'subject' },
            args: { visible: true },
            postcondition: {
              id: 'verify-adjust',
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
                right: { kind: 'basis-points', value: 1000 },
              },
              onFailure: 'stop-for-review',
            },
          }
        : {
            kind: 'if',
            id: `depth-${depth}`,
            title: `Depth ${depth}`,
            when: {
              op: 'eq',
              left: { kind: 'basis-points', value: 0 },
              right: { kind: 'basis-points', value: 0 },
            },
            then: [nested(depth - 1)],
            else: [],
          };
    const deep = source();
    deep.targetSets = [];
    deep.body = [nested(4)] as typeof deep.body;
    const parsedDeep = parseAgentProcedureV3(deep)!;
    expect((await compileAgentProcedureV3(parsedDeep))?.budget).toMatchObject({
      nodes: 5,
      assertions: 1,
      inspections: 1,
    });
  });

  it('rejects an admitted source over the V3 byte bound before parser semantics', () => {
    const overLimit = source() as Record<string, unknown>;
    overLimit.padding = 'x'.repeat(262_144);
    expect(parseAgentProcedureV3(overLimit)).toBeNull();
  });
});
