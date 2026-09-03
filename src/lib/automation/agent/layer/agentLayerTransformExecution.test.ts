import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { executeAgentLayerTransformV1 } from './agentLayerTransformExecution';

function fixture() {
  const layer = createRasterLayer({ id: 'private-layer-id', name: 'Private layer', width: 20, height: 10, offset: { x: 7, y: 9 } });
  const document = createDocument({ id: 'private-document-id', name: 'Private document', width: 100, height: 50, layers: [layer], activeLayerId: layer.id });
  document.revision = 7;
  return document;
}
function binding(document = fixture()) { return { documentId: document.id, revision: document.revision, handle: 'layer-1' }; }
const gate = () => new AutomationExecutionGate({ fallbackMode: 'test-fifo' });

beforeEach(() => useEditorStore.getState().setDocument(null));

describe('agent layer transform execution', () => {
  it('commits exactly one reversible active-layer transform under the lock with a provider-safe receipt', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const outcome = await executeAgentLayerTransformV1(binding(document), { layer: 'layer-1', operation: 'set-position', x: 20, y: -4 }, document, gate());
    expect(outcome).toEqual({ code: 'committed', receipt: { revisionBefore: 7, revisionAfter: 8, operation: 'set-position' } });
    expect(JSON.stringify(outcome)).not.toContain('private-layer-id');
    expect(JSON.stringify(outcome)).not.toContain('private-document-id');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().document?.layers[0]?.offset).toEqual({ x: 20, y: -4 });
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers[0]?.offset).toEqual({ x: 7, y: 9 });
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers[0]?.offset).toEqual({ x: 20, y: -4 });
  });

  it('fails closed for stale/ABA documents, locked layers, invalid arguments, and no-ops', async () => {
    const observed = fixture();
    useEditorStore.getState().setDocument({ ...observed, layers: [...observed.layers] });
    expect(await executeAgentLayerTransformV1(binding(observed), { layer: 'layer-1', operation: 'center', target: 'canvas' }, observed, gate())).toEqual({ code: 'document-changed' });

    const document = fixture();
    document.layers[0] = { ...document.layers[0]!, locked: true };
    useEditorStore.getState().setDocument(document);
    expect(await executeAgentLayerTransformV1(binding(document), { layer: 'layer-1', operation: 'center', target: 'canvas' }, undefined, gate())).toEqual({ code: 'handle-invalid' });
    expect(await executeAgentLayerTransformV1(binding(document), { layer: 'layer-1', operation: 'flip', axis: 'horizontal' }, undefined, gate())).toEqual({ code: 'invalid-transform' });

    const clean = fixture();
    clean.layers[0] = { ...clean.layers[0]!, offset: { x: 0, y: 0 } };
    useEditorStore.getState().setDocument(clean);
    expect(await executeAgentLayerTransformV1(binding(clean), { layer: 'layer-1', operation: 'set-position', x: 0, y: 0 }, undefined, gate())).toEqual({ code: 'no-op' });
  });

  it('does not mutate when cancelled immediately or after waiting behind the execution lock', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const immediate = new AbortController();
    immediate.abort();
    expect(await executeAgentLayerTransformV1(
      binding(document), { layer: 'layer-1', operation: 'set-position', x: 20, y: -4 }, document, gate(), { signal: immediate.signal },
    )).toEqual({ code: 'cancelled' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const queuedGate = gate();
    const holder = queuedGate.runExclusive(async () => { await held; });
    const queued = new AbortController();
    const pending = executeAgentLayerTransformV1(
      binding(document), { layer: 'layer-1', operation: 'set-position', x: 20, y: -4 }, document, queuedGate, { signal: queued.signal },
    );
    queued.abort();
    // A queued abort must settle without relying on the current lock holder to
    // release: Stop is responsive even when a different automation task stalls.
    expect(await pending).toEqual({ code: 'cancelled' });
    release?.();
    await holder;
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document).toBe(document);
  });

  it('requires the opaque binding to be the actual current active handle', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    expect(await executeAgentLayerTransformV1(
      { documentId: document.id, revision: document.revision, handle: 'layer-2' },
      { layer: 'layer-1', operation: 'set-position', x: 20, y: -4 }, document, gate(),
    )).toEqual({ code: 'handle-invalid' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('rejects a wrong witness even if a store method reports a successful-looking commit', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const original = useEditorStore.getState().commitDocumentChange;
    useEditorStore.setState({
      commitDocumentChange: (label, before, after, options) => {
        original(label, before, after, options);
        return { documentId: before.id, revision: before.revision + 2 };
      },
    });
    try {
      expect(await executeAgentLayerTransformV1(
        binding(document), { layer: 'layer-1', operation: 'set-position', x: 20, y: -4 }, document, gate(),
      )).toEqual({ code: 'commit-state-uncertain' });
    } finally {
      useEditorStore.setState({ commitDocumentChange: original });
    }
  });

  it('rejects reentrant history/document publication after its own command', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const original = useEditorStore.getState().commitDocumentChange;
    useEditorStore.setState({
      commitDocumentChange: (label, before, after, options) => {
        const witness = original(label, before, after, options);
        const published = useEditorStore.getState().document!;
        original('Interloper', published, { ...published, layers: [...published.layers] });
        return witness;
      },
    });
    try {
      expect(await executeAgentLayerTransformV1(
        binding(document), { layer: 'layer-1', operation: 'set-position', x: 20, y: -4 }, document, gate(),
      )).toEqual({ code: 'commit-state-uncertain' });
    } finally {
      useEditorStore.setState({ commitDocumentChange: original });
    }
  });

  it('accepts only a retained-suffix history transition when an oldest prefix is trimmed', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const original = useEditorStore.getState().commitDocumentChange;
    original('Existing one', document, { ...document, layers: [...document.layers] });
    const first = useEditorStore.getState().document!;
    const second = { ...first, layers: [...first.layers] };
    original('Existing two', first, second);
    const observed = useEditorStore.getState().document!;
    useEditorStore.setState({
      commitDocumentChange: (label, before, after, options) => {
        const witness = original(label, before, after, options);
        useEditorStore.setState((state) => ({
          history: { ...state.history, undoStack: state.history.undoStack.slice(1) },
        }));
        return witness;
      },
    });
    try {
      expect(await executeAgentLayerTransformV1(
        binding(observed), { layer: 'layer-1', operation: 'set-position', x: 20, y: -4 }, observed, gate(),
      )).toEqual({ code: 'committed', receipt: { revisionBefore: 9, revisionAfter: 10, operation: 'set-position' } });
    } finally {
      useEditorStore.setState({ commitDocumentChange: original });
    }
  });

  it('stops for fresh review when the real store publishes then returns null', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const original = useEditorStore.getState().commitDocumentChange;
    useEditorStore.setState({
      commitDocumentChange: (label, before, after, options) => {
        original(label, before, after, options);
        return null;
      },
    });
    try {
      expect(await executeAgentLayerTransformV1(
        binding(document), { layer: 'layer-1', operation: 'set-position', x: 20, y: -4 }, document, gate(),
      )).toEqual({ code: 'commit-state-uncertain' });
      expect(useEditorStore.getState().document).not.toBe(document);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    } finally {
      useEditorStore.setState({ commitDocumentChange: original });
    }
  });

  it('stops for fresh review when the real store publishes then throws', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const original = useEditorStore.getState().commitDocumentChange;
    useEditorStore.setState({
      commitDocumentChange: (label, before, after, options) => {
        original(label, before, after, options);
        throw new Error('after publication');
      },
    });
    try {
      expect(await executeAgentLayerTransformV1(
        binding(document), { layer: 'layer-1', operation: 'set-position', x: 20, y: -4 }, document, gate(),
      )).toEqual({ code: 'commit-state-uncertain' });
      expect(useEditorStore.getState().document).not.toBe(document);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    } finally {
      useEditorStore.setState({ commitDocumentChange: original });
    }
  });
});
