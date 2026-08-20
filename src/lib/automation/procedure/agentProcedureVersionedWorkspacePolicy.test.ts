import { describe, expect, it } from 'vitest';
import {
  digestAgentProcedureV1,
  parseAgentProcedureV1,
  MAX_AGENT_PROCEDURE_JSON_BYTES,
} from './agentProcedure';
import {
  digestAgentProcedureV2,
  parseAgentProcedureV2,
} from './agentProcedureV2';
import {
  digestAgentProcedureV3,
  parseAgentProcedureV3,
} from './agentProcedureV3';
import { admitAgentProcedureVersionedWorkspacePolicy } from './agentProcedureVersionedWorkspacePolicy';

const v1 = () => ({
  version: 'agent-procedure-v1',
  title: 'Reviewed procedure',
  steps: [
    {
      id: 'status',
      title: 'Step status',
      tool: 'gimpshop.get_status',
      args: {},
    },
  ],
});
const v2 = () => ({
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
const v3 = () => ({
  version: 'agent-procedure-v3',
  title: 'Reviewed Procedure V3',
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

describe('versioned reviewed procedure workspace admission', () => {
  it('routes V1 without changing its existing admitted procedure or digest', async () => {
    const source = v1();
    const parsed = parseAgentProcedureV1(source);
    expect(parsed).not.toBeNull();
    const digest = await digestAgentProcedureV1(parsed!);

    const result = await admitAgentProcedureVersionedWorkspacePolicy(
      source,
      digest,
    );
    expect(result).toMatchObject({
      status: 'admitted',
      version: 'agent-procedure-v1',
      procedure: parsed,
      audit: { digest },
    });
    if (result.status !== 'admitted') throw new Error('Expected V1 admission.');
    expect(result.procedure).toEqual(parsed);
    if (result.version !== 'agent-procedure-v1')
      throw new Error('Expected V1 route.');
    expect(result.audit.digest).toBe(digest);
    expect(Object.isFrozen(result)).toBe(true);
  });

  it('routes V2 with its own exact digest and never reinterprets it as V1', async () => {
    const source = v2();
    const parsed = parseAgentProcedureV2(source);
    expect(parsed).not.toBeNull();
    const digest = await digestAgentProcedureV2(parsed!);

    const result = await admitAgentProcedureVersionedWorkspacePolicy(
      JSON.stringify(source),
      digest,
    );
    expect(result).toMatchObject({
      status: 'admitted',
      version: 'agent-procedure-v2',
      procedure: parsed,
      audit: {
        digest,
        providerContacted: false,
        durability: 'in-tab-only',
      },
    });
    if (result.status !== 'admitted' || result.version !== 'agent-procedure-v2')
      throw new Error('Expected V2 route.');
    expect(result.audit).not.toHaveProperty('execution');
    await expect(
      admitAgentProcedureVersionedWorkspacePolicy(source, '0'.repeat(64)),
    ).resolves.toEqual({ status: 'rejected', code: 'digest-mismatch' });
  });

  it('routes literal V3 through its own compiler-backed audit without converting V1 or V2', async () => {
    const source = v3();
    const parsed = parseAgentProcedureV3(source);
    expect(parsed).not.toBeNull();
    const digest = await digestAgentProcedureV3(parsed!);
    const result = await admitAgentProcedureVersionedWorkspacePolicy(
      source,
      digest,
    );
    expect(result).toMatchObject({
      status: 'admitted',
      version: 'agent-procedure-v3',
      procedure: parsed,
      audit: {
        sourceDigest: digest,
        execution: 'local-only',
        providerContacted: false,
      },
    });
    if (result.status !== 'admitted' || result.version !== 'agent-procedure-v3')
      throw new Error('Expected V3 route.');
    expect(result.audit.executionDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it('rejects malformed, absent, and unsupported versions without echoing import data', async () => {
    for (const input of [
      '{oops',
      {},
      { version: 'agent-procedure-v4' },
      { version: 2 },
    ]) {
      const result = await admitAgentProcedureVersionedWorkspacePolicy(input);
      expect(result.status).toBe('rejected');
      expect(JSON.stringify(result)).not.toContain('v3');
    }
    await expect(
      admitAgentProcedureVersionedWorkspacePolicy('{oops'),
    ).resolves.toEqual({ status: 'rejected', code: 'invalid-json' });
  });

  it('rejects accessor, prototype, symbol, and hostile proxy version fields before routing', async () => {
    const accessor = v1();
    Object.defineProperty(accessor, 'version', {
      enumerable: true,
      get: () => 'agent-procedure-v1',
    });
    const inherited = Object.create({
      version: 'agent-procedure-v1',
    }) as Record<string, unknown>;
    const symbol = v1();
    Object.defineProperty(symbol, Symbol('version'), {
      value: 'agent-procedure-v1',
    });
    const hostile = new Proxy(v1(), {
      getOwnPropertyDescriptor() {
        throw new Error('do not read me');
      },
    });
    for (const input of [accessor, inherited, symbol, hostile]) {
      await expect(
        admitAgentProcedureVersionedWorkspacePolicy(input),
      ).resolves.toEqual({ status: 'rejected', code: 'unsupported-version' });
    }
  });

  it('fails closed when ambient Array hooks attempt to bypass descriptor validation', async () => {
    const everyDescriptor = Object.getOwnPropertyDescriptor(
      Array.prototype,
      'every',
    );
    const iteratorDescriptor = Object.getOwnPropertyDescriptor(
      Array.prototype,
      Symbol.iterator,
    );
    if (!everyDescriptor || !iteratorDescriptor)
      throw new Error('Expected Array prototype descriptors.');

    let v1AccessorReads = 0;
    let v2AccessorReads = 0;
    const accessorV1 = v1();
    const accessorV2 = v2();
    Object.defineProperty(accessorV1, 'title', {
      enumerable: true,
      get: () => {
        v1AccessorReads += 1;
        return 'Never read';
      },
    });
    Object.defineProperty(accessorV2, 'title', {
      enumerable: true,
      get: () => {
        v2AccessorReads += 1;
        return 'Never read';
      },
    });
    let objectV1: Promise<
      Awaited<ReturnType<typeof admitAgentProcedureVersionedWorkspacePolicy>>
    >;
    let objectV2: Promise<
      Awaited<ReturnType<typeof admitAgentProcedureVersionedWorkspacePolicy>>
    >;
    let stringV1: Promise<
      Awaited<ReturnType<typeof admitAgentProcedureVersionedWorkspacePolicy>>
    >;
    let stringV2: Promise<
      Awaited<ReturnType<typeof admitAgentProcedureVersionedWorkspacePolicy>>
    >;
    try {
      Object.defineProperty(Array.prototype, 'every', {
        configurable: true,
        writable: true,
        // A predicate bypass is worse than an exception: it can make an
        // accessor-shaped root look valid to code that trusts `.every`.
        value: () => true,
      });
      Object.defineProperty(Array.prototype, Symbol.iterator, {
        configurable: true,
        get: () => {
          throw new Error('ambient iterator must not run');
        },
      });

      objectV1 = admitAgentProcedureVersionedWorkspacePolicy(accessorV1);
      objectV2 = admitAgentProcedureVersionedWorkspacePolicy(accessorV2);
      // String input cannot carry an accessor. An unsupported literal still
      // exercises its version dispatch without entering either downstream
      // policy, which may legitimately inspect its procedure arrays.
      stringV1 = admitAgentProcedureVersionedWorkspacePolicy(
        '{"version":"agent-procedure-v3"}',
      );
      stringV2 = admitAgentProcedureVersionedWorkspacePolicy(
        '{"version":"agent-procedure-v4"}',
      );
    } finally {
      Object.defineProperty(Array.prototype, 'every', everyDescriptor);
      Object.defineProperty(
        Array.prototype,
        Symbol.iterator,
        iteratorDescriptor,
      );
    }

    await expect(objectV1!).resolves.toEqual({
      status: 'rejected',
      code: 'unsupported-version',
    });
    await expect(objectV2!).resolves.toEqual({
      status: 'rejected',
      code: 'unsupported-version',
    });
    await expect(stringV1!).resolves.toEqual({
      status: 'rejected',
      code: 'invalid-procedure',
    });
    await expect(stringV2!).resolves.toEqual({
      status: 'rejected',
      code: 'unsupported-version',
    });
    expect(v1AccessorReads).toBe(0);
    expect(v2AccessorReads).toBe(0);
  });

  it('caps raw strings before parsing, including ignored JSON whitespace', async () => {
    const encoded = JSON.stringify(v1());
    const encodedBytes = new TextEncoder().encode(encoded).byteLength;
    const atLimit = `${encoded}${' '.repeat(MAX_AGENT_PROCEDURE_JSON_BYTES - encodedBytes)}`;
    await expect(
      admitAgentProcedureVersionedWorkspacePolicy(atLimit),
    ).resolves.toMatchObject({
      status: 'admitted',
      version: 'agent-procedure-v1',
    });
    await expect(
      admitAgentProcedureVersionedWorkspacePolicy(`${atLimit} `),
    ).resolves.toEqual({ status: 'rejected', code: 'invalid-json' });
    await expect(
      admitAgentProcedureVersionedWorkspacePolicy(
        'x'.repeat(MAX_AGENT_PROCEDURE_JSON_BYTES * 8),
      ),
    ).resolves.toEqual({ status: 'rejected', code: 'invalid-json' });
    await expect(
      admitAgentProcedureVersionedWorkspacePolicy(
        '🖼️'.repeat(MAX_AGENT_PROCEDURE_JSON_BYTES),
      ),
    ).resolves.toEqual({ status: 'rejected', code: 'invalid-json' });
  });
});
