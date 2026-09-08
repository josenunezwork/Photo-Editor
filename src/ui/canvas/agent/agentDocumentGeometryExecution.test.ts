import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

const mocks = vi.hoisted(() => ({
  execute: vi.fn(async () => ({ code: 'committed' as const })),
}));

vi.mock('@/lib/automation/agent/execution/agentExactDocumentGeometryCommand', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/automation/agent/execution/agentExactDocumentGeometryCommand')>(),
  executeAgentDocumentGeometryCommand: mocks.execute,
}));

import { executeCanvasAgentDocumentGeometry } from './agentDocumentGeometryExecution';

function deferred(): Readonly<{ promise: Promise<void>; resolve: () => void }> {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => { resolve = settle; });
  return { promise, resolve };
}

function runtime(prepare: () => Promise<void>, contextLost = () => false): Compositor {
  return {
    prepareAgentDocumentGeometryResources: prepare,
    isContextLost: contextLost,
  } as unknown as Compositor;
}

afterEach(() => {
  mocks.execute.mockClear();
  useEditorStore.setState({ document: null, resourceBridge: null });
});

describe('Canvas Agent document geometry first-use preparation', () => {
  it('fails a rejected preparation before entering the exact mutation coordinator', async () => {
    const document = createDocument({ id: 'prepare-failure', name: 'Prepare failure', width: 2, height: 1 });
    const bridge = {} as LayerResourceBridge;
    const renderer = runtime(() => Promise.reject(new Error('Injected import failure.')));
    useEditorStore.setState({ document, resourceBridge: bridge });

    const outcome = await executeCanvasAgentDocumentGeometry({ operation: 'flip-horizontal' }, {
      expectedDocument: document,
      expectedRevision: document.revision,
    }, {
      currentRuntime: () => renderer,
      editSessionIsIdle: () => true,
      renderPrecision: 'float16',
    });

    expect(outcome).toEqual({ code: 'capability-unavailable' });
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('rechecks document, runtime, bridge, health, and abort currentness after preparation', async () => {
    const document = createDocument({ id: 'prepare-currentness', name: 'Prepare currentness', width: 2, height: 1 });
    const originalBridge = {} as LayerResourceBridge;

    for (const drift of ['document', 'runtime', 'bridge', 'health', 'abort'] as const) {
      const ready = deferred();
      let lost = false;
      const originalRuntime = runtime(() => ready.promise, () => lost);
      let currentRuntime = originalRuntime;
      const controller = new AbortController();
      useEditorStore.setState({ document, resourceBridge: originalBridge });

      const pending = executeCanvasAgentDocumentGeometry({ operation: 'flip-horizontal' }, {
        expectedDocument: document,
        expectedRevision: document.revision,
        signal: controller.signal,
      }, {
        currentRuntime: () => currentRuntime,
        editSessionIsIdle: () => true,
        renderPrecision: 'float16',
      });

      if (drift === 'document') useEditorStore.setState({ document: { ...document } });
      if (drift === 'runtime') currentRuntime = runtime(async () => undefined);
      if (drift === 'bridge') useEditorStore.setState({ resourceBridge: {} as LayerResourceBridge });
      if (drift === 'health') lost = true;
      if (drift === 'abort') controller.abort();
      ready.resolve();

      const outcome = await pending;
      expect(outcome.code).toBe(drift === 'document' ? 'document-changed' : drift === 'abort' ? 'aborted' : 'capability-unavailable');
      expect(mocks.execute).not.toHaveBeenCalled();
    }
  });

  it('enters the exact coordinator only after the same prepared renderer remains current', async () => {
    const document = createDocument({ id: 'prepared', name: 'Prepared', width: 2, height: 1 });
    const bridge = {} as LayerResourceBridge;
    const prepare = vi.fn(async () => undefined);
    const renderer = runtime(prepare);
    useEditorStore.setState({ document, resourceBridge: bridge });

    const outcome = await executeCanvasAgentDocumentGeometry({ operation: 'flip-horizontal' }, {
      expectedDocument: document,
      expectedRevision: document.revision,
    }, {
      currentRuntime: () => renderer,
      editSessionIsIdle: () => true,
      renderPrecision: 'float16',
    });

    expect(prepare).toHaveBeenCalledOnce();
    expect(mocks.execute).toHaveBeenCalledOnce();
    expect(outcome).toEqual({ code: 'committed' });
  });
});
