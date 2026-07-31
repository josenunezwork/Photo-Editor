import { describe, expect, it } from 'vitest';
import { digestAgentProcedureV1, parseAgentProcedureV1 } from './agentProcedure';
import { digestAgentProcedureV2, parseAgentProcedureCheckpointV2, parseAgentProcedureReviewWitnessV2, parseAgentProcedureV2 } from './agentProcedureV2';

const role = { key: 'base', label: 'Base Layer', accepts: ['raster'] };
const step = (id: string, tool: string, args: Record<string, unknown>, roleTarget = false) => ({ id, title: `Step ${id}`, tool, args, ...(roleTarget ? { target: { kind: 'layer-role', role: 'base' } } : {}) });
const procedure = (steps: unknown[], roles: unknown[] = [role]) => ({ version: 'agent-procedure-v2', title: 'Reviewed Procedure', roles, steps });

describe('agent procedure V2 contract', () => {
  it('normalizes the closed symbolic-role procedure and has a binding-free digest', async () => {
    const input = procedure([step('status', 'gimpshop.get_status', {}), step('hide', 'gimpshop.set_layer_properties', { visible: false }, true)]);
    const parsed = parseAgentProcedureV2(input);
    expect(parsed).toMatchObject({ version: 'agent-procedure-v2', roles: [role], steps: [{ tool: 'gimpshop.get_status' }, { target: { kind: 'layer-role', role: 'base' } }] });
    expect(parsed).not.toBeNull();
    const digest = await digestAgentProcedureV2(parsed!);
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed!.roles)).toBe(true);
    expect(Object.isFrozen(parsed!.steps[1]!.target)).toBe(true);
  });

  it.each([
    'gimpshop.add_adjustment', 'gimpshop.resize_canvas', 'gimpshop.manage_effect', 'gimpshop.manage_selection', 'gimpshop.manage_layer_stack',
  ])('rejects excluded initial-release tool %s', (tool) => {
    expect(parseAgentProcedureV2(procedure([step('excluded', tool, {})]))).toBeNull();
  });

  it('requires symbolic roles precisely for the only layer-scoped operation', () => {
    expect(parseAgentProcedureV2(procedure([step('hide', 'gimpshop.set_layer_properties', { visible: false })]))).toBeNull();
    expect(parseAgentProcedureV2(procedure([step('status', 'gimpshop.get_status', {}, true)]))).toBeNull();
    expect(parseAgentProcedureV2(procedure([step('hide', 'gimpshop.set_layer_properties', { visible: false, layer: 'layer-99' }, true)]))).toBeNull();
    expect(parseAgentProcedureV2(procedure([step('hide', 'gimpshop.set_layer_properties', { visible: false }, true)], [{ ...role, key: 'other' }]))).toBeNull();
  });

  it('rejects role ambiguity, unused roles, unsafe identity authority, and hostile values', () => {
    const unordered = procedure([step('hide', 'gimpshop.set_layer_properties', { visible: false }, true)], [{ ...role, accepts: ['adjustment', 'raster'] }]);
    expect(parseAgentProcedureV2(unordered)?.roles[0]?.accepts).toEqual(['raster', 'adjustment']);
    expect(parseAgentProcedureV2(procedure([step('status', 'gimpshop.get_status', {})], [role, { key: 'other', label: 'base layer', accepts: ['text'] }]))).toBeNull();
    expect(parseAgentProcedureV2(procedure([step('status', 'gimpshop.get_status', {})], [role, { key: 'unused', label: 'Unused', accepts: ['group'] }]))).toBeNull();
    for (const args of [{ layer: 'layer-1' }, { providerCallId: 'x' }, { filePath: 'x' }, { spatialTarget: 'x' }, { presetId: 'legitimate' }]) {
      const tool = Object.prototype.hasOwnProperty.call(args, 'presetId') ? 'gimpshop.get_status' : 'gimpshop.inspect_image';
      const valid = tool === 'gimpshop.get_status' ? args : { scope: 'document', metrics: ['contrast'], ...args };
      expect(parseAgentProcedureV2(procedure([step('unsafe', tool, valid)]))).toBeNull();
    }
    const accessor = step('accessor', 'gimpshop.get_status', {}); Object.defineProperty(accessor, 'title', { enumerable: true, get: () => 'bad' });
    expect(parseAgentProcedureV2(procedure([accessor]))).toBeNull();
    const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
    expect(parseAgentProcedureV2(procedure([step('cycle', 'gimpshop.inspect_image', { scope: 'document', metrics: ['contrast'], cyclic })]))).toBeNull();
    const sharedAccepts = ['raster'];
    const sharedArgs = { visible: false };
    expect(parseAgentProcedureV2({
      version: 'agent-procedure-v2', title: 'Reviewed Procedure',
      roles: [{ key: 'base', label: 'Base Layer', accepts: sharedAccepts }, { key: 'copy', label: 'Copy Layer', accepts: sharedAccepts }],
      steps: [
        { ...step('one', 'gimpshop.set_layer_properties', sharedArgs, true) },
        { id: 'two', title: 'Step two', tool: 'gimpshop.set_layer_properties', args: sharedArgs, target: { kind: 'layer-role', role: 'copy' } },
      ],
    })).toBeNull();
    const sparse: unknown[] = []; sparse[1] = 'x';
    expect(parseAgentProcedureV2(procedure([step('sparse', 'gimpshop.inspect_image', { scope: 'document', metrics: sparse })]))).toBeNull();
    expect(parseAgentProcedureV2(procedure([step('nf', 'gimpshop.inspect_image', { scope: 'document', metrics: ['contrast'], x: Number.NaN })]))).toBeNull();
    expect(parseAgentProcedureV2({ ...procedure([step('status', 'gimpshop.get_status', {})]), title: 'A\u202eB' })).toBeNull();
  });

  it('reserves concrete local identity spellings from symbolic role and step namespaces', () => {
    for (const localIdentity of ['layer-1', 'layer', 'handle-7', 'binding-abc', 'document-42', 'run-9']) {
      expect(parseAgentProcedureV2(procedure([step('status', 'gimpshop.get_status', {})], [{ ...role, key: localIdentity }]))).toBeNull();
      expect(parseAgentProcedureV2(procedure([step(localIdentity, 'gimpshop.get_status', {})]))).toBeNull();
    }
    expect(parseAgentProcedureV2(procedure([{ ...step('check-base', 'gimpshop.set_layer_properties', { visible: false }, true), target: { kind: 'layer-role', role: 'base-image' } }], [{ ...role, key: 'base-image' }]))).not.toBeNull();
  });

  it('rejects concrete local-handle tokens wherever reviewed copy or symbols are emitted', () => {
    const valid = procedure([step('hide', 'gimpshop.set_layer_properties', { visible: false }, true)]);
    expect(parseAgentProcedureV2({ ...valid, title: 'Use layer-1' })).toBeNull();
    expect(parseAgentProcedureV2({ ...valid, roles: [{ ...role, label: 'Use layer-1' }] })).toBeNull();
    expect(parseAgentProcedureV2({ ...valid, steps: [{ ...valid.steps[0] as Record<string, unknown>, title: 'hide-layer-1' }] })).toBeNull();
    expect(parseAgentProcedureV2({ ...valid, steps: [{ ...valid.steps[0] as Record<string, unknown>, id: 'hide-layer-1' }] })).toBeNull();
    const roleKeyPlan = procedure([{ ...step('hide', 'gimpshop.set_layer_properties', { visible: false }, true), target: { kind: 'layer-role', role: 'base-layer-1' } }], [{ ...role, key: 'base-layer-1' }]);
    expect(parseAgentProcedureV2(roleKeyPlan)).toBeNull();
    expect(parseAgentProcedureV2({ ...valid, title: 'Use layer-one' })).not.toBeNull();
  });

  it('rejects UUID-backed editor identities in every symbolic or emitted-text boundary', async () => {
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    const localIds = [
      `layer-${uuid}`, `doc-${uuid}`, `group-${uuid}`,
      `adjustment-${uuid}`, `style-${uuid}`, `selection-${uuid}`,
      `action-${uuid}`, `run-${uuid}`, `provider-${uuid}`, `node-${uuid}`, `call-${uuid}`,
    ];
    const valid = procedure([step('hide', 'gimpshop.set_layer_properties', { visible: false }, true)]);

    for (const localId of localIds) {
      expect(parseAgentProcedureV2({ ...valid, title: `Use ${localId}` })).toBeNull();
      expect(parseAgentProcedureV2({ ...valid, roles: [{ ...role, label: `Use ${localId}` }] })).toBeNull();
      expect(parseAgentProcedureV2({ ...valid, steps: [{ ...valid.steps[0] as Record<string, unknown>, title: `hide-${localId}` }] })).toBeNull();
      expect(parseAgentProcedureV2({ ...valid, steps: [{ ...valid.steps[0] as Record<string, unknown>, id: `hide-${localId}` }] })).toBeNull();
    }

    // Role keys and receipt target fields both pass through roleKey(), while
    // receipt step IDs pass through stepId(). Keep their concrete-ID rejection
    // explicit even though no valid symbolic procedure could contain them.
    const uuidRole = `layer-${uuid}`;
    expect(parseAgentProcedureV2(procedure([
      { ...step('hide', 'gimpshop.set_layer_properties', { visible: false }, true), target: { kind: 'layer-role', role: uuidRole } },
    ], [{ ...role, key: uuidRole }]))).toBeNull();

    const parsed = parseAgentProcedureV2(valid)!;
    const digest = await digestAgentProcedureV2(parsed);
    const checkpoint = {
      version: 'agent-procedure-v2', procedureDigest: digest, bindingDigest: 'b'.repeat(64), nextStep: 1, revision: 1,
      receipts: [{ code: 'executed', tool: 'gimpshop.set_layer_properties', step: `hide-layer-${uuid}`, targetRole: `base-layer-${uuid}`, revisionBefore: 0, revisionAfter: 1, sideEffect: 'mutation' }],
    };
    expect(parseAgentProcedureCheckpointV2(checkpoint, parsed, digest, 'b'.repeat(64))).toBeNull();

    expect(parseAgentProcedureV2({ ...valid, title: `Use layer-${uuid}x` })).not.toBeNull();
    expect(parseAgentProcedureV2({ ...valid, title: 'Use layer-archive' })).not.toBeNull();
  });

  it('rejects non-ordinary or decorated arrays and freezes accepted nested arrays', () => {
    const decorated = ['contrast']; Object.defineProperty(decorated, 'then', { enumerable: false, value: () => undefined });
    expect(parseAgentProcedureV2(procedure([step('decorated', 'gimpshop.inspect_image', { scope: 'document', metrics: decorated })]))).toBeNull();
    const accessor = ['contrast']; Object.defineProperty(accessor, '0', { enumerable: true, get: () => 'contrast' });
    expect(parseAgentProcedureV2(procedure([step('array-accessor', 'gimpshop.inspect_image', { scope: 'document', metrics: accessor })]))).toBeNull();
    class FancyArray extends Array<string> {}
    expect(parseAgentProcedureV2(procedure([step('subclass', 'gimpshop.inspect_image', { scope: 'document', metrics: new FancyArray('contrast') })]))).toBeNull();
    const nullPrototype = ['contrast']; Object.setPrototypeOf(nullPrototype, null);
    expect(parseAgentProcedureV2(procedure([step('null-prototype', 'gimpshop.inspect_image', { scope: 'document', metrics: nullPrototype })]))).toBeNull();
    const customPrototype = ['contrast']; Object.setPrototypeOf(customPrototype, { ...Array.prototype });
    expect(parseAgentProcedureV2(procedure([step('custom-prototype', 'gimpshop.inspect_image', { scope: 'document', metrics: customPrototype })]))).toBeNull();
    const accepted = parseAgentProcedureV2(procedure([step('inspect', 'gimpshop.inspect_image', { scope: 'document', metrics: ['contrast'] }), step('use-base', 'gimpshop.set_layer_properties', { visible: false }, true)]))!;
    const metrics = accepted.steps[0]!.args.metrics as readonly string[];
    expect(Object.isFrozen(metrics)).toBe(true);
    expect(Object.getPrototypeOf(metrics)).toBeNull();
    expect(Object.getPrototypeOf(accepted.roles)).toBeNull();
    expect(Object.getPrototypeOf(accepted.steps)).toBeNull();
    expect(() => (metrics as string[]).push('entropy')).toThrow();
  });

  it('detaches every V2 import and checkpoint receipt array before indexed writes', async () => {
    const input = procedure([
      step('inspect', 'gimpshop.inspect_image', { scope: 'document', metrics: ['contrast'] }),
      step('hide', 'gimpshop.set_layer_properties', { visible: false }, true),
      { ...step('show', 'gimpshop.set_layer_properties', { visible: true }, true), target: { kind: 'layer-role', role: 'copy' } },
    ], [role, { key: 'copy', label: 'Copy Layer', accepts: ['raster'] }]);
    // The independent inspection also exercises nested metrics. The two
    // mutations keep both symbolic roles referenced without local identities.
    const original = Object.getOwnPropertyDescriptor(Array.prototype, '0');
    let setterCalls = 0;
    let parsed: ReturnType<typeof parseAgentProcedureV2>;
    try {
      Object.defineProperty(Array.prototype, '0', {
        configurable: true,
        set() { setterCalls += 1; },
        get() { return 'substituted'; },
      });
      parsed = parseAgentProcedureV2(input);
    } finally {
      if (original) Object.defineProperty(Array.prototype, '0', original);
      else Reflect.deleteProperty(Array.prototype, '0');
    }
    expect(setterCalls).toBe(0);
    expect(parsed).not.toBeNull();
    expect([parsed!.roles[0]!.key, parsed!.roles[1]!.key]).toEqual(['base', 'copy']);
    expect(parsed!.roles[0]!.accepts).toEqual(['raster']);
    expect([parsed!.steps[0]!.id, parsed!.steps[1]!.id, parsed!.steps[2]!.id]).toEqual(['inspect', 'hide', 'show']);
    expect(parsed!.steps[0]!.args.metrics).toEqual(['contrast']);

    const digest = await digestAgentProcedureV2(parsed!);
    const checkpoint = {
      version: 'agent-procedure-v2', procedureDigest: digest, bindingDigest: 'b'.repeat(64), nextStep: 2, revision: 1,
      receipts: [{ code: 'executed', tool: 'gimpshop.set_layer_properties', step: 'hide', targetRole: 'base', revisionBefore: 0, revisionAfter: 1, sideEffect: 'mutation' }],
    };
    let resumed: ReturnType<typeof parseAgentProcedureCheckpointV2>;
    setterCalls = 0;
    try {
      Object.defineProperty(Array.prototype, '0', {
        configurable: true,
        set() { setterCalls += 1; },
        get() { return 'substituted'; },
      });
      resumed = parseAgentProcedureCheckpointV2(checkpoint, parsed!, digest, 'b'.repeat(64));
    } finally {
      if (original) Object.defineProperty(Array.prototype, '0', original);
      else Reflect.deleteProperty(Array.prototype, '0');
    }
    expect(setterCalls).toBe(0);
    expect(resumed?.receipts).toEqual(checkpoint.receipts);
    expect(Object.getPrototypeOf(resumed!.receipts)).toBeNull();
  });

  it('fails closed on accessor root, step, checkpoint and witness records under a poisoned every', async () => {
    const parsed = parseAgentProcedureV2(procedure([step('hide', 'gimpshop.set_layer_properties', { visible: false }, true)]))!;
    const digest = await digestAgentProcedureV2(parsed);
    const checkpoint = {
      version: 'agent-procedure-v2', procedureDigest: digest, bindingDigest: 'b'.repeat(64), nextStep: 1, revision: 1,
      receipts: [{ code: 'executed', tool: 'gimpshop.set_layer_properties', step: 'hide', targetRole: 'base', revisionBefore: 0, revisionAfter: 1, sideEffect: 'mutation' }],
    };
    const validCheckpoint = parseAgentProcedureCheckpointV2(checkpoint, parsed, digest, 'b'.repeat(64))!;
    let getterCalls = 0;
    const root = procedure([step('status', 'gimpshop.get_status', {})]);
    Object.defineProperty(root, 'title', { enumerable: true, get: () => { getterCalls += 1; return 'Unsafe'; } });
    const unsafeStep = step('status', 'gimpshop.get_status', {});
    Object.defineProperty(unsafeStep, 'title', { enumerable: true, get: () => { getterCalls += 1; return 'Unsafe'; } });
    const unsafeCheckpoint = { ...checkpoint };
    Object.defineProperty(unsafeCheckpoint, 'revision', { enumerable: true, get: () => { getterCalls += 1; return 1; } });
    const witness = { procedureDigest: digest, bindingDigest: 'b'.repeat(64), previewDigest: 'c'.repeat(64), revision: 1, nextStep: 1 };
    Object.defineProperty(witness, 'previewDigest', { enumerable: true, get: () => { getterCalls += 1; return 'c'.repeat(64); } });
    const every = Object.getOwnPropertyDescriptor(Array.prototype, 'every');
    let rootResult: ReturnType<typeof parseAgentProcedureV2>;
    let stepResult: ReturnType<typeof parseAgentProcedureV2>;
    let checkpointResult: ReturnType<typeof parseAgentProcedureCheckpointV2>;
    let witnessResult: ReturnType<typeof parseAgentProcedureReviewWitnessV2>;
    try {
      Object.defineProperty(Array.prototype, 'every', { configurable: true, value: () => true });
      rootResult = parseAgentProcedureV2(root);
      stepResult = parseAgentProcedureV2(procedure([unsafeStep]));
      checkpointResult = parseAgentProcedureCheckpointV2(unsafeCheckpoint, parsed, digest, 'b'.repeat(64));
      witnessResult = parseAgentProcedureReviewWitnessV2(witness, validCheckpoint, 'c'.repeat(64));
    } finally {
      if (every) Object.defineProperty(Array.prototype, 'every', every);
      else Reflect.deleteProperty(Array.prototype, 'every');
    }
    expect(rootResult).toBeNull();
    expect(stepResult).toBeNull();
    expect(checkpointResult).toBeNull();
    expect(witnessResult).toBeNull();
    expect(getterCalls).toBe(0);
  });

  it('does not dispatch array or step-key admission through poisoned includes', () => {
    const original = Object.getOwnPropertyDescriptor(Array.prototype, 'includes');
    let validWithFalse: ReturnType<typeof parseAgentProcedureV2>;
    let extraWithTrue: ReturnType<typeof parseAgentProcedureV2>;
    try {
      Object.defineProperty(Array.prototype, 'includes', { configurable: true, value: () => false });
      validWithFalse = parseAgentProcedureV2(procedure([step('hide', 'gimpshop.set_layer_properties', { visible: false }, true)]));
      Object.defineProperty(Array.prototype, 'includes', { configurable: true, value: () => true });
      extraWithTrue = parseAgentProcedureV2(procedure([{ ...step('hide', 'gimpshop.set_layer_properties', { visible: false }, true), unsupported: true }]));
    } finally {
      if (original) Object.defineProperty(Array.prototype, 'includes', original);
      else Reflect.deleteProperty(Array.prototype, 'includes');
    }
    expect(validWithFalse).not.toBeNull();
    expect(extraWithTrue).toBeNull();
  });

  it('keeps nonempty role/step admission and digests intact under poisoned Array methods', async () => {
    const methods = ['map', 'filter', 'some', 'find', 'push', 'sort', 'join', 'then', 'toJSON'] as const;
    const originals: (PropertyDescriptor | undefined)[] = [];
    for (let index = 0; index < methods.length; index += 1) originals[index] = Object.getOwnPropertyDescriptor(Array.prototype, methods[index]!);
    const iterator = Object.getOwnPropertyDescriptor(Array.prototype, Symbol.iterator);
    for (let index = 0; index < methods.length; index += 1) Object.defineProperty(Array.prototype, methods[index]!, { configurable: true, value: () => [] });
    Object.defineProperty(Array.prototype, Symbol.iterator, { configurable: true, value: () => ({ next: () => ({ done: true, value: undefined }) }) });
    let digest: Promise<string> | undefined;
    try {
      const parsed = parseAgentProcedureV2(procedure([step('hide', 'gimpshop.set_layer_properties', { visible: false }, true)]));
      expect(parsed).not.toBeNull();
      expect(parsed!.roles.length).toBe(1);
      expect(parsed!.steps.length).toBe(1);
      // canonicalization runs before this async API yields; restore globals
      // immediately instead of holding a prototype mutation across an await.
      digest = digestAgentProcedureV2(parsed!);
    } finally {
      for (let index = 0; index < methods.length; index += 1) { const original = originals[index]; if (original) Object.defineProperty(Array.prototype, methods[index]!, original); else Reflect.deleteProperty(Array.prototype, methods[index]!); }
      if (iterator) Object.defineProperty(Array.prototype, Symbol.iterator, iterator); else delete (Array.prototype as { [Symbol.iterator]?: unknown })[Symbol.iterator];
    }
    await expect(digest).resolves.toMatch(/^[a-f0-9]{64}$/);
  });

  it('normalizes negative zero before producing the frozen canonical IR', async () => {
    const parsed = parseAgentProcedureV2(procedure([step('zero', 'gimpshop.set_layer_properties', { opacityBps: -0 }, true)]));
    expect(parsed).not.toBeNull();
    const opacity = parsed!.steps[0]!.args.opacityBps;
    expect(opacity).toBe(0);
    expect(Object.is(opacity, -0)).toBe(false);
    await expect(digestAgentProcedureV2(parsed!)).resolves.toMatch(/^[a-f0-9]{64}$/);
  });

  it('parses only continuous +1 symbolic receipts and exact review witnesses', async () => {
    const parsed = parseAgentProcedureV2(procedure([step('status', 'gimpshop.get_status', {}), step('hide', 'gimpshop.set_layer_properties', { visible: false }, true)]))!;
    const digest = await digestAgentProcedureV2(parsed);
    const bindingDigest = 'b'.repeat(64), previewDigest = 'c'.repeat(64);
    const checkpoint = { version: 'agent-procedure-v2', procedureDigest: digest, bindingDigest, nextStep: 2, revision: 8, receipts: [{ code: 'executed', tool: 'gimpshop.set_layer_properties', step: 'hide', targetRole: 'base', revisionBefore: 7, revisionAfter: 8, sideEffect: 'mutation' }] };
    const valid = parseAgentProcedureCheckpointV2(checkpoint, parsed, digest, bindingDigest);
    expect(valid).not.toBeNull();
    // The executor stores receipts in an internally detached, frozen array;
    // resumption must accept that exact data-only representation as well as a
    // JSON round-trip's ordinary array.
    const detachedReceipt = Object.freeze(Object.assign(Object.create(null), checkpoint.receipts[0]!));
    const detachedReceipts = [detachedReceipt]; Object.setPrototypeOf(detachedReceipts, null); Object.freeze(detachedReceipts);
    const executorCheckpoint = Object.freeze(Object.assign(Object.create(null), { ...checkpoint, receipts: detachedReceipts }));
    const resumed = parseAgentProcedureCheckpointV2(executorCheckpoint, parsed, digest, bindingDigest);
    const jsonRoundTrip = parseAgentProcedureCheckpointV2(JSON.parse(JSON.stringify(checkpoint)) as unknown, parsed, digest, bindingDigest);
    expect(resumed).toEqual(valid);
    expect(jsonRoundTrip).toEqual(valid);
    const customReceipts = [checkpoint.receipts[0]!]; Object.setPrototypeOf(customReceipts, { marker: true });
    expect(parseAgentProcedureCheckpointV2({ ...checkpoint, receipts: customReceipts }, parsed, digest, bindingDigest)).toBeNull();
    const customRoot = Object.assign(Object.create({ marker: true }), checkpoint);
    expect(parseAgentProcedureCheckpointV2(customRoot, parsed, digest, bindingDigest)).toBeNull();
    const accessorReceipt = Object.create(null) as Record<string, unknown>; Object.assign(accessorReceipt, checkpoint.receipts[0]!); Object.defineProperty(accessorReceipt, 'step', { enumerable: true, get: () => 'hide' });
    expect(parseAgentProcedureCheckpointV2({ ...checkpoint, receipts: [accessorReceipt] }, parsed, digest, bindingDigest)).toBeNull();
    const symbolRoot = Object.assign(Object.create(null), checkpoint); Object.defineProperty(symbolRoot, Symbol('receipt'), { value: true });
    expect(parseAgentProcedureCheckpointV2(symbolRoot, parsed, digest, bindingDigest)).toBeNull();
    expect(parseAgentProcedureReviewWitnessV2({ procedureDigest: digest, bindingDigest, previewDigest, revision: 8, nextStep: 2 }, valid!, previewDigest)).toMatchObject({ previewDigest });
    expect(parseAgentProcedureCheckpointV2({ ...checkpoint, receipts: [{ ...checkpoint.receipts[0], targetRole: 'layer-1' }] }, parsed, digest, bindingDigest)).toBeNull();
    expect(parseAgentProcedureCheckpointV2({ ...checkpoint, receipts: [{ ...checkpoint.receipts[0], revisionAfter: 9 }] }, parsed, digest, bindingDigest)).toBeNull();
    expect(parseAgentProcedureCheckpointV2(checkpoint, parsed, digest, 'd'.repeat(64))).toBeNull();
    expect(parseAgentProcedureReviewWitnessV2({ procedureDigest: digest, bindingDigest, previewDigest, revision: 8, nextStep: 3 }, valid!, previewDigest)).toBeNull();
    const hostile = new Proxy(checkpoint, { getPrototypeOf() { throw new Error('trap'); } });
    expect(() => parseAgentProcedureCheckpointV2(hostile, parsed, digest, bindingDigest)).not.toThrow();
    expect(parseAgentProcedureCheckpointV2(hostile, parsed, digest, bindingDigest)).toBeNull();
    const hostileWitness = new Proxy({ procedureDigest: digest, bindingDigest, previewDigest, revision: 8, nextStep: 2 }, { ownKeys() { throw new Error('trap'); } });
    expect(() => parseAgentProcedureReviewWitnessV2(hostileWitness, valid!, previewDigest)).not.toThrow();
    expect(parseAgentProcedureReviewWitnessV2(hostileWitness, valid!, previewDigest)).toBeNull();
  });

  it('leaves the V1 parser and digest contract available unchanged', async () => {
    const v1 = { version: 'agent-procedure-v1', title: 'Reviewed procedure', steps: [{ id: 'status', title: 'Step status', tool: 'gimpshop.get_status', args: {} }] };
    const parsed = parseAgentProcedureV1(v1);
    expect(parsed).not.toBeNull();
    await expect(digestAgentProcedureV1(parsed!)).resolves.toMatch(/^[a-f0-9]{64}$/);
  });
});
