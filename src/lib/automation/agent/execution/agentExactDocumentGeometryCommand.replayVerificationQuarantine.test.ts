import { describe, expect, it } from 'vitest';

import {
  transformAgentDocumentGeometryResourceBundle,
  type AgentDocumentGeometryResourceBundle,
} from '@/engine/agentDocumentGeometryResources';
import { RAW_TEXTURE_SNAPSHOT_ORIGIN, RAW_TEXTURE_SNAPSHOT_VERSION } from '@/engine/gl/rawTextureSnapshot';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';

import {
  AGENT_DOCUMENT_GEOMETRY_MAX_BUNDLE_BYTES_V1,
  executeAgentDocumentGeometryCommand,
  type AgentDocumentGeometryRuntimeAdapter,
} from './agentExactDocumentGeometryCommand';

function bundle(): AgentDocumentGeometryResourceBundle {
  const width = 3;
  const height = 2;
  const source = {
    version: RAW_TEXTURE_SNAPSHOT_VERSION,
    role: 'resource-color' as const,
    width,
    height,
    origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
    storage: 'rgba8' as const,
    data: Uint8Array.from({ length: width * height * 4 }, (_, index) => index + 1),
  };
  const mask = {
    version: RAW_TEXTURE_SNAPSHOT_VERSION,
    role: 'resource-mask' as const,
    width,
    height,
    origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
    storage: 'rgba8' as const,
    data: Uint8Array.from({ length: width * height * 4 }, (_, index) => index + 101),
  };
  return { entries: [{ layerId: 'private-layer', source, mask }], byteLength: source.data.byteLength + mask.data.byteLength };
}

describe('exact Agent geometry replay publication verification', () => {
  it('quarantines GPU corruption by a returning model-publication subscriber', async () => {
    const layer = createRasterLayer({ id: 'private-layer', name: 'Private', width: 3, height: 2, hasMask: true });
    const document = createDocument({ id: 'private-document', name: 'Private', width: 3, height: 2, layers: [layer], activeLayerId: layer.id });
    document.revision = 7;
    useEditorStore.getState().setDocument(document);
    const runtime = Object.freeze({ runtime: true });
    const bridge = Object.freeze({ bridge: true });
    const plan = [{ layerId: layer.id, source: true, mask: true, width: 3, height: 2 }] as const;
    let live = structuredClone(bundle());
    const adapter: AgentDocumentGeometryRuntimeAdapter<object, object> = {
      currentRuntime: () => runtime,
      currentBridge: () => bridge,
      runtimeHealthy: () => true,
      editSessionIsIdle: () => true,
      admitWorkingSet: () => true,
      capture: () => structuredClone(live),
      restoreChecked: (_runtime, _plan, desired) => { live = structuredClone(desired); },
    };
    await expect(executeAgentDocumentGeometryCommand({ operation: 'flip-horizontal' }, {
      expectedDocument: document,
      expectedRevision: document.revision,
      adapter,
      gate: new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'geometry-replay-verification-test' }),
    })).resolves.toMatchObject({ code: 'committed' });
    const history = useEditorStore.getState().history;
    const after = transformAgentDocumentGeometryResourceBundle(
      plan,
      bundle(),
      'flip-horizontal',
      AGENT_DOCUMENT_GEOMETRY_MAX_BUNDLE_BYTES_V1,
    );
    let corrupted = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (corrupted || state.document !== document || previous.document === document) return;
      corrupted = true;
      adapter.restoreChecked(runtime, plan, after, AGENT_DOCUMENT_GEOMETRY_MAX_BUNDLE_BYTES_V1);
    });
    try {
      expect(() => useEditorStore.getState().undo()).toThrow(
        'Document resource replay was published, but resource verification failed.',
      );
    } finally {
      unsubscribe();
    }
    expect(corrupted).toBe(true);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history).toBe(history);
    expect(live).toEqual(after);
    expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
      documentId: document.id,
      reason: 'restore-integrity-failed',
    });
  });
});
