import { beforeEach, describe, expect, it } from 'vitest';

import { RAW_TEXTURE_SNAPSHOT_ORIGIN, RAW_TEXTURE_SNAPSHOT_VERSION } from '@/engine/gl/rawTextureSnapshot';
import {
  transformAgentDocumentGeometryResourceBundle,
  type AgentDocumentGeometryResourceBundle,
  type AgentDocumentGeometryResourcePlanEntry,
} from '@/engine/agentDocumentGeometryResources';
import { createDocument } from '@/model/Document';
import { createFullSelection } from '@/model/Selection';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type DocumentIsolationToken } from '@/state/editorStore';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';

import {
  executeAgentDocumentGeometryCommand,
  type AgentDocumentGeometryRuntimeAdapter,
} from './agentExactDocumentGeometryCommand';

function fixture() {
  const layer = createRasterLayer({ id: 'private-layer', name: 'Private', width: 3, height: 2, hasMask: true });
  const document = createDocument({ id: 'private-document', name: 'Private', width: 3, height: 2, layers: [layer], activeLayerId: layer.id });
  document.revision = 7;
  return document;
}

function bundle(width = 3, height = 2): AgentDocumentGeometryResourceBundle {
  const source = { version: RAW_TEXTURE_SNAPSHOT_VERSION, role: 'resource-color' as const, width, height,
    origin: RAW_TEXTURE_SNAPSHOT_ORIGIN, storage: 'rgba8' as const, data: Uint8Array.from({ length: width * height * 4 }, (_, index) => index + 1) };
  const mask = { version: RAW_TEXTURE_SNAPSHOT_VERSION, role: 'resource-mask' as const, width, height,
    origin: RAW_TEXTURE_SNAPSHOT_ORIGIN, storage: 'rgba8' as const, data: Uint8Array.from({ length: width * height * 4 }, (_, index) => 100 + index) };
  return { entries: [{ layerId: 'private-layer', source, mask }], byteLength: source.data.byteLength + mask.data.byteLength };
}

function cloneBundle(value: AgentDocumentGeometryResourceBundle): AgentDocumentGeometryResourceBundle {
  return {
    entries: value.entries.map((entry) => ({
      layerId: entry.layerId,
      source: entry.source ? { ...entry.source, data: entry.source.data.slice() } : null,
      mask: entry.mask ? { ...entry.mask, data: entry.mask.data.slice() } : null,
    })),
    byteLength: value.byteLength,
  };
}

function gate() { return new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'geometry-command-test' }); }

function harness(overrides: Partial<AgentDocumentGeometryRuntimeAdapter<object, object>> = {}) {
  const runtime = Object.freeze({ runtime: true });
  const bridge = Object.freeze({ bridge: true });
  let live = bundle();
  let restoreCalls = 0;
  const captures: AgentDocumentGeometryResourceBundle[] = [];
  const restoreInputs: AgentDocumentGeometryResourceBundle[] = [];
  const adapter: AgentDocumentGeometryRuntimeAdapter<object, object> = {
    currentRuntime: () => runtime,
    currentBridge: () => bridge,
    runtimeHealthy: () => true,
    editSessionIsIdle: () => true,
    admitWorkingSet: () => true,
    capture: () => { const captured = cloneBundle(live); captures.push(captured); return captured; },
    restoreChecked: (_runtime, plan, desired) => {
      restoreCalls += 1;
      restoreInputs.push(desired);
      live = cloneBundle(desired);
      expect(desired.entries).toHaveLength(plan.length);
    },
    ...overrides,
  };
  return { adapter, bridge, captures, live: () => live, restoreCalls: () => restoreCalls, restoreInputs, runtime };
}

function interceptQuarantine(documentId: string) {
  const original = useEditorStore.getState().quarantineDocumentIsolation;
  let token: DocumentIsolationToken | null = null;
  useEditorStore.setState({
    quarantineDocumentIsolation: (captured, reason) => {
      token = captured;
      useEditorStore.setState({
        automationDocumentIsolationActive: true,
        automationIsolationQuarantine: { documentId, reason },
      });
    },
  });
  return () => {
    if (token) useEditorStore.getState().releaseDocumentIsolation(token, () => true);
    useEditorStore.setState({ quarantineDocumentIsolation: original });
  };
}

beforeEach(() => useEditorStore.getState().setDocument(null));

describe('exact Agent whole-document geometry command', () => {
  it('applies and verifies resources before publishing exactly one model/history revision', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const fake = harness();
    const expected = transformAgentDocumentGeometryResourceBundle(
      [{ layerId: 'private-layer', source: true, mask: true, width: 3, height: 2 }],
      bundle(), 'flip-horizontal', 1024,
    );
    const outcome = await executeAgentDocumentGeometryCommand({ operation: 'flip-horizontal' }, {
      expectedDocument: document, expectedRevision: document.revision, adapter: fake.adapter, gate: gate(),
      onCheckedDocumentSuccessor: (successor) => { expect(fake.live()).toEqual(expected); expect(successor.revision).toBe(8); },
    });
    expect(outcome).toEqual({ code: 'committed', receipt: { revisionBefore: 7, revisionAfter: 8 } });
    expect(fake.restoreCalls()).toBe(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().document?.layers[0]?.offset.x).toBe(0);
    expect(fake.captures[0]!.entries[0]!.source!.data.some((value) => value !== 0)).toBe(true);
    expect(fake.captures.slice(1).every((captured) => captured.entries.every((entry) =>
      (entry.source?.data.every((value) => value === 0) ?? true)
      && (entry.mask?.data.every((value) => value === 0) ?? true)))).toBe(true);
    expect(fake.restoreInputs[0]!.entries[0]!.source!.data.some((value) => value !== 0)).toBe(true);
    useEditorStore.getState().clearHistory();
    expect(fake.captures[0]!.entries[0]!.source!.data.every((value) => value === 0)).toBe(true);
    expect(fake.restoreInputs[0]!.entries[0]!.source!.data.every((value) => value === 0)).toBe(true);
  });

  it('refuses selections, non-raster-editable geometry, active edits, and capacity before a resource write', async () => {
    const cases: Array<{
      code: 'selection-active' | 'target-incompatible' | 'capability-unavailable';
      setup: (document: ReturnType<typeof fixture>) => Partial<AgentDocumentGeometryRuntimeAdapter<object, object>>;
    }> = [
      { code: 'selection-active', setup: (document) => { document.selection = createFullSelection(3, 2); return {}; } },
      { code: 'target-incompatible', setup: (document) => {
        document.layers[0]!.quad = { corners: [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 2 }, { x: 0, y: 2 }] };
        return {};
      } },
      { code: 'target-incompatible', setup: (document) => { document.layers[0]!.text = { content: 'x' } as never; return {}; } },
      { code: 'target-incompatible', setup: (document) => { document.layers[0]!.vector = { shapes: [] }; return {}; } },
      { code: 'target-incompatible', setup: () => ({ editSessionIsIdle: () => false }) },
      { code: 'capability-unavailable', setup: () => ({ admitWorkingSet: () => false }) },
      { code: 'capability-unavailable', setup: () => ({ runtimeHealthy: () => false }) },
      { code: 'capability-unavailable', setup: () => ({ currentRuntime: () => null }) },
      { code: 'capability-unavailable', setup: () => ({ currentBridge: () => null }) },
    ];
    for (const testCase of cases) {
      const document = fixture(); const override = testCase.setup(document); useEditorStore.getState().setDocument(document);
      let writes = 0; const fake = harness({ restoreChecked: () => { writes += 1; }, ...override });
      const outcome = await executeAgentDocumentGeometryCommand({ operation: 'flip-vertical' }, {
        expectedDocument: document, expectedRevision: document.revision, adapter: fake.adapter, gate: gate(),
      });
      expect(outcome.code).toBe(testCase.code);
      expect(writes).toBe(0);
    }
  });

  it('refuses oversized retained geometry and runtime identity drift before a resource write', async () => {
    const oversized = fixture();
    oversized.width = 5_000; oversized.height = 5_000;
    oversized.layers[0]!.sourceSize = { w: 5_000, h: 5_000 };
    useEditorStore.getState().setDocument(oversized);
    let oversizedWrites = 0;
    const capacity = harness({ restoreChecked: () => { oversizedWrites += 1; } });
    await expect(executeAgentDocumentGeometryCommand({ operation: 'flip-horizontal' }, {
      expectedDocument: oversized, expectedRevision: 7, adapter: capacity.adapter, gate: gate(),
    })).resolves.toEqual({ code: 'capability-unavailable' });
    expect(oversizedWrites).toBe(0);

    useEditorStore.getState().setDocument(null);
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const firstRuntime = Object.freeze({ runtime: 1 });
    const secondRuntime = Object.freeze({ runtime: 2 });
    let runtimeReads = 0; let driftWrites = 0;
    const drift = harness({
      currentRuntime: () => (++runtimeReads === 1 ? firstRuntime : secondRuntime),
      restoreChecked: () => { driftWrites += 1; },
    });
    await expect(executeAgentDocumentGeometryCommand({ operation: 'flip-horizontal' }, {
      expectedDocument: document, expectedRevision: 7, adapter: drift.adapter, gate: gate(),
    })).resolves.toEqual({ code: 'commit-failed' });
    expect(driftWrites).toBe(0);
    expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();
  });

  it('zeroizes a captured bundle when preparation rejects it before any publication', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const captured = { ...bundle(), byteLength: 0 };
    const fake = harness({ capture: () => captured });
    await expect(executeAgentDocumentGeometryCommand({ operation: 'flip-horizontal' }, {
      expectedDocument: document,
      expectedRevision: 7,
      adapter: fake.adapter,
      gate: gate(),
    })).resolves.toEqual({ code: 'commit-failed' });
    expect(captured.entries[0]!.source!.data.every((value) => value === 0)).toBe(true);
    expect(captured.entries[0]!.mask!.data.every((value) => value === 0)).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();
  });

  it('quarantines throws from every post-publication renderer probe', async () => {
    for (const probe of ['runtime', 'bridge', 'health', 'document'] as const) {
      const document = fixture(); useEditorStore.getState().setDocument(document);
      const fake = harness(); let published = false;
      const cleanupQuarantine = interceptQuarantine(document.id);
      try {
        const adapter = {
          ...fake.adapter,
          currentRuntime: () => {
            if (published && probe === 'runtime') throw new Error('post-publication runtime probe failed');
            return fake.runtime;
          },
          currentBridge: () => {
            if (published && probe === 'bridge') throw new Error('post-publication bridge probe failed');
            return fake.bridge;
          },
          runtimeHealthy: () => {
            if (published && probe === 'health') throw new Error('post-publication health probe failed');
            return true;
          },
        };
        await expect(executeAgentDocumentGeometryCommand({ operation: 'flip-horizontal' }, {
          expectedDocument: document,
          expectedRevision: 7,
          adapter,
          gate: gate(),
          onCheckedDocumentSuccessor: (successor) => {
            published = true;
            if (probe === 'document') useEditorStore.setState({ document: { ...successor } });
          },
        })).resolves.toEqual({ code: 'recovery-required' });
        expect(useEditorStore.getState().document?.revision).toBe(8);
        expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
        expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
          documentId: document.id,
          reason: 'restore-integrity-failed',
        });
      } finally {
        cleanupQuarantine();
        useEditorStore.getState().setDocument(null);
      }
    }
  });

  it('rolls back a failed postcondition and quarantines an unverifiable rollback', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const before = bundle(); let live = before; let captures = 0;
    const clean = harness({
      capture: () => { captures += 1; return cloneBundle(captures === 2 ? before : live); },
      restoreChecked: (_runtime, _plan, desired) => { live = cloneBundle(desired); },
    });
    await expect(executeAgentDocumentGeometryCommand({ operation: 'flip-horizontal' }, {
      expectedDocument: document, expectedRevision: 7, adapter: clean.adapter, gate: gate(),
    })).resolves.toEqual({ code: 'commit-failed' });
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();

    useEditorStore.getState().setDocument(null); const next = fixture(); useEditorStore.getState().setDocument(next);
    const broken = harness({
      capture: (_runtime, plan: readonly AgentDocumentGeometryResourcePlanEntry[]) => cloneBundle(plan[0]?.width === 3 ? bundle() : bundle(2, 3)),
      restoreChecked: () => { throw new Error('staging failed'); },
    });
    const cleanupQuarantine = interceptQuarantine(next.id);
    try {
      await expect(executeAgentDocumentGeometryCommand({ operation: 'rotate-90-cw' }, {
        expectedDocument: next, expectedRevision: 7, adapter: broken.adapter, gate: gate(),
      })).resolves.toEqual({ code: 'recovery-required' });
      expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: next.id, reason: 'restore-integrity-failed' });
    } finally {
      cleanupQuarantine();
    }
  });

  it('quarantines a reentrant exact History identity and top-command replacement after publication', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const fake = harness();
    const outcome = await executeAgentDocumentGeometryCommand({ operation: 'flip-horizontal' }, {
      expectedDocument: document,
      expectedRevision: 7,
      adapter: fake.adapter,
      gate: gate(),
      onCheckedDocumentSuccessor: () => {
        const history = useEditorStore.getState().history;
        const top = history.undoStack[history.undoStack.length - 1]!;
        useEditorStore.setState({
          history: { ...history, undoStack: [...history.undoStack.slice(0, -1), { ...top, label: 'Reentrant history replacement' }] },
        });
      },
    });
    expect(outcome).toEqual({ code: 'recovery-required' });
    expect(useEditorStore.getState().document?.revision).toBe(8);
    expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
      documentId: document.id,
      reason: 'restore-integrity-failed',
    });
  });
});
