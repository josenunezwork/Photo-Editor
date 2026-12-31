import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { executeBoundedGeometry, GEOMETRY_PROGRESS_DELAY_MS, type BoundedGeometryHost } from './boundedGeometryTransaction';
import { useEditorStore } from '@/state/editorStore';
import { GeometryTextureAllocationError } from '@/engine/boundedDocumentGeometry';
import type { Compositor } from '@/engine/Compositor';
import type { CommandSpillController } from '@/state/history';
import { geometryEditFailedMessage, geometryEditRecoveryRequiredMessage, geometryEditCancelledMessage } from './geometryEditResultCopy';

const command = vi.hoisted(() => ({ label: 'Geometry', do: vi.fn(), undo: vi.fn() }));
/** A stroke let go and not yet written. */
const stroke = vi.hoisted(() => ({ pending: null as null | (() => void) }));
const writeStroke = vi.hoisted(() => () => { const write = stroke.pending; stroke.pending = null; write?.(); });
vi.mock('@/state/editorStore', () => ({ useEditorStore: { getState: vi.fn() }, flushPendingRasterCommit: writeStroke, commandPublishedForWitness: () => command,
  commandPublishedForDocument: () => null }));
/** This device's storage. */
const stored = vi.hoisted(() => new Map<string, Uint8Array>());
vi.mock('./pixelOps/regionTileSpillStore', () => ({
  createRegionTileSpillId: () => `record-${stored.size}`,
  writeRegionTileSpillRecord: (id: string, bytes: Uint8Array) => { stored.set(id, bytes.slice()); return Promise.resolve('opfs'); },
  readRegionTileSpillRecord: (id: string) => Promise.resolve(stored.get(id)?.slice() ?? null),
  deleteRegionTileSpillRecord: (id: string) => { stored.delete(id); return Promise.resolve(); },
}));

function harness(operation: DocumentGeometryOperation = { kind: 'scale-image', width: 900, height: 750 }, layerCount = 1, size = { width: 1200, height: 1000 }) {
  const layers = Array.from({ length: layerCount }, (_, index) =>
    createRasterLayer({ id: `layer-${index}`, name: `Photo ${index}`, ...size }),
  );
  const before = createDocument({ name: 'Photo', ...size, layers });
  const plan = planDocumentGeometry(before, operation);
  if (plan.kind !== 'planned') throw new Error('Expected plan.');
  const checkpoint: import('@/engine/boundedDocumentGeometry').GeometryCheckpoint = [];
  const adapter = {
    validateTargets: vi.fn(),
    capture: vi.fn().mockResolvedValue(checkpoint),
    transform: vi.fn().mockImplementation(async (work, _step, onLayerReplaced?: (count: number) => void) => {
      onLayerReplaced?.(work.beforePlan.length);
    }),
    transformSync: vi.fn().mockImplementation((work, onLayerReplaced?: (count: number) => void) => {
      onLayerReplaced?.(work.beforePlan.length);
    }),
    matchesPlan: vi.fn(() => true),
    matchesAsync: vi.fn().mockResolvedValue(true),
    restoreAsync: vi.fn().mockResolvedValue(undefined),
    witness: vi.fn(() => () => true),
    matches: vi.fn(() => true),
    restore: vi.fn(),
  };
  const runtime = {
    prepareBoundedDocumentGeometry: vi.fn().mockResolvedValue(adapter),
    createBoundedDocumentGeometry: vi.fn(() => adapter),
    isContextLost: () => false,
    finishBoundedDocumentGeometry: vi.fn(),
  };
  let capturedRedo: (() => void) | null = null;
  let capturedUndo: (() => void) | null = null;
  let capturedOptions: Record<string, unknown> | undefined;
  const state = {
    savedSelections: {},
    document: before,
    resourceBridge: {},
    history: { estimatedMemoryBytes: 0 },
    acquireDocumentIsolation: vi.fn(() => ({})),
    releaseDocumentIsolation: vi.fn((_token, verify: () => boolean) => { if (!verify()) throw new Error('Invalid publication.'); }),
    quarantineDocumentIsolation: vi.fn(),
    commitCompletedDocumentResourceCommand: vi.fn((_label, _before, after, redo: () => void, undo: () => void, _backups, _bytes, options) => {
      capturedRedo = redo;
      capturedUndo = undo;
      capturedOptions = options;
      state.document = { ...after, revision: before.revision + 1 };
      return { documentId: before.id, revision: before.revision + 1 };
    }),
  };
  vi.mocked(useEditorStore.getState).mockImplementation(() => state as unknown as ReturnType<typeof useEditorStore.getState>);
  const host: BoundedGeometryHost = {
    runtime: runtime as unknown as Compositor,
    precision: 'float16',
    currentRuntime: () => runtime as unknown as Compositor,
    plan,
    isEditing: () => false,
    pauseRendering: vi.fn(),
    busy: vi.fn(),
    toast: vi.fn(),
  };
  return {
    host,
    adapter,
    runtime,
    state,
    before,
    getRedo: () => capturedRedo,
    getUndo: () => capturedUndo,
    getOptions: () => capturedOptions,
  };
}

beforeEach(() => vi.clearAllMocks());

describe('bounded geometry transaction publication and recovery', () => {
  it('says nothing on success for a step its caller names (an Ask Keep, which says Kept itself); the label is History\'s', async () => {
    const invertible = harness({ kind: 'rotate-90-cw' }, 3);
    await executeBoundedGeometry({ ...invertible.host, historyLabel: 'Ask: Rotated' });
    expect(invertible.state.commitCompletedDocumentResourceCommand.mock.calls[0]![0]).toBe('Ask: Rotated');
    expect(invertible.host.toast).not.toHaveBeenCalled();
    const lossy = harness();
    await executeBoundedGeometry({ ...lossy.host, historyLabel: 'Ask: Smaller' });
    expect(lossy.state.commitCompletedDocumentResourceCommand).toHaveBeenCalledTimes(1);
    expect(lossy.host.toast).not.toHaveBeenCalled();
  });

  it('applies invertible flips and rotations without pixel checkpoints or progress flash, and replays via inverse GPU work', async () => {
    const { host, adapter, state, getUndo, getRedo, getOptions } = harness({ kind: 'rotate-90-cw' }, 3);
    await executeBoundedGeometry({ ...host, fitViewportOnAspectChange: true });

    expect(adapter.capture).not.toHaveBeenCalled();
    expect(adapter.transform).toHaveBeenCalledTimes(1);
    expect(state.commitCompletedDocumentResourceCommand).toHaveBeenCalledTimes(1);
    expect(getOptions()?.fitViewportOnAspectChange).toBe(true);
    expect(getOptions()?.spillController).toBeUndefined();
    expect(state.releaseDocumentIsolation).toHaveBeenCalledTimes(1);
    expect(state.quarantineDocumentIsolation).not.toHaveBeenCalled();
    // The turned photo is its own confirmation.
    expect(host.toast).not.toHaveBeenCalled();
    // Fast completion stays silent except for the final clear in finally.
    expect(host.busy).toHaveBeenCalledTimes(1);
    expect(host.busy).toHaveBeenLastCalledWith(null, null);

    getUndo()!();
    expect(adapter.transformSync).toHaveBeenCalledTimes(1);
    expect(adapter.transformSync.mock.calls[0]![0]).toMatchObject({
      operation: { kind: 'rotate-90-ccw' },
    });

    getRedo()!();
    expect(adapter.transformSync).toHaveBeenCalledTimes(2);
    expect(adapter.transformSync.mock.calls[1]![0]).toMatchObject({
      operation: { kind: 'rotate-90-cw' },
    });
  });

  it('rolls back only the replaced prefix of layers when an invertible transform cancels mid-flight', async () => {
    const { host, adapter, state, before } = harness({ kind: 'rotate-90-cw' }, 3);
    const clock = vi.spyOn(performance, 'now');
    let now = 0;
    clock.mockImplementation(() => {
      now += GEOMETRY_PROGRESS_DELAY_MS + 50;
      return now;
    });
    const cancellableHost = {
      ...host,
      busy: vi.fn((_label: string | null, cancel: (() => void) | null) => cancel?.()),
    };
    adapter.transform.mockImplementation(async (_work, step, onLayerReplaced?: (count: number) => void) => {
      onLayerReplaced?.(1);
      await step();
    });
    try {
      await executeBoundedGeometry(cancellableHost);
      expect(adapter.capture).not.toHaveBeenCalled();
      expect(adapter.transformSync).toHaveBeenCalledTimes(1);
      const rollbackWork = adapter.transformSync.mock.calls[0]![0];
      expect(rollbackWork.operation).toEqual({ kind: 'rotate-90-ccw' });
      expect(rollbackWork.beforePlan).toHaveLength(1);
      expect(rollbackWork.beforePlan[0]!.layerId).toBe('layer-0');
      expect(state.document).toBe(before);
      expect(state.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
      expect(state.quarantineDocumentIsolation).not.toHaveBeenCalled();
      expect(host.toast).toHaveBeenCalledWith(geometryEditCancelledMessage(host.plan.operation), 'info');
    } finally {
      clock.mockRestore();
    }
  });

  it('captures only the predecessor checkpoint for lossy downsize, restores it on Undo, and re-runs GPU transform on Redo', async () => {
    const { host, adapter, state, getUndo, getRedo, getOptions } = harness({ kind: 'scale-image', width: 900, height: 750 });
    await executeBoundedGeometry(host);

    expect(adapter.capture).toHaveBeenCalledTimes(1);
    expect(state.commitCompletedDocumentResourceCommand).toHaveBeenCalledTimes(1);
    expect(getOptions()?.spillController).toBeDefined();
    expect(adapter.matchesPlan.mock.invocationCallOrder[0]).toBeLessThan(state.commitCompletedDocumentResourceCommand.mock.invocationCallOrder[0]!);
    expect(state.releaseDocumentIsolation).toHaveBeenCalledTimes(1);
    expect(state.quarantineDocumentIsolation).not.toHaveBeenCalled();
    expect(host.pauseRendering).toHaveBeenLastCalledWith(false);

    getUndo()!();
    expect(adapter.restore).toHaveBeenCalledTimes(1);

    getRedo()!();
    expect(adapter.transformSync).toHaveBeenCalledTimes(1);
    expect(adapter.transformSync.mock.calls[0]![0]).toMatchObject({
      operation: { kind: 'scale-image', width: 900, height: 750 },
    });
  });

  it('leaves the photo and History untouched when local storage refuses the Undo checkpoint', async () => {
    const { host, adapter, state, before } = harness();
    const history = state.history;
    adapter.capture.mockRejectedValueOnce(new DOMException('Injected quota refusal.', 'QuotaExceededError'));
    await expect(executeBoundedGeometry(host)).resolves.toBeUndefined();
    expect(host.toast).toHaveBeenCalledWith(expect.stringMatching(/this edit was not applied\..*Projects.*about [\d.]+ MB needed/u), 'error', expect.objectContaining({ label: 'Open Projects' }));
    expect(adapter.transform).not.toHaveBeenCalled();
    expect(state.document).toBe(before);
    expect(state.history).toBe(history);
    expect(state.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
    expect(state.releaseDocumentIsolation).toHaveBeenCalledOnce();
  });

  it('rolls back before publication when the transformed targets cannot be verified', async () => {
    const { host, adapter, state, before } = harness();
    adapter.matchesPlan.mockReturnValueOnce(false).mockReturnValueOnce(true);
    await executeBoundedGeometry(host);
    expect(adapter.restoreAsync).toHaveBeenCalledTimes(1);
    expect(state.document).toBe(before);
    expect(state.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
    expect(state.quarantineDocumentIsolation).not.toHaveBeenCalled();
    expect(host.toast).toHaveBeenCalledWith(geometryEditFailedMessage(host.plan.operation), 'error');
  });

  it('quarantines an inexact rollback instead of releasing an editing lease', async () => {
    const { host, adapter, state } = harness();
    adapter.matchesPlan.mockReturnValue(false);
    await executeBoundedGeometry(host);
    expect(state.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
    expect(state.releaseDocumentIsolation).not.toHaveBeenCalled();
    expect(state.quarantineDocumentIsolation).toHaveBeenCalledTimes(1);
    expect(host.toast).toHaveBeenCalledWith(geometryEditRecoveryRequiredMessage(host.plan.operation), 'error');
  });

  it('cancels a long lossy transform and restores the predecessor without adding History', async () => {
    const { host, adapter, state, before } = harness();
    const clock = vi.spyOn(performance, 'now');
    let now = 0;
    clock.mockImplementation(() => {
      now += GEOMETRY_PROGRESS_DELAY_MS + 50;
      return now;
    });
    const cancellableHost = { ...host, busy: vi.fn((_label: string | null, cancel: (() => void) | null) => cancel?.()) };
    adapter.transform.mockImplementation(async (_work, step) => { await step(); });
    try {
      await executeBoundedGeometry(cancellableHost);
      expect(adapter.restoreAsync).toHaveBeenCalledTimes(1);
      expect(state.document).toBe(before);
      expect(state.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
      expect(host.toast).toHaveBeenCalledWith(geometryEditCancelledMessage(host.plan.operation), 'info');
    } finally {
      clock.mockRestore();
    }
  });

  it('a stroke let go just before the photo is locked stops the turn and leaves the photo free', async () => {
    const { host, adapter, state, before } = harness({ kind: 'rotate-90-cw' });
    // Taking the lock writes a waiting stroke, as the store does.
    state.acquireDocumentIsolation.mockImplementation(() => { writeStroke(); return {}; });
    stroke.pending = () => { state.document = { ...before, revision: before.revision + 1 }; };
    await executeBoundedGeometry(host);
    expect(state.quarantineDocumentIsolation).not.toHaveBeenCalled();
    expect(state.acquireDocumentIsolation).not.toHaveBeenCalled();
    expect(adapter.transform).not.toHaveBeenCalled();
    expect(host.toast).toHaveBeenCalledTimes(1);
  });

});

it('refuses a driver allocation limit before isolation, disk capture, mutation, or History', async () => {
  const { host, adapter, state } = harness();
  adapter.validateTargets.mockImplementation(() => { throw new GeometryTextureAllocationError(16320, 12288); });
  await executeBoundedGeometry(host);
  expect(state.acquireDocumentIsolation).not.toHaveBeenCalled();
  expect(adapter.capture).not.toHaveBeenCalled();
  expect(adapter.transform).not.toHaveBeenCalled();
  expect(state.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
});

it('lays Detail over the plain enlarging, again on Redo, and keeps it on storage only', async () => {
  const small = { width: 16, height: 12 };
  const { host, adapter, runtime, state, getRedo, getUndo, getOptions } = harness({ kind: 'scale-image', width: 32, height: 24 }, 1, small);
  const restoreDrawableTiles = vi.fn();
  Object.assign(runtime, { restoreDrawableTiles, readLayerHalfPixelsAsync: () => Promise.resolve({ ...small, data: new Uint16Array(16 * 12 * 4).fill(0x3c00) }) });
  await executeBoundedGeometry({ ...host, detail: 0.5 });
  const white = [['layer-0', 'layer', [{ role: 'resource-color', storage: 'rgba16f-half', x: 0, y: 0, glY: 0, width: 32, height: 24, data: new Uint16Array(32 * 24 * 4).fill(0x3c00) }]]];
  expect(restoreDrawableTiles.mock.calls).toEqual(white);
  expect(adapter.transform.mock.invocationCallOrder[0]).toBeLessThan(restoreDrawableTiles.mock.invocationCallOrder[0]!);
  expect(host.toast).toHaveBeenCalledWith('Resized to 32 × 24 px.', 'success', undefined, undefined, expect.anything());

  const { spillController, disposeRetainedSnapshots } = getOptions() as { spillController: CommandSpillController; disposeRetainedSnapshots: () => void };
  expect(spillController.residentMemoryBytes()).toBe(0);
  getUndo()!();
  runtime.prepareBoundedDocumentGeometry.mockResolvedValue(adapter);
  expect(await spillController.hydrate()).toBe(true);
  restoreDrawableTiles.mockClear();
  getRedo()!();
  expect(restoreDrawableTiles.mock.calls).toEqual(white);
  expect(adapter.transformSync).toHaveBeenCalledTimes(1);
  expect(stored.size).toBe(1);
  disposeRetainedSnapshots();
  await vi.waitFor(() => { expect(stored.size).toBe(0); });
  expect(state.quarantineDocumentIsolation).not.toHaveBeenCalled();

  // Layers kept in 8 bits are enlarged as before, and the closing line says so.
  const plain = harness({ kind: 'scale-image', width: 32, height: 24 }, 1, small);
  await executeBoundedGeometry({ ...plain.host, detail: 0.5, precision: 'uint8' });
  expect(plain.adapter.transform).toHaveBeenCalledTimes(1);
  expect(plain.host.toast).toHaveBeenCalledWith('Resized to 32 × 24 px without Detail, which this device can’t do at this size.', 'success', undefined, undefined, expect.anything());
});
