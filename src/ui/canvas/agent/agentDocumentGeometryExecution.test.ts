import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { AgentDocumentGeometryV1 } from '@/lib/automation/agent/recipe/agentRecipeActions';

const mocks = vi.hoisted(() => ({
  execute: vi.fn(async (_request: unknown, _options: unknown) => ({ code: 'committed' as const })),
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
    caps: { maxTextureSize: 4096 },
  } as unknown as Compositor;
}

afterEach(() => {
  mocks.execute.mockClear();
  useEditorStore.setState({ document: null, resourceBridge: null });
});

describe('Canvas Agent document geometry first-use preparation', () => {
  it('rejects a malformed request before loading or entering the mutation coordinator', async () => {
    const document = createDocument({ id: 'malformed', name: 'Malformed', width: 2, height: 1 });
    const prepare = vi.fn(async () => undefined);
    const renderer = runtime(prepare);
    useEditorStore.setState({ document, resourceBridge: {} as LayerResourceBridge });

    const outcome = await executeCanvasAgentDocumentGeometry(
      { operation: 'flip-horizontal', extra: true } as unknown as AgentDocumentGeometryV1,
      { expectedDocument: document, expectedRevision: document.revision },
      { currentRuntime: () => renderer, editSessionIsIdle: () => true, renderPrecision: 'float16' },
    );

    expect(outcome).toEqual({ code: 'target-incompatible' });
    expect(prepare).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });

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

  it('retains the parsed request and captured invocation fields across deferred preparation', async () => {
    const document = createDocument({ id: 'captured-invocation', name: 'Captured invocation', width: 2, height: 1 });
    const replacementDocument = createDocument({ id: 'replacement', name: 'Replacement', width: 4, height: 3 });
    const bridge = {} as LayerResourceBridge;
    const ready = deferred();
    const renderer = runtime(() => ready.promise);
    const replacementRenderer = runtime(async () => undefined);
    const originalSignal = new AbortController();
    const replacementSignal = new AbortController();
    replacementSignal.abort();
    const originalAssertActive = vi.fn(() => true);
    const originalSuccessor = vi.fn();
    const request: { operation: 'flip-horizontal' | 'flip-vertical' } = { operation: 'flip-horizontal' };
    const options = {
      expectedDocument: document,
      expectedRevision: document.revision,
      signal: originalSignal.signal as AbortSignal | undefined,
      assertActive: originalAssertActive as (() => boolean) | undefined,
      onCheckedDocumentSuccessor: originalSuccessor as ((successor: typeof document) => void) | undefined,
    };
    const host: {
      currentRuntime: () => Compositor | null;
      editSessionIsIdle: () => boolean;
      renderPrecision: 'float16' | 'uint8' | null;
    } = {
      currentRuntime: () => renderer,
      editSessionIsIdle: () => true,
      renderPrecision: 'float16',
    };
    useEditorStore.setState({ document, resourceBridge: bridge });

    const pending = executeCanvasAgentDocumentGeometry(request, options, host);
    request.operation = 'flip-vertical';
    options.expectedDocument = replacementDocument;
    options.expectedRevision = replacementDocument.revision;
    options.signal = replacementSignal.signal;
    options.assertActive = () => false;
    options.onCheckedDocumentSuccessor = vi.fn();
    host.currentRuntime = () => replacementRenderer;
    host.editSessionIsIdle = () => false;
    host.renderPrecision = null;
    ready.resolve();

    await expect(pending).resolves.toEqual({ code: 'committed' });
    expect(mocks.execute).toHaveBeenCalledOnce();
    const [forwardedRequest, forwardedOptionsInput] = mocks.execute.mock.calls[0]!;
    const forwardedOptions = forwardedOptionsInput as {
      expectedDocument: typeof document;
      expectedRevision: number;
      signal?: AbortSignal;
      assertActive?: () => boolean;
      onCheckedDocumentSuccessor?: (successor: typeof document) => void;
      adapter: {
        currentRuntime: () => Compositor | null;
        editSessionIsIdle: () => boolean;
        admitWorkingSet: (bytes: number) => boolean;
      };
    };
    expect(forwardedRequest).toEqual({ operation: 'flip-horizontal' });
    expect(forwardedRequest).not.toBe(request);
    expect(Object.isFrozen(forwardedRequest)).toBe(true);
    expect(forwardedOptions.expectedDocument).toBe(document);
    expect(forwardedOptions.expectedRevision).toBe(document.revision);
    expect(forwardedOptions.signal).toBe(originalSignal.signal);
    expect(forwardedOptions.assertActive).toBe(originalAssertActive);
    expect(forwardedOptions.onCheckedDocumentSuccessor).toBe(originalSuccessor);
    expect(forwardedOptions.adapter.currentRuntime()).toBe(renderer);
    expect(forwardedOptions.adapter.editSessionIsIdle()).toBe(true);
    expect(forwardedOptions.adapter.admitWorkingSet(0)).toBe(true);
  });
});
