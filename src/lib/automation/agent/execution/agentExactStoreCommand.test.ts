import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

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
