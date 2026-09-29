import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { AutomationRuntime } from '@/lib/automation/recipe/runtime';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import {
  executeAgentLocalToolV1,
  type ExecuteAgentLocalToolInputV1,
} from './agentLocalToolExecution';

function fixture() {
  const layer = createRasterLayer({
    id: 'private-layer',
    name: 'Photo',
    width: 20,
    height: 20,
  });
  const document = createDocument({
    id: 'private-document',
    name: 'Photo',
    width: 20,
    height: 20,
    layers: [layer],
  });
  document.revision = 4;
  return document;
}

function status(document: ReturnType<typeof fixture>): AutomationEditorStatus {
  return {
    activeLayer: {
      blendMode: 'normal',
      effectCount: 0,
      hasMask: false,
      id: document.layers[0]!.id,
      locked: false,
      name: 'Photo',
      opacity: 1,
      parentId: null,
      styleCount: 0,
      type: 'raster',
      visible: true,
    },
    activeTool: 'move',
    automationExecution: { available: true, mode: 'test-fifo' },
    canRunRecipes: true,
    colors: { background: '#fff', foreground: '#000' },
    document: {
      dpi: document.dpi,
      height: 20,
      id: document.id,
      name: document.name,
      revision: document.revision,
      width: 20,
    },
    effectComparison: {
      active: false,
      enabled: false,
      peek: false,
      split: 0.5,
    },
    experienceMode: 'essentials',
    hasDocument: true,
    guides: { count: 0, snapping: false, visible: false },
    history: { redoCount: 0, undoCount: 0 },
    memory: { bytes: 0, label: '0 B' },
    recipes: { builtIn: 0, custom: 0, total: 0 },
    saveStatus: 'Saved',
    selection: null,
    structure: {
      effectCount: 0,
      groupCount: 0,
      hiddenLayerCount: 0,
      layerCount: 1,
      lockedLayerCount: 0,
      maskCount: 0,
      statusText: '1 layer',
      styleCount: 0,
      visibleLayerCount: 1,
    },
    viewport: { panX: 0, panY: 0, zoom: 1 },
  };
}

function input(
  document: ReturnType<typeof fixture>,
  overrides: Partial<ExecuteAgentLocalToolInputV1> = {},
): ExecuteAgentLocalToolInputV1 {
  const currentStatus = status(document);
  return {
    actionDigest: 'a'.repeat(64),
    actions: null,
    args: {},
    assertActive: () => true,
    getStatus: () => currentStatus,
    observedDocument: document,
    observedStatus: currentStatus,
    observation: {
      commandCatalogGeneration: 'catalog',
      localBinding: {
        documentId: document.id,
        height: 20,
        revision: document.revision,
        width: 20,
      },
      observationDigest: 'observation',
      summary: {
        activeLayer: null,
        document: { height: 20, revision: document.revision, width: 20 },
        selection: null,
        structure: { groupCount: 0, layerCount: 1, visibleLayerCount: 1 },
      },
    },
    runtime: {} as ExecuteAgentLocalToolInputV1['runtime'],
    signal: new AbortController().signal,
    tool: 'gimpshop.get_status',
    ...overrides,
  };
}

function graphInput(document: ReturnType<typeof fixture>) {
  return {
    documentGraph: { activeHandle: 'layer-1' },
    localBinding: {
      documentId: document.id,
      height: 20,
      revision: document.revision,
      width: 20,
    },
  } as never;
}

function commitStoreChange(label: string, mutate: (document: ReturnType<typeof fixture>) => ReturnType<typeof fixture>) {
  const before = useEditorStore.getState().document!;
  const after = mutate(before);
  useEditorStore.getState().commitDocumentChange(label, before, after);
}

function runtimeForRecipe(): AutomationRuntime {
  return {
    actions: {
      adaptiveEqualize: async (options) => {
        const before = useEditorStore.getState().document!;
        commitStoreChange('Adaptive equalize', (document) => ({ ...document, layers: [...document.layers] }));
        options?.onCheckedDocumentSuccessor?.(useEditorStore.getState().document!);
        return {
          documentRevisionBefore: before.revision,
          documentRevisionAfter: before.revision + 1,
          historyLabel: 'Adaptive equalize',
          sideEffect: 'document' as const,
          status: 'applied' as const,
        };
      },
      exportComposite: async () => undefined,
      fitToWindow: () => undefined,
      resizeCanvas: () => undefined,
    },
    editor: {
      addTextLayer: () => undefined,
      applyLayerStylePreset: () => undefined,
      applyLookPreset: () => undefined,
      applyTextStylePreset: () => undefined,
      getDocumentName: () => useEditorStore.getState().document?.name ?? null,
      getDocumentWitness: () => {
        const document = useEditorStore.getState().document;
        return document ? { documentId: document.id, revision: document.revision } : null;
      },
      hasDocument: () => useEditorStore.getState().document !== null,
      setBackgroundColor: () => undefined,
      setForegroundColor: () => undefined,
    },
  };
}

function textResourceBridge(): LayerResourceBridge {
  return {
    installLayerPixelsChecked: () => true,
  } as unknown as LayerResourceBridge;
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setResourceBridge(null);
});

describe('agent local tool execution', () => {
  it('keeps the dispatch closed and rejects a malformed photo action before runtime access', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    await expect(
      executeAgentLocalToolV1(
        input(document, {
          tool: 'gimpshop.validate_recipe',
          args: { steps: [] },
        }),
      ),
    ).resolves.toMatchObject({
      kind: 'rejected',
      code: 'invalid-local-recipe',
      revision: 4,
    });
  });

  it('distinguishes a local read from an exact committed edit and captures its opaque checkpoint', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    await expect(executeAgentLocalToolV1(input(document))).resolves.toEqual({
      kind: 'read',
      revision: 4,
    });
    await expect(
      executeAgentLocalToolV1(
        input(document, {
          tool: 'gimpshop.set_layer_properties',
          args: { layer: 'layer-1', visible: false },
        }),
      ),
    ).resolves.toMatchObject({
      kind: 'committed',
      revisionBefore: 4,
      revisionAfter: 5,
      priorCheckpointConsumed: false,
      rendererAvailable: true,
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('publishes the exact successor once after a checked mutation and never for a read or rejection', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const successors: ReturnType<typeof fixture>[] = [];
    await expect(executeAgentLocalToolV1(input(document, {
      onCheckedDocumentSuccessor: (successor) => successors.push(successor),
      tool: 'gimpshop.set_layer_properties',
      args: { layer: 'layer-1', visible: false },
    }))).resolves.toMatchObject({ kind: 'committed' });
    expect(successors).toEqual([useEditorStore.getState().document]);
    const published = successors[0]!;
    await executeAgentLocalToolV1(input(published, {
      onCheckedDocumentSuccessor: (successor) => successors.push(successor),
      tool: 'gimpshop.get_status',
    }));
    await executeAgentLocalToolV1(input(published, {
      onCheckedDocumentSuccessor: (successor) => successors.push(successor),
      tool: 'gimpshop.set_layer_properties',
      args: { layer: 'layer-1', visible: false },
    }));
    expect(successors).toEqual([published]);
  });

  it.each([
    { action: 'add-layer', name: 'Authored layer' },
    { action: 'add-adjustment-layer', op: 'brightness-contrast' },
  ])('identifies the exact $action publication before yielding and rejects a later replacement', async (args) => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const successors: ReturnType<typeof fixture>[] = [];
    let captured: ReturnType<typeof fixture> | null = null;
    let notifiedBeforeYield = false;
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (captured || state.document === document || !state.document) return;
      captured = state.document;
      queueMicrotask(() => {
        notifiedBeforeYield = successors[0] === captured;
        // Same ID/revision still cannot substitute for the committed object.
        useEditorStore.setState({ document: { ...state.document! } });
      });
    });
    try {
      const result = await executeAgentLocalToolV1(input(document, {
        tool: 'gimpshop.manage_layer_stack', args,
        onCheckedDocumentSuccessor: (successor) => successors.push(successor),
      }));
      expect(notifiedBeforeYield).toBe(true);
      expect(successors).toHaveLength(1);
      expect(successors[0]).toBe(captured);
      expect(successors[0]).not.toBe(useEditorStore.getState().document);
      expect(result.kind).not.toBe('committed');
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    } finally { unsubscribe(); }
  });

  it('classifies two native edits during one authoring action as reentrant mutation', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const successors: ReturnType<typeof fixture>[] = [];
    const nativeAuthoring = useEditorStore.getState().addAdjustmentLayer;
    const authoring = vi.spyOn(useEditorStore.getState(), 'addAdjustmentLayer').mockImplementation((op) => {
      nativeAuthoring(op);
      // Both native commands finish before the one action returns to its
      // executor. The two revisions cannot be accepted as one checked edit.
      const state = useEditorStore.getState();
      state.setLayerOpacity(state.document!.activeLayerId!, 0.42);
    });
    try {
      const result = await executeAgentLocalToolV1(input(document, {
        tool: 'gimpshop.manage_layer_stack',
        args: { action: 'add-adjustment-layer', op: 'brightness-contrast' },
        onCheckedDocumentSuccessor: (successor) => successors.push(successor),
      }));
      expect(result).toEqual({ kind: 'attention-required', code: 'reentrant-revision-change', revisionBefore: 4, revisionAfter: 6 });
      expect(successors).toEqual([]);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(2);
    } finally { authoring.mockRestore(); }
  });

  it.each([
    ['target-locked', (document: ReturnType<typeof fixture>) => { document.layers[0] = { ...document.layers[0]!, locked: true }; return { action: 'rename', layer: 'layer-1', name: 'Changed' }; }],
    ['target-incompatible', () => ({ action: 'set-mask-enabled', layer: 'layer-1', maskEnabled: true })],
    ['invalid-hierarchy', () => ({ action: 'set-clipping', layer: 'layer-1', clipToBelow: true })],
    ['no-op', () => ({ action: 'rename', layer: 'layer-1', name: 'Photo' })],
  ] as const)('preserves the closed layer-stack rejection code for %s', async (expected, makeArgs) => {
    const document = fixture();
    const args = makeArgs(document);
    useEditorStore.getState().setDocument(document);
    await expect(executeAgentLocalToolV1(input(document, {
      tool: 'gimpshop.manage_layer_stack', args, observation: { ...input(document).observation, documentGraph: { activeHandle: 'layer-1' } } as ExecuteAgentLocalToolInputV1['observation'],
    }))).resolves.toEqual({ kind: 'failed', code: expected, revision: 4 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('fails closed before dispatch when cancelled or the observed document is stale', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const controller = new AbortController();
    controller.abort();
    await expect(
      executeAgentLocalToolV1(input(document, { signal: controller.signal })),
    ).resolves.toMatchObject({ kind: 'cancelled' });
    useEditorStore.getState().setDocument({ ...document, revision: 5 });
    await expect(
      executeAgentLocalToolV1(input(document)),
    ).resolves.toMatchObject({ kind: 'stale', code: 'stale-document' });
  });

  it('preserves a committed renderer-unavailable result instead of reporting a failed edit', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const actions = {
      executeAgentRasterTransform: async (_request: unknown, options: { onCheckedDocumentSuccessor?: (successor: ReturnType<typeof fixture>) => void }) => {
        const before = useEditorStore.getState().document!;
        // Store command publication owns the single revision bump.
        const after = { ...before };
        useEditorStore
          .getState()
          .commitDocumentChange('Raster flip', before, after);
        options.onCheckedDocumentSuccessor?.(useEditorStore.getState().document!);
        return {
          code: 'committed-renderer-unavailable' as const,
          receipt: {
            operation: 'raster-flip',
            requiresVisualReview: true,
            revisionBefore: before.revision,
            revisionAfter: before.revision + 1,
          },
        };
      },
    };
    await expect(
      executeAgentLocalToolV1(
        input(document, {
          actions:
            actions as unknown as ExecuteAgentLocalToolInputV1['actions'],
          tool: 'gimpshop.transform_raster_layer',
          args: { layer: 'layer-1', operation: 'flip-horizontal' },
        }),
      ),
    ).resolves.toMatchObject({ kind: 'committed', rendererAvailable: false });
  });

  it('keeps a receipt-proven revert committed when Stop arrives immediately after native undo', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const applied = await executeAgentLocalToolV1(
      input(document, {
        tool: 'gimpshop.set_layer_properties',
        args: { layer: 'layer-1', visible: false },
      }),
    );
    expect(applied.kind).toBe('committed');
    if (applied.kind !== 'committed' || !applied.checkpoint)
      throw new Error('checkpoint fixture failed');
    const after = useEditorStore.getState().document!;
    let live = true;
    let takes = 0;
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (state.document?.revision === document.revision) live = false;
    });
    try {
      const reverted = await executeAgentLocalToolV1(
        input(after, {
          observedStatus: status(after),
          assertActive: () => live,
          tool: 'gimpshop.revert_last_agent_change',
          takePriorCheckpoint: () => {
            takes += 1;
            return applied.checkpoint;
          },
        }),
      );
      expect(reverted).toMatchObject({
        kind: 'committed',
        priorCheckpointConsumed: true,
        revisionBefore: after.revision,
        revisionAfter: document.revision,
      });
      expect(takes).toBe(1);
    } finally {
      unsubscribe();
    }
  });

  it('keeps a normal exact mutation committed when Stop arrives at publication', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    let live = true;
    const result = await executeAgentLocalToolV1(
      input(document, {
        assertActive: () => live,
        onCheckedDocumentSuccessor: () => {
          live = false;
        },
        tool: 'gimpshop.set_layer_properties',
        args: { layer: 'layer-1', visible: false },
      }),
    );

    expect(result).toMatchObject({
      kind: 'committed',
      priorCheckpointConsumed: false,
      revisionBefore: 4,
      revisionAfter: 5,
    });
    expect(result.kind === 'committed' ? result.checkpoint : null).not.toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('dispatches inspect_image through the local readback seam without a mutation', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const inspection = {
      version: 'agent-image-inspection-v1' as const,
      scope: 'document' as const,
      sampleCount: 1,
      metrics: { contrast: 4200 },
      digest: 'd'.repeat(64),
    };
    const inspectImage = async (request: unknown) => {
      expect(request).toMatchObject({ documentId: document.id, expectedRevision: 4, scope: 'document' });
      return inspection;
    };
    await expect(
      executeAgentLocalToolV1(
        input(document, {
          actions: { inspectImage } as unknown as ExecuteAgentLocalToolInputV1['actions'],
          tool: 'gimpshop.inspect_image',
          args: { scope: 'document', metrics: ['contrast'] },
        }),
      ),
    ).resolves.toEqual({ kind: 'read', revision: 4, inspection });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('reports an unavailable exact inspection without inventing document drift', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    await expect(
      executeAgentLocalToolV1(
        input(document, {
          actions: {
            inspectImage: async () => null,
          } as unknown as ExecuteAgentLocalToolInputV1['actions'],
          tool: 'gimpshop.inspect_image',
          args: { scope: 'document', metrics: ['alpha-coverage'] },
        }),
      ),
    ).resolves.toEqual({
      kind: 'rejected',
      code: 'image-inspection-unavailable',
      revision: 4,
    });
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('still rejects an exact-revision document replacement during inspection as stale', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    let finishInspection!: (value: null) => void;
    const inspectionPending = new Promise<null>((resolve) => {
      finishInspection = resolve;
    });
    const execution = executeAgentLocalToolV1(
      input(document, {
        actions: {
          inspectImage: async () => inspectionPending,
        } as unknown as ExecuteAgentLocalToolInputV1['actions'],
        tool: 'gimpshop.inspect_image',
        args: { scope: 'document', metrics: ['alpha-coverage'] },
      }),
    );
    useEditorStore.getState().setDocument({ ...document });
    finishInspection(null);
    await expect(execution).resolves.toEqual({
      kind: 'stale',
      code: 'stale-document',
      revision: 4,
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  const inspectionCases = [
    { tool: 'gimpshop.inspect_image', args: { scope: 'document', metrics: ['contrast'] } },
    { tool: 'gimpshop.inspect_rect', args: { scope: 'rect', metrics: ['contrast'], rect: { x: 0, y: 0, width: 1, height: 1 } } },
  ] as const;
  const inspection = {
    version: 'agent-image-inspection-v1' as const,
    scope: 'document' as const,
    sampleCount: 1,
    metrics: { contrast: 4200 },
    digest: 'e'.repeat(64),
  };

  it.each(inspectionCases.flatMap(({ tool, args }) => [
    { tool, args, rejection: false },
    { tool, args, rejection: true },
  ] as const))('retains the captured revision when $tool settles with rejection $rejection', async ({ tool, args, rejection }) => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const history = useEditorStore.getState().history;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const execution = executeAgentLocalToolV1(input(document, {
      actions: {
        inspectImage: async () => {
          await pending;
          if (rejection) throw new Error('renderer unavailable');
          return inspection;
        },
      } as unknown as ExecuteAgentLocalToolInputV1['actions'],
      getStatus: () => status(document),
      tool,
      args,
    }));
    document.revision = 5;
    release();
    await expect(execution).resolves.toEqual({ kind: 'stale', code: 'stale-document', revision: 5 });
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history).toBe(history);
  });

  it.each(inspectionCases)('classifies fulfilled $tool revision drift as stale instead of mutation attention', async ({ tool, args }) => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    let settle!: (value: typeof inspection) => void;
    const pendingInspection = new Promise<typeof inspection>((resolve) => { settle = resolve; });
    const execution = executeAgentLocalToolV1(input(document, {
      actions: { inspectImage: async () => pendingInspection } as unknown as ExecuteAgentLocalToolInputV1['actions'],
      tool,
      args,
    }));
    useEditorStore.setState({ document: { ...document, revision: 5 } });
    settle(inspection);
    await expect(execution).resolves.toEqual({ kind: 'stale', code: 'stale-document', revision: 5 });
  });

  it.each(inspectionCases)('classifies rejected $tool revision drift as stale instead of mutation attention', async ({ tool, args }) => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    let rejectInspection!: (error: Error) => void;
    const pendingInspection = new Promise<null>((_resolve, reject) => { rejectInspection = reject; });
    const execution = executeAgentLocalToolV1(input(document, {
      actions: { inspectImage: async () => pendingInspection } as unknown as ExecuteAgentLocalToolInputV1['actions'],
      tool,
      args,
    }));
    useEditorStore.setState({ document: { ...document, revision: 5 } });
    rejectInspection(new Error('commit-state-uncertain'));
    await expect(execution).resolves.toEqual({ kind: 'stale', code: 'stale-document', revision: 5 });
  });

  it.each(inspectionCases)('keeps Stop ahead of fulfilled $tool drift', async ({ tool, args }) => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const controller = new AbortController();
    let settle!: (value: typeof inspection) => void;
    const pendingInspection = new Promise<typeof inspection>((resolve) => { settle = resolve; });
    const execution = executeAgentLocalToolV1(input(document, {
      actions: { inspectImage: async () => pendingInspection } as unknown as ExecuteAgentLocalToolInputV1['actions'],
      signal: controller.signal,
      tool,
      args,
    }));
    controller.abort(new Error('operator stopped this run'));
    useEditorStore.setState({ document: { ...document, revision: 5 } });
    settle(inspection);
    await expect(execution).resolves.toEqual({ kind: 'cancelled', code: 'run-not-active', revision: 5 });
  });

  it.each(inspectionCases)('keeps Stop ahead of rejected $tool drift', async ({ tool, args }) => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const controller = new AbortController();
    let rejectInspection!: (error: Error) => void;
    const pendingInspection = new Promise<null>((_resolve, reject) => { rejectInspection = reject; });
    const execution = executeAgentLocalToolV1(input(document, {
      actions: { inspectImage: async () => pendingInspection } as unknown as ExecuteAgentLocalToolInputV1['actions'],
      signal: controller.signal,
      tool,
      args,
    }));
    controller.abort(new Error('operator stopped this run'));
    useEditorStore.setState({ document: { ...document, revision: 5 } });
    rejectInspection(new Error('commit-state-uncertain'));
    await expect(execution).resolves.toEqual({ kind: 'cancelled', code: 'run-not-active', revision: 5 });
  });

  it.each(inspectionCases.flatMap(({ tool, args }) => [
    { tool, args, error: 'commit-state-uncertain', stop: false, expected: { kind: 'rejected', code: 'image-inspection-unavailable', revision: 4 } },
    { tool, args, error: 'rollback-integrity-failed', stop: true, expected: { kind: 'cancelled', code: 'run-not-active', revision: 4 } },
  ] as const))('does not classify a current rejected $tool error as a mutation outcome when Stop is $stop', async ({ tool, args, error, stop, expected }) => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const controller = new AbortController();
    const result = await executeAgentLocalToolV1(input(document, {
      actions: {
        inspectImage: async () => {
          if (stop) controller.abort(new Error('operator stopped this run'));
          throw new Error(error);
        },
      } as unknown as ExecuteAgentLocalToolInputV1['actions'],
      signal: controller.signal,
      tool,
      args,
    }));
    expect(result).toEqual(expected);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it.each(inspectionCases)('returns stale when $tool returns status drift after a current read', async ({ tool, args }) => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    let drifted = false;
    const result = await executeAgentLocalToolV1(input(document, {
      actions: {
        inspectImage: async () => {
          drifted = true;
          return inspection;
        },
      } as unknown as ExecuteAgentLocalToolInputV1['actions'],
      getStatus: () => drifted
        ? { ...status(document), document: { ...status(document).document!, revision: 5 } }
        : status(document),
      tool,
      args,
    }));
    expect(result).toEqual({ kind: 'stale', code: 'stale-document', revision: 4 });
  });

  it.each(inspectionCases.flatMap(({ tool, args }) => [
    { tool, args, rejection: false },
    { tool, args, rejection: true },
  ] as const))('returns status-unavailable when $tool cannot read status after a $rejection response', async ({ tool, args, rejection }) => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    let statusReads = 0;
    const result = await executeAgentLocalToolV1(input(document, {
      actions: {
        inspectImage: async () => {
          if (rejection) throw new Error('renderer unavailable');
          return inspection;
        },
      } as unknown as ExecuteAgentLocalToolInputV1['actions'],
      getStatus: () => {
        statusReads += 1;
        if (statusReads > 1) throw new Error('status unavailable after read');
        return status(document);
      },
      tool,
      args,
    }));
    expect(result).toEqual({ kind: 'failed', code: 'status-unavailable', revision: 4 });
  });

  it('dispatches apply_recipe through the real runtime session and proves its witness', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const result = await executeAgentLocalToolV1(
      input(document, {
        runtime: runtimeForRecipe(),
        tool: 'gimpshop.apply_recipe',
        args: { steps: [{ type: 'apply-photo-action', action: 'adaptive-equalize' }] },
      }),
    );
    expect(result).toMatchObject({ kind: 'committed', revisionBefore: 4, revisionAfter: 5 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('dispatches the graph, document, and layer-stack executors through real local mutations', async () => {
    const cases: ReadonlyArray<{
      tool: ExecuteAgentLocalToolInputV1['tool'];
      args: unknown;
      setup?: (document: ReturnType<typeof fixture>) => void;
      actions?: ExecuteAgentLocalToolInputV1['actions'];
      graph?: boolean;
      assert: (document: ReturnType<typeof fixture>) => void;
    }> = [
      {
        tool: 'gimpshop.add_adjustment',
        args: { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 } },
        assert: (document) => expect(document.layers[0]?.effects).toHaveLength(1),
      },
      {
        tool: 'gimpshop.transform_layer',
        args: { layer: 'layer-1', operation: 'set-position', x: 3, y: 4 },
        assert: (document) => expect(document.layers[0]?.offset).toEqual({ x: 3, y: 4 }),
      },
      {
        tool: 'gimpshop.resize_canvas',
        args: { width: 21, height: 20, anchor: 'center' },
        actions: { assessAgentCanvasCapability: () => 'ok' } as unknown as ExecuteAgentLocalToolInputV1['actions'],
        assert: (document) => expect(document.width).toBe(21),
      },
      {
        tool: 'gimpshop.apply_portable_look',
        args: { layer: 'layer-1', presetId: 'vivid' },
        graph: true,
        assert: (document) => expect(document.layers[0]?.effects.length).toBeGreaterThan(0),
      },
      {
        tool: 'gimpshop.add_text_layer',
        args: { content: 'Caption', color: '#ff0000', align: 'center' },
        graph: true,
        actions: { assessAgentCanvasCapability: () => 'ok' } as unknown as ExecuteAgentLocalToolInputV1['actions'],
        setup: () => useEditorStore.getState().setResourceBridge(textResourceBridge()),
        assert: (document) => expect(document.layers[document.layers.length - 1]?.text?.content).toBe('Caption'),
      },
      {
        tool: 'gimpshop.manage_effect',
        args: { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.1 } },
        assert: (document) => expect(document.layers[0]?.effects).toHaveLength(1),
      },
      {
        tool: 'gimpshop.manage_selection',
        args: { operation: 'select-all' },
        assert: (document) => expect(document.selection).not.toBeNull(),
      },
      {
        tool: 'gimpshop.manage_layer_stack',
        args: { action: 'rename', layer: 'layer-1', name: 'Renamed' },
        assert: (document) => expect(document.layers[0]?.name).toBe('Renamed'),
      },
    ];

    for (const testCase of cases) {
      const document = fixture();
      testCase.setup?.(document);
      useEditorStore.getState().setDocument(document);
      const result = await executeAgentLocalToolV1(
        input(document, {
          actions: testCase.actions ?? null,
          observation: {
            ...input(document).observation,
            ...(testCase.graph ? graphInput(document) : {}),
          },
          tool: testCase.tool,
          args: testCase.args,
        }),
      );
      expect(result, testCase.tool).toMatchObject({ kind: 'committed', revisionBefore: 4, revisionAfter: 5 });
      testCase.assert(useEditorStore.getState().document!);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    }
  });

  it('classifies receipt mismatch and missing history publication as non-committed attention states', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const mismatch = await executeAgentLocalToolV1(
      input(document, {
        tool: 'gimpshop.transform_raster_layer',
        args: { layer: 'layer-1', operation: 'flip-horizontal' },
        actions: {
          executeAgentRasterTransform: async () => ({ code: 'commit-state-uncertain' }),
        } as unknown as ExecuteAgentLocalToolInputV1['actions'],
      }),
    );
    expect(mismatch).toEqual({ kind: 'uncertain', code: 'commit-state-uncertain', revisionBefore: 4, revisionAfter: 4 });

    const noHistory = fixture();
    useEditorStore.getState().setDocument(noHistory);
    const noHistoryResult = await executeAgentLocalToolV1(
      input(noHistory, {
        tool: 'gimpshop.transform_raster_layer',
        args: { layer: 'layer-1', operation: 'flip-horizontal' },
        actions: {
          executeAgentRasterTransform: async () => {
            const current = useEditorStore.getState().document!;
            useEditorStore.setState({ document: { ...current, revision: current.revision + 1 } });
            return {
              code: 'committed',
              receipt: {
                operation: 'flip-horizontal',
                requiresVisualReview: true,
                revisionBefore: current.revision,
                revisionAfter: current.revision + 1,
              },
            };
          },
        } as unknown as ExecuteAgentLocalToolInputV1['actions'],
      }),
    );
    expect(noHistoryResult).toEqual({ kind: 'attention-required', code: 'partial-revision-change', revisionBefore: 4, revisionAfter: 5 });
  });

  it('routes every document geometry operation only through the closed Canvas action', async () => {
    for (const operation of ['flip-horizontal', 'flip-vertical', 'rotate-90-cw', 'rotate-90-ccw'] as const) {
      const document = fixture(); useEditorStore.getState().setDocument(document);
      const executeAgentDocumentGeometry = vi.fn(async (_request: unknown) => ({ code: 'capability-unavailable' as const }));
      const routed = await executeAgentLocalToolV1(input(document, {
        tool: 'gimpshop.resize_canvas', args: { operation },
        actions: { executeAgentDocumentGeometry } as unknown as ExecuteAgentLocalToolInputV1['actions'],
      }));
      expect(executeAgentDocumentGeometry).toHaveBeenCalledOnce();
      expect(executeAgentDocumentGeometry.mock.calls[0]?.[0]).toEqual({ operation });
      expect(routed).toMatchObject({ kind: 'failed', code: 'local-executor-failed' });
      expect(useEditorStore.getState().document).toBe(document);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    }
    const document = fixture(); useEditorStore.getState().setDocument(document);
    await expect(executeAgentLocalToolV1(input(document, {
      tool: 'gimpshop.resize_canvas', args: { operation: 'flip-horizontal' }, actions: null,
    }))).resolves.toEqual({ kind: 'rejected', code: 'resize-capability-unavailable', revision: 4 });
  });

  it('retains the exact checked successor from a committed document geometry action', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const successors: ReturnType<typeof fixture>[] = [];
    const executed = await executeAgentLocalToolV1(input(document, {
      tool: 'gimpshop.resize_canvas',
      args: { operation: 'flip-horizontal' },
      onCheckedDocumentSuccessor: (successor) => successors.push(successor),
      actions: {
        executeAgentDocumentGeometry: async (_request: unknown, options: {
          onCheckedDocumentSuccessor?: (successor: ReturnType<typeof fixture>) => void;
        }) => {
          const before = useEditorStore.getState().document!;
          useEditorStore.getState().commitDocumentChange('Geometry flip', before, { ...before });
          const published = useEditorStore.getState().document!;
          options.onCheckedDocumentSuccessor?.(published);
          return {
            code: 'committed' as const,
            receipt: { revisionBefore: before.revision, revisionAfter: published.revision },
          };
        },
      } as unknown as ExecuteAgentLocalToolInputV1['actions'],
    }));
    expect(executed).toMatchObject({ kind: 'committed', revisionBefore: 4, revisionAfter: 5 });
    expect(successors).toEqual([useEditorStore.getState().document]);
  });

  it('settles a queued dispatcher mutation as cancelled before the shared lock releases', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    let release!: () => void;
    let acquired!: () => void;
    const acquiredLock = new Promise<void>((resolve) => { acquired = resolve; });
    const held = automationExecutionGate.runExclusive(() => new Promise<void>((resolve) => {
      release = resolve;
      acquired();
    }));
    // The holder has to be established before starting the second dispatch.
    await acquiredLock;
    const controller = new AbortController();
    const pending = executeAgentLocalToolV1(
      input(document, {
        signal: controller.signal,
        tool: 'gimpshop.add_adjustment',
        args: { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.1 } },
      }),
    );
    controller.abort();
    await expect(pending).resolves.toMatchObject({ kind: 'cancelled', code: 'run-not-active' });
    release();
    await held;
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it.each([
    { action: 'add-layer', name: 'Queued layer' },
    { action: 'add-adjustment-layer', op: 'brightness-contrast' },
  ] as const)('settles queued $action layer authoring on Stop before the shared lock releases', async (args) => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const history = useEditorStore.getState().history;
    let release!: () => void;
    let acquired!: () => void;
    const acquiredLock = new Promise<void>((resolve) => { acquired = resolve; });
    const holder = automationExecutionGate.runExclusive(() => new Promise<void>((resolve) => {
      release = resolve;
      acquired();
    }));
    await acquiredLock;

    try {
      const controller = new AbortController();
      const pending = executeAgentLocalToolV1(input(document, {
        signal: controller.signal,
        tool: 'gimpshop.manage_layer_stack',
        args,
      }));
      controller.abort(new Error('operator stopped this run'));

      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = Symbol('queued authoring did not settle before release');
      const settled = await Promise.race([
        pending,
        new Promise<typeof timedOut>((resolve) => { timer = setTimeout(() => resolve(timedOut), 50); }),
      ]);
      if (timer !== undefined) clearTimeout(timer);
      expect(settled).toEqual({ kind: 'cancelled', code: 'run-not-active', revision: 4 });
      expect(useEditorStore.getState().document).toBe(document);
      expect(useEditorStore.getState().history).toBe(history);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    } finally {
      release();
      await holder;
    }
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history).toBe(history);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('keeps a layer-authoring commit and checkpoint when Stop arrives at publication', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const controller = new AbortController();
    const successors: ReturnType<typeof fixture>[] = [];

    const result = await executeAgentLocalToolV1(input(document, {
      signal: controller.signal,
      tool: 'gimpshop.manage_layer_stack',
      args: { action: 'add-layer', name: 'Published layer' },
      onCheckedDocumentSuccessor: (successor) => {
        successors.push(successor);
        controller.abort(new Error('operator stopped this run'));
      },
    }));

    expect(result).toMatchObject({ kind: 'committed', revisionBefore: 4, revisionAfter: 5 });
    expect(result.kind === 'committed' && result.checkpoint).not.toBeNull();
    expect(successors).toEqual([useEditorStore.getState().document]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });
});
