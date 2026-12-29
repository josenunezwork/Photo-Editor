import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState, pushCommand, type Command } from '@/state/history';

import { executeExactAgentDocumentCommand } from './agentExactStoreCommand';
import { AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE, AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';

function fixture() {
  const layer = createRasterLayer({ id: 'private-layer', name: 'Private layer', width: 20, height: 20 });
  const document = createDocument({ id: 'private-document', name: 'Private document', width: 20, height: 20, layers: [layer], activeLayerId: layer.id });
  document.revision = 4;
  return document;
}
function gate() { return new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'exact-agent-command-test' }); }
function rename(current: ReturnType<typeof fixture>) { return { ...current, name: 'Renamed', layers: [...current.layers] }; }

beforeEach(() => useEditorStore.getState().setDocument(null));

describe('exact agent document command', () => {
  it('commits one exact reversible command and returns an inert frozen receipt', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const outcome = await executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), build: (current) => ({ ok: true, after: rename(current), receipt: { revisionBefore: current.revision, nested: { status: 'ok' } } }) });
    expect(outcome).toEqual({ code: 'committed', receipt: { revisionBefore: 4, nested: { status: 'ok' } } });
    expect(Object.isFrozen(outcome.receipt)).toBe(true); expect(Object.isFrozen(outcome.receipt?.nested)).toBe(true);
    expect(JSON.stringify(outcome)).not.toContain('private-document');
    expect(useEditorStore.getState().document?.name).toBe('Renamed');
    useEditorStore.getState().undo(); expect(useEditorStore.getState().document).toBe(document);
    useEditorStore.getState().redo(); expect(useEditorStore.getState().document?.name).toBe('Renamed');
  });

  it('uses object identity as an ABA fence, including an equal id/revision clone', async () => {
    const document = fixture(); useEditorStore.getState().setDocument({ ...document, layers: [...document.layers] });
    await expect(executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), build: (current) => ({ ok: true, after: rename(current), receipt: {} }) })).resolves.toEqual({ code: 'document-changed' });
  });

  it('accepts real documents with embedded ICC bytes and a float selection mask', async () => {
    const document = fixture();
    document.embeddedColorProfile = new Uint8Array([0, 73, 67, 67]);
    document.selection = createFullSelection(document.width, document.height);
    useEditorStore.getState().setDocument(document);
    await expect(executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), build: (current) => ({ ok: true, after: rename(current), receipt: {} }) })).resolves.toEqual({ code: 'committed', receipt: {} });
  });

  it('rechecks document identity after queueing', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    let release!: () => void; const held = new Promise<void>((resolve) => { release = resolve; }); const queuedGate = gate(); const holder = queuedGate.runExclusive(() => held);
    const pending = executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: queuedGate, build: (current) => ({ ok: true, after: rename(current), receipt: {} }) });
    useEditorStore.getState().setDocument({ ...document, layers: [...document.layers] }); release(); await holder;
    await expect(pending).resolves.toEqual({ code: 'document-changed' });
  });

  it('rejects cancellation before and while queued', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); const immediate = new AbortController(); immediate.abort();
    await expect(executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), signal: immediate.signal, build: (current) => ({ ok: true, after: rename(current), receipt: {} }) })).resolves.toEqual({ code: 'cancelled' });
    let release!: () => void; let acquired!: () => void; const queuedGate = gate(); const holder = queuedGate.runExclusive(() => new Promise<void>((resolve) => { release = resolve; acquired(); })); await new Promise<void>((resolve) => { acquired = resolve; });
    const controller = new AbortController(); const pending = executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: queuedGate, signal: controller.signal, build: (current) => ({ ok: true, after: rename(current), receipt: {} }) }); controller.abort();
    await expect(pending).resolves.toEqual({ code: 'cancelled' }); release(); await holder;
  });

  it('fails closed for throws, mutating builders, async-like plans, and no-op plans', async () => {
    const cases = [
      (_current: ReturnType<typeof fixture>) => { throw new Error('no'); },
      (current: ReturnType<typeof fixture>) => { current.name = 'mutated'; return { ok: true as const, after: rename(current), receipt: {} }; },
      (current: ReturnType<typeof fixture>) => ({ ok: true as const, after: Object.assign(rename(current), { then: () => undefined }), receipt: {} }),
      (current: ReturnType<typeof fixture>) => ({ ok: true as const, after: current, receipt: {} }),
    ];
    for (const build of cases) { const document = fixture(); useEditorStore.getState().setDocument(document); const outcome = await executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), build }); expect(outcome.code).toBe(build === cases[3] ? 'no-op' : 'plan-rejected'); }
  });

  it('detects in-place typed-array mutations by a hostile builder', async () => {
    const document = fixture(); document.embeddedColorProfile = new Uint8Array([1, 2, 3]); document.selection = createFullSelection(document.width, document.height); useEditorStore.getState().setDocument(document);
    const outcome = await executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), build: (current) => { current.embeddedColorProfile![0] = 9; current.selection!.data[0] = 0; return { ok: true, after: rename(current), receipt: {} }; } });
    expect(outcome).toEqual({ code: 'plan-rejected' });
  });

  it('catches any single changed byte of a binary field: start, middle, last byte, word tail and unaligned head', async () => {
    const run = async (makeField: () => Uint8Array, position: number | null, flip: number) => {
      const document = fixture(); document.embeddedColorProfile = makeField(); document.selection = createFullSelection(document.width, document.height);
      useEditorStore.getState().setDocument(document);
      return (await executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), build: current => {
        if (position !== null) current.embeddedColorProfile![position]! ^= flip;
        return { ok: true, after: rename(current), receipt: {} };
      } })).code;
    };
    // 1027 aligned bytes end in a 3-byte tail; 13 bytes at buffer offset 1 have a 3-byte head, two words and a 2-byte tail.
    const aligned = () => new Uint8Array(1027).map((_, index) => index * 7);
    const unaligned = () => new Uint8Array(new ArrayBuffer(16), 1, 13).map((_, index) => index * 11 + 1);
    expect(await run(aligned, null, 0)).toBe('committed');
    expect(await run(unaligned, null, 0)).toBe('committed');
    for (const position of [0, 1, 513, 1023, 1024, 1025, 1026]) for (const flip of [0x01, 0x80]) expect(await run(aligned, position, flip)).toBe('plan-rejected');
    for (let position = 0; position < 13; position += 1) for (let bit = 0; bit < 8; bit += 1) expect(await run(unaligned, position, 1 << bit)).toBe('plan-rejected');
    // Four-lane groups: every byte of fields of 3, 7 and 8 words past the 4-word group boundary (word i feeds lane i mod 4).
    for (const size of [16, 28, 36, 70]) {
      const field = () => new Uint8Array(size).map((_, index) => index * 13 + 5);
      for (let position = 0; position < size; position += 1) expect(await run(field, position, 0x04)).toBe('plan-rejected');
    }
    // The float selection mask: first, middle and last byte.
    for (const byte of [0, 800, 1599]) {
      const document = fixture(); document.selection = createFullSelection(document.width, document.height); useEditorStore.getState().setDocument(document);
      const outcome = await executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), build: current => {
        new Uint8Array(current.selection!.data.buffer)[byte]! ^= 0x01; return { ok: true, after: rename(current), receipt: {} };
      } });
      expect(outcome.code).toBe('plan-rejected');
    }
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it.each([
    ['after the builder, while the proposal is fingerprinted', 'build', 'shared'],
    ['after the builder, in a field only the proposal holds', 'build', 'own'],
    ['at the final check, while the proposal is fingerprinted', 'publication', 'shared'],
    ['at the final check, in a field only the proposal holds', 'publication', 'own'],
  ] as const)('catches an in-place byte edit made %s', async (_name, armAt, field) => {
    const document = fixture(); document.selection = createFullSelection(document.width, document.height); useEditorStore.getState().setDocument(document);
    let armed = false;
    let edits = 0;
    const own = new Uint8Array([1, 2, 3, 4, 5]);
    // A proxy trap is caller code that runs inside the fingerprint walk itself, after the shared selection was visited.
    const trap = new Proxy({}, { ownKeys(target) {
      if (armed) { armed = false; edits += 1; if (field === 'shared') document.selection!.data[7] = 0.5; else own[4] = 9; }
      return Reflect.ownKeys(target);
    } });
    const outcome = await executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(),
      build: current => { if (armAt === 'build') armed = true; return { ok: true, after: { ...rename(current), embeddedColorProfile: own, extra: trap } as typeof current, receipt: {} }; },
      withPublication(action) { if (armAt === 'publication') armed = true; return action(); } });
    expect(edits).toBe(1);
    expect(outcome.code).toBe('plan-rejected');
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it.each([
    ['the stored document (the Undo target)', 'before'],
    ['the proposal (the published document)', 'after'],
  ] as const)('catches a plain-field edit made during the final check to %s', async (_name, target) => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    let armed = false; let edits = 0; let after: ReturnType<typeof fixture> | null = null;
    // The trap is walked after both documents' names, so the edit lands behind the first final walk's read.
    const trap = new Proxy({}, { ownKeys(proxyTarget) {
      if (armed) { armed = false; edits += 1; (target === 'before' ? document : after!).name = 'EDITED'; }
      return Reflect.ownKeys(proxyTarget);
    } });
    const outcome = await executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(),
      build: current => { after = { ...rename(current), extra: trap } as typeof current; return { ok: true, after, receipt: {} }; },
      withPublication(action) { armed = true; return action(); } });
    expect(edits).toBe(1);
    expect(outcome.code).toBe('plan-rejected');
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it.each([null, 1, 2, 3, 4, 5, 6, 7])('refuses a length-tracking field that grows from 8 to 12 bytes during trap visit %s', async growAt => {
    // Trap visits: 1 = the first baseline; 2-3 = the post-build check (stored document, proposal); 4-5 and 6-7 = the
    // final check's two walks. The field is walked before the trap, so each growth lands after that walk read it.
    // Each visit calls ownKeys twice (symbols, then keys).
    const buffer = new (ArrayBuffer as unknown as new (length: number, options: { maxByteLength: number }) => ArrayBuffer & { resize(length: number): void })(8, { maxByteLength: 16 });
    const field = new Uint8Array(buffer); field.set([1, 2, 3, 4, 5, 6, 7, 8]);
    let calls = 0;
    const trap = new Proxy({}, { ownKeys(proxyTarget) { calls += 1; if (growAt !== null && calls === growAt * 2 - 1) buffer.resize(12); return Reflect.ownKeys(proxyTarget); } });
    const document = Object.assign(fixture(), { embeddedColorProfile: field, extra: trap }); useEditorStore.getState().setDocument(document);
    const outcome = await executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(),
      build: current => ({ ok: true, after: rename(current), receipt: {} }) });
    if (growAt === null) expect(calls).toBe(14);
    expect(field.length).toBe(growAt === null ? 8 : 12);
    expect(outcome.code).toBe(growAt === null ? 'committed' : 'plan-rejected');
    if (growAt !== null) expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it.each([
    ['changed document identity', (current: ReturnType<typeof fixture>) => ({ ...rename(current), id: 'other' })],
    ['pre-bumped revision', (current: ReturnType<typeof fixture>) => ({ ...rename(current), revision: current.revision + 1 })],
    ['changed canvas dimensions', (current: ReturnType<typeof fixture>) => ({ ...rename(current), width: current.width + 1 })],
    ['dangling active layer', (current: ReturnType<typeof fixture>) => ({ ...rename(current), activeLayerId: 'missing' })],
    ['cyclic parentage', (current: ReturnType<typeof fixture>) => ({ ...rename(current), layers: current.layers.map((layer) => ({ ...layer, parentId: layer.id })) })],
    ['noncanonical clipping', (current: ReturnType<typeof fixture>) => ({ ...rename(current), layers: current.layers.map((layer) => ({ ...layer, clipToBelow: true })) })],
  ])('rejects malformed %s before store publication', async (_name, afterFor) => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const outcome = await executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), build: (current) => ({ ok: true, after: afterFor(current), receipt: {} }) });
    expect(outcome).toEqual({ code: 'plan-rejected' }); expect(useEditorStore.getState().document).toBe(document); expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('bounds fingerprint structure and binary input before publishing', async () => {
    const deep = fixture(); let cursor: Record<string, unknown> = {}; (deep as unknown as Record<string, unknown>).extra = cursor;
    for (let index = 0; index < 10_001; index += 1) { const next: Record<string, unknown> = {}; cursor.child = next; cursor = next; }
    useEditorStore.getState().setDocument(deep);
    await expect(executeExactAgentDocumentCommand({ expectedDocument: deep, label: 'Agent Rename', gate: gate(), build: (current) => ({ ok: true, after: rename(current), receipt: {} }) })).resolves.toEqual({ code: 'plan-rejected' });
    const bytes = fixture(); bytes.embeddedColorProfile = new Uint8Array(64 * 1024 * 1024 + 1); useEditorStore.getState().setDocument(bytes);
    await expect(executeExactAgentDocumentCommand({ expectedDocument: bytes, label: 'Agent Rename', gate: gate(), build: (current) => ({ ok: true, after: rename(current), receipt: {} }) })).resolves.toEqual({ code: 'plan-rejected' });
  });

  it.each([NaN, Infinity, -1, Number.MAX_SAFE_INTEGER + 1])('refuses an invalid explicit fingerprint ceiling (%s)', async maximumFingerprintBytes => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    let built = false;
    const result = await executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Invalid budget', maximumFingerprintBytes,
      build: current => { built = true; return { ok: true, after: rename(current), receipt: {} }; } });
    expect(result.code).toBe('plan-rejected'); expect(built).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('handles an at-budget binary view without constructing a byte-sized fingerprint string', async () => {
    const document = fixture(); document.embeddedColorProfile = new Uint8Array(16 * 1024 * 1024); useEditorStore.getState().setDocument(document);
    await expect(executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), build: (current) => ({ ok: true, after: rename(current), receipt: {} }) })).resolves.toEqual({ code: 'committed', receipt: {} });
  });

  it('admits a realistic selection mask larger than the former 16 MiB limit', async () => {
    const width = 2049; const layer = createRasterLayer({ id: 'large-selection-layer', name: 'Large selection', width, height: width });
    const document = createDocument({ id: 'large-selection-document', name: 'Large selection', width, height: width, layers: [layer], activeLayerId: layer.id });
    document.selection = createFullSelection(width, width); useEditorStore.getState().setDocument(document);
    await expect(executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), build: (current) => ({ ok: true, after: rename(current), receipt: {} }) })).resolves.toEqual({ code: 'committed', receipt: {} });
  });

  it.each([false, true])('keeps the default ceiling and fingerprints an explicitly budgeted large selection (mutated=%s)', async mutated => {
    const width = 4097;
    const document = createDocument({ name: 'Large selected photo', width, height: width });
    document.selection = createFullSelection(width, width);
    useEditorStore.getState().setDocument(document);
    const execute = (maximumFingerprintBytes?: number) => executeExactAgentDocumentCommand({ expectedDocument: document,
      label: 'Large local change', gate: gate(), maximumFingerprintBytes,
      build: current => ({ ok: true, after: rename(current), receipt: {} }),
      withPublication(action) { if (mutated) document.selection!.data[0] = 0; return action(); },
    });
    expect((await execute()).code).toBe('plan-rejected');
    expect((await execute(64 * 1024 * 1024 + document.selection.data.byteLength)).code).toBe(mutated ? 'plan-rejected' : 'committed');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(mutated ? 0 : 1);
  });

  it('does not overwrite state or history a contract-violating builder publishes', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); const replacement = { ...document, name: 'Intervening', layers: [...document.layers] };
    const outcome = await executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), build: (current) => { useEditorStore.getState().setDocument(replacement); return { ok: true, after: rename(current), receipt: {} }; } });
    expect(outcome).toEqual({ code: 'document-changed' }); expect(useEditorStore.getState().document).toBe(replacement); expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('rejects special receipt keys that could affect downstream object handling', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const receipt = Object.create(null) as Record<string, unknown>; Object.defineProperty(receipt, '__proto__', { enumerable: true, value: { polluted: true } });
    await expect(executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), build: (current) => ({ ok: true, after: rename(current), receipt }) })).resolves.toEqual({ code: 'plan-rejected' });
  });

  it('reports failed vs uncertain publication and never retries or undoes either', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); const original = useEditorStore.getState().commitDocumentChange;
    useEditorStore.setState({ commitDocumentChange: () => { throw new Error('before publish'); } });
    await expect(executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), build: (current) => ({ ok: true, after: rename(current), receipt: {} }) })).resolves.toEqual({ code: 'commit-failed' });
    useEditorStore.setState({ commitDocumentChange: (label, before, after, options) => { original(label, before, after, options); return { documentId: before.id, revision: before.revision + 2 } as never; } });
    await expect(executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), build: (current) => ({ ok: true, after: rename(current), receipt: {} }) })).resolves.toEqual({ code: 'commit-state-uncertain' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1); useEditorStore.setState({ commitDocumentChange: original });
  });

  it('does not accept reentrant or same-label substituted publication', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); const original = useEditorStore.getState().commitDocumentChange;
    useEditorStore.setState({ commitDocumentChange: (label, before, after, options) => { const witness = original(label, before, after, options); const published = useEditorStore.getState().document!; original(label, published, { ...published, name: 'Substituted', layers: [...published.layers] }); return witness; } });
    try { await expect(executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), build: (current) => ({ ok: true, after: rename(current), receipt: {} }) })).resolves.toEqual({ code: 'commit-state-uncertain' }); } finally { useEditorStore.setState({ commitDocumentChange: original }); }
  });

  it('rejects receipts that attempt to return document authority', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    await expect(executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), build: (current) => ({ ok: true, after: rename(current), receipt: { document: current } }) })).resolves.toEqual({ code: 'plan-rejected' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('preserves a declared closed rejection code instead of widening it to plan-rejected', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const outcome = await executeExactAgentDocumentCommand<Record<string, never>, 'target-locked' | 'target-incompatible' | 'invalid-hierarchy' | 'no-op'>({
      expectedDocument: document, label: 'Agent Layer Stack', gate: gate(),
      rejectionCodes: ['target-locked', 'target-incompatible', 'invalid-hierarchy', 'no-op'] as const,
      build: () => ({ ok: false, code: 'target-locked' }),
    });
    expect(outcome).toEqual({ code: 'target-locked' });
  });

  it('honors operation-specific after validation and forwards the isolation token to its only publication', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const token = Object.freeze({}) as never;
    const original = useEditorStore.getState().commitDocumentChange;
    let received: unknown = null;
    useEditorStore.setState({ commitDocumentChange: (label, before, after, options) => {
      received = options?.isolationToken;
      // The opaque token is intentionally not forgeable in this unit fixture;
      // delegate the actual publication without it after observing forwarding.
      return original(label, before, after);
    } });
    try {
      await expect(executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), isolationToken: token, validateAfter: () => false, build: (current) => ({ ok: true, after: rename(current), receipt: {} }) })).resolves.toEqual({ code: 'plan-rejected' });
      expect(received).toBeNull();
      await expect(executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), isolationToken: token, validateAfter: () => true, build: (current) => ({ ok: true, after: rename(current), receipt: {} }) })).resolves.toEqual({ code: 'committed', receipt: {} });
      expect(received).toBe(token);
    } finally { useEditorStore.setState({ commitDocumentChange: original }); }
  });

  it('requires and forwards token-bound resource replay recovery to its one resource publication', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const compensateRedo = () => undefined;
    const compensateUndo = () => undefined;
    const verifyPublishedRedo = () => undefined;
    const verifyPublishedUndo = () => undefined;
    const resourceReplayRecovery = {
      compensateRedo,
      compensateUndo,
      verifyPublishedRedo,
      verifyPublishedUndo,
    } as const;
    const resourceRedo = () => undefined;
    const resourceUndo = () => undefined;
    await expect(executeExactAgentDocumentCommand({
      expectedDocument: document,
      label: 'Agent Resource Rename',
      gate: gate(),
      resourceRedo,
      resourceUndo,
      resourceReplayRecovery,
      build: (current) => ({ ok: true, after: rename(current), receipt: {} }),
    })).resolves.toEqual({ code: 'plan-rejected' });

    const token = useEditorStore.getState().acquireDocumentIsolation(document.id);
    const original = useEditorStore.getState().commitCompletedDocumentResourceCommand;
    let received: unknown = null;
    useEditorStore.setState({
      commitCompletedDocumentResourceCommand: (label, before, after, redo, undo, backupIds, memoryBytes, options) => {
        received = options?.resourceReplayRecovery;
        return original(label, before, after, redo, undo, backupIds, memoryBytes, options);
      },
    });
    try {
      await expect(executeExactAgentDocumentCommand({
        expectedDocument: document,
        label: 'Agent Resource Rename',
        gate: gate(),
        isolationToken: token,
        resourceRedo,
        resourceUndo,
        resourceReplayRecovery,
        build: (current) => ({ ok: true, after: rename(current), receipt: {} }),
      })).resolves.toEqual({ code: 'committed', receipt: {} });
      expect(received).toBe(resourceReplayRecovery);
      const published = useEditorStore.getState().document;
      useEditorStore.getState().releaseDocumentIsolation(token, () => (
        useEditorStore.getState().document === published
      ));
    } finally {
      useEditorStore.setState({ commitCompletedDocumentResourceCommand: original });
    }
  });

  it('uses explicit already-exclusive authority without a nested gate acquisition', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    let entries = 0;
    const nonReentrantGate = { runExclusive: async <T>(work: () => Promise<T> | T) => {
      entries += 1;
      if (entries > 1) throw new Error('nested gate acquisition');
      try { return await work(); } finally { entries -= 1; }
    } };
    const outcome = await nonReentrantGate.runExclusive(() => executeExactAgentDocumentCommand({
      expectedDocument: document, label: 'Agent Rename', gate: nonReentrantGate,
      executionAuthority: AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE,
      build: (current) => ({ ok: true, after: rename(current), receipt: {} }),
    }));
    expect(outcome).toEqual({ code: 'committed', receipt: {} });
  });

  it('commits cleanly when a full History drops a heavy step and keeps a cheap step below it', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    let heavyDisposed = false;
    const cheap: Command = { label: 'Brightness', do: () => {}, undo: () => {} };
    const heavy: Command = {
      label: 'Heavy paint',
      do: () => {},
      undo: () => {},
      dispose: () => { heavyDisposed = true; },
      spill: {
        canSpill: () => false,
        residentMemoryBytes: () => (heavyDisposed ? 0 : 8000),
        needsHydration: () => false,
        beginSpill: async () => false,
        hydrate: async () => false,
      },
    };
    const full = pushCommand(pushCommand(createHistoryState(120, 10000), cheap), heavy);
    useEditorStore.setState({ history: full });
    const outcome = await executeExactAgentDocumentCommand({
      expectedDocument: document,
      label: 'Agent Rename',
      gate: gate(),
      resourceRedo: () => {},
      resourceUndo: () => {},
      resourceMemoryBytes: 4000,
      build: (current) => ({ ok: true, after: rename(current), receipt: { kept: true } }),
    });
    expect(outcome).toEqual({ code: 'committed', receipt: { kept: true } });
    expect(heavyDisposed).toBe(true);
    expect(useEditorStore.getState().document?.name).toBe('Renamed');
    expect(useEditorStore.getState().history.undoStack.map((entry) => entry.label)).toEqual(['Brightness', 'Agent Rename']);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toEqual([cheap]);
  });

  it('notifies the trusted local publication observer before the command resolves', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const events: string[] = [];
    const pending = executeExactAgentDocumentCommand({
      expectedDocument: document, label: 'Agent Rename', gate: gate(),
      onExactPublication: ({ published, historyAfter, historyBefore }) => {
        events.push(useEditorStore.getState().document === published && historyAfter !== historyBefore && historyAfter.undoStack.length === historyBefore.undoStack.length + 1 ? 'published' : 'invalid');
      },
      build: (current) => ({ ok: true as const, after: rename(current), receipt: {} }),
    }).then((outcome) => { events.push(outcome.code); return outcome; });
    await expect(pending).resolves.toEqual({ code: 'committed', receipt: {} });
    expect(events).toEqual(['published', 'committed']);
  });
});

describe('exact publication after injected callback', () => {
  it.each(['stop', 'source-object', 'history', 'source-data', 'after-data'])('rejects final callback %s drift before publishing', async drift => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const history = useEditorStore.getState().history; const after = rename(document);
    const controller = new AbortController(); let built = false;
    const result = await executeExactAgentDocumentCommand({ expectedDocument: document, label: 'Agent Rename', gate: gate(), signal: controller.signal,
      build: () => { built = true; return { ok: true, after, receipt: {} }; },
      assertActive: () => { if (built) {
        if (drift === 'stop') controller.abort();
        if (drift === 'source-object') useEditorStore.setState({ document: { ...document } });
        if (drift === 'history') useEditorStore.setState({ history: { ...history } });
        if (drift === 'source-data') document.name = 'Unexpected source mutation';
        if (drift === 'after-data') after.name = 'Unexpected output mutation';
      } return true; },
    });
    expect(result.code).not.toBe('committed'); expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});

describe('one-shot final publication transaction boundary', () => {
  const options = () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    return { expectedDocument: document, label: 'Context Keep', gate: gate(),
      build: (current: typeof document) => ({ ok: true as const, after: rename(current), receipt: { checked: true } }) };
  };
  it('ignores wrapper verdicts and closes an action that was never invoked', async () => {
    const o = options(); let delayed: (() => unknown) | null = null;
    const result = await executeExactAgentDocumentCommand({ ...o, withPublication(action) { delayed = action; return { code: 'committed' }; } });
    expect(result.code).toBe('commit-failed');
    expect((delayed as unknown as () => unknown)()).toEqual({ code: 'commit-failed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
  it('preserves the exact native outcome after a late transaction rejection', async () => {
    const o = options(); let publications = 0;
    const result = await executeExactAgentDocumentCommand({ ...o, onExactPublication: () => { publications++; },
      async withPublication(action) { expect(action().code).toBe('committed'); throw new Error('IDB transaction aborted after native action'); } });
    expect(result).toEqual({ code: 'committed', receipt: { checked: true } }); expect(publications).toBe(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });
  it('rejects repeated action calls without another history command', async () => {
    const o = options(); const results: string[] = [];
    const result = await executeExactAgentDocumentCommand({ ...o, withPublication(action) { results.push(action().code, action().code); } });
    expect(results).toEqual(['committed', 'commit-failed']); expect(result.code).toBe('committed');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });
  it('marks entry before calling a potentially reentrant final predicate', async () => {
    const o = options(); let action: (() => unknown) | null = null;
    const result = await executeExactAgentDocumentCommand({ ...o, assertActive: () => { action?.(); return true; },
      withPublication(publish) { action = publish; return publish(); } });
    expect(result.code).toBe('commit-failed'); expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
  it('holds the execution gate across asynchronous context validation', async () => {
    const o = options(); let resume!: () => void; let entered!: () => void;
    const ready = new Promise<void>(resolve => { entered = resolve; }); const held = new Promise<void>(resolve => { resume = resolve; });
    const order: string[] = [];
    const pending = executeExactAgentDocumentCommand({ ...o, async withPublication(action) { order.push('context'); entered(); await held; order.push(action().code); } });
    await ready;
    const queued = o.gate.runExclusive(() => { order.push('next'); });
    expect(order).toEqual(['context']); resume();
    expect((await pending).code).toBe('committed'); await queued; expect(order).toEqual(['context', 'committed', 'next']);
  });
  it.each(['signal', 'document', 'history', 'before-alias', 'after-alias'] as const)('rechecks %s inside the final synchronous action', async change => {
    const o = options(); const controller = new AbortController(); let after: ReturnType<typeof fixture> | null = null;
    const outcome = await executeExactAgentDocumentCommand({ ...o, signal: controller.signal,
      build(current) { after = rename(current); return { ok: true, after, receipt: { checked: true } }; },
      async withPublication(action) {
        await Promise.resolve();
        if (change === 'signal') controller.abort();
        else if (change === 'document') useEditorStore.setState({ document: { ...o.expectedDocument } });
        else if (change === 'history') useEditorStore.setState({ history: { ...useEditorStore.getState().history } });
        else if (change === 'before-alias') o.expectedDocument.name = 'Mutated';
        else after!.name = 'Mutated';
        return action();
      } });
    expect(outcome.code).toBe(change === 'signal' ? 'cancelled' : change.endsWith('alias') ? 'plan-rejected' : 'document-changed');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
  it('refuses an action a synchronous wrapper queued in a microtask instead of running', async () => {
    const o = options(); let publications = 0; let late: unknown = null; let ran = false;
    const outcome = await executeExactAgentDocumentCommand({ ...o, onExactPublication: () => { publications++; },
      withPublication(action) { queueMicrotask(() => { ran = true; late = action(); }); return undefined; } });
    // The wrapper's transaction has already returned, so the queued action is refused before any write.
    expect(ran).toBe(true); expect(late).toEqual({ code: 'commit-failed' });
    expect(outcome.code).toBe('commit-failed'); expect(publications).toBe(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document).toBe(o.expectedDocument);
  });
  it('still publishes for a wrapper that awaits before running the action', async () => {
    const o = options(); let publications = 0;
    const outcome = await executeExactAgentDocumentCommand({ ...o, onExactPublication: () => { publications++; },
      async withPublication(action) { await Promise.resolve(); return action(); } });
    expect(outcome).toEqual({ code: 'committed', receipt: { checked: true } }); expect(publications).toBe(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });
  it('closes a saved action after a wrapper throws before publication', async () => {
    const o = options(); let delayed: (() => unknown) | null = null;
    const outcome = await executeExactAgentDocumentCommand({ ...o, withPublication(action) { delayed = action; throw new Error('Context unavailable'); } });
    expect(outcome.code).toBe('commit-failed'); expect((delayed as unknown as () => unknown)()).toEqual({ code: 'commit-failed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});

describe('binary field fingerprint resists single-lane inversion', () => {
  const modInv32 = (a: number): number => { let x = 1; for (let i = 0; i < 5; i += 1) x = Math.imul(x, (2 - Math.imul(a, x)) | 0); return x >>> 0; };
  const rotr = (v: number, r: number): number => (v >>> r) | (v << (32 - r));
  const firstLaneStep = (lane: number, input: number): number => {
    let k = Math.imul(input, 0xcc9e2d51); k = Math.imul((k << 15) | (k >>> 17), 0x1b873593);
    lane ^= k; lane = (lane << 13) | (lane >>> 19);
    return (Math.imul(lane, 5) + 0xe6546b64) | 0;
  };
  const invertFirstLaneInput = (laneIn: number, laneOut: number): number => {
    const afterRot = Math.imul((laneOut - 0xe6546b64) | 0, modInv32(5));
    const k = rotr(afterRot, 13) ^ laneIn;
    return Math.imul(rotr(Math.imul(k, modInv32(0x1b873593)), 15), modInv32(0xcc9e2d51)) >>> 0;
  };

  it('rejects a two-word in-place mutation that keeps one 32-bit lane unchanged', async () => {
    const document = fixture();
    document.selection = createFullSelection(document.width, document.height);
    useEditorStore.getState().setDocument(document);
    const outcome = await executeExactAgentDocumentCommand({
      expectedDocument: document, label: 'Agent Rename', gate: gate(),
      build: current => {
        const view = current.selection!.data;
        const words = new Uint32Array(view.buffer, view.byteOffset, view.byteLength >>> 2);
        const seed = 0x85ebca77 | 0;
        const target = firstLaneStep(firstLaneStep(seed, words[2]!), words[6]!);
        words[2] = 0;
        words[6] = invertFirstLaneInput(firstLaneStep(seed, 0), target);
        return { ok: true, after: rename(current), receipt: {} };
      },
    });
    expect(outcome.code).toBe('plan-rejected');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
