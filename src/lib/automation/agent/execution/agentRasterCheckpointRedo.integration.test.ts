import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import {
  executeExactAgentResourceCommand,
  type AgentExactResourceAdapter,
  type AgentExactResourcePlan,
} from './agentExactResourceCommand';
import {
  captureAgentMutationCheckpoint,
  revertAgentMutationCheckpoint,
} from '@/lib/automation/agent/run/agentMutationCheckpoint';

type ResourceSnapshot = Readonly<{
  source: Uint8Array;
  mask: Uint8Array;
}>;

const ACTION_DIGEST = 'a'.repeat(64);

function immediateGate() {
  return { runExclusive: async <T>(work: () => T | Promise<T>) => work() };
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function equalSnapshot(left: ResourceSnapshot, right: ResourceSnapshot): boolean {
  return equalBytes(left.source, right.source) && equalBytes(left.mask, right.mask);
}

beforeEach(() => {
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
});

describe('Agent raster checkpoint revert and native redo', () => {
  it('restores the exact resource snapshot through checkpoint undo, then native redo restores the captured after snapshot', async () => {
    const layer = createRasterLayer({ id: 'raster-layer', name: 'Raster', width: 2, height: 1 });
    const beforeDocument = createDocument({
      id: 'raster-document',
      name: 'Raster document',
      width: 2,
      height: 1,
      layers: [layer],
      activeLayerId: layer.id,
    });
    beforeDocument.revision = 41;
    useEditorStore.getState().setDocument(beforeDocument);

    const beforeBytes: ResourceSnapshot = {
      source: new Uint8Array([1, 2, 3, 4]),
      mask: new Uint8Array([5, 6, 7, 8]),
    };
    const afterBytes: ResourceSnapshot = {
      source: new Uint8Array([4, 3, 2, 1]),
      mask: new Uint8Array([8, 7, 6, 5]),
    };
    let live: ResourceSnapshot = {
      source: new Uint8Array(beforeBytes.source),
      mask: new Uint8Array(beforeBytes.mask),
    };
    const binding = Object.freeze({ binding: 'raster-layer' });
    const runtime = Object.freeze({ renderer: 'test' });
    const snapshot = (): ResourceSnapshot => ({
      source: new Uint8Array(live.source),
      mask: new Uint8Array(live.mask),
    });
    const restore = (value: ResourceSnapshot) => {
      live = { source: new Uint8Array(value.source), mask: new Uint8Array(value.mask) };
    };
    const adapter: AgentExactResourceAdapter<'flip', ResourceSnapshot> = {
      resolveBinding: () => binding,
      currentRuntimeIdentity: () => runtime,
      editSessionIsIdle: () => true,
      assessTarget: () => 'ok',
      estimateSnapshotBytes: () => 8,
      capture: snapshot,
      snapshotBytes: (value) => value.source.byteLength + value.mask.byteLength,
      apply: () => restore(afterBytes),
      captureAfter: snapshot,
      verify: (_plan, before, after) => !equalSnapshot(before, after),
      restoreChecked: (_plan, value) => restore(value),
      snapshotsEqual: equalSnapshot,
      disposeUnowned: () => undefined,
    };
    const plan: AgentExactResourcePlan<'flip'> = {
      operation: 'flip-horizontal',
      localPlan: 'flip',
      binding,
      runtimeIdentity: runtime,
      after: { ...beforeDocument },
      label: 'Agent Flip Horizontal',
      maxSnapshotBytes: 8,
      selectionPolicy: 'empty',
    };

    const beforeHistory = useEditorStore.getState().history;
    const committed = await executeExactAgentResourceCommand({
      expectedDocument: beforeDocument,
      plan,
      adapter,
      gate: immediateGate(),
    });
    expect(committed).toMatchObject({
      code: 'committed',
      receipt: { revisionBefore: 41, revisionAfter: 42, requiresVisualReview: true },
    });
    expect(equalSnapshot(live, afterBytes)).toBe(true);

    const published = useEditorStore.getState();
    const afterDocument = published.document;
    const command = published.history.undoStack[published.history.undoStack.length - 1];
    expect(afterDocument).not.toBeNull();
    expect(command).toBeDefined();
    if (!afterDocument || !command) throw new Error('Expected completed Agent resource command.');

    const captured = captureAgentMutationCheckpoint({
      beforeDocument,
      afterDocument,
      beforeHistory,
      state: published,
      expectedCommand: command,
      actionDigest: ACTION_DIGEST,
    });
    expect(captured.ok).toBe(true);
    if (!captured.ok) throw new Error(captured.reason);

    await expect(revertAgentMutationCheckpoint(captured.checkpoint, {
      getState: () => useEditorStore.getState(),
      executionGate: immediateGate(),
    })).resolves.toEqual({
      outcome: 'reverted',
      actionDigest: ACTION_DIGEST,
      revisionAfter: beforeDocument.revision,
      requiresVisualReview: true,
    });
    const reverted = useEditorStore.getState();
    expect(reverted.document).toBe(beforeDocument);
    expect(reverted.document?.revision).toBe(41);
    expect(equalSnapshot(live, beforeBytes)).toBe(true);
    expect(reverted.history.undoStack).toEqual([]);
    expect(reverted.history.redoStack).toEqual([command]);

    useEditorStore.getState().redo();
    const redone = useEditorStore.getState();
    // Native redo deliberately publishes the command's retained committed
    // document witness, while the checkpoint's exact-identity requirement is
    // on the pre-mutation document restored by undo.
    expect(redone.document).not.toBe(beforeDocument);
    expect(redone.document?.revision).toBe(42);
    expect(equalSnapshot(live, afterBytes)).toBe(true);
    expect(redone.history.undoStack).toEqual([command]);
    expect(redone.history.redoStack).toEqual([]);
  });
});
