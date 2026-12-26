import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { executeBoundedGeometry, GEOMETRY_PROGRESS_DELAY_MS, type BoundedGeometryHost } from './boundedGeometryTransaction';
import { useEditorStore } from '@/state/editorStore';
import { GeometryTextureAllocationError } from '@/engine/boundedDocumentGeometry';
import type { Compositor } from '@/engine/Compositor';
import { geometryEditFailedMessage, geometryEditRecoveryRequiredMessage, geometryEditCancelledMessage } from './geometryEditResultCopy';

const command = vi.hoisted(() => ({ label: 'Geometry', do: vi.fn(), undo: vi.fn() }));
const spillMock = vi.hoisted(() => ({
  available: false,
  records: new Map<string, Uint8Array>(),
  seq: 0,
}));
vi.mock('@/state/editorStore', () => ({ useEditorStore: { getState: vi.fn() }, commandPublishedForWitness: () => command,
  commandPublishedForDocument: () => null }));
vi.mock('./pixelOps/regionTileSpillStore', () => ({
  isRegionTileSpillAvailable: () => spillMock.available,
  createRegionTileSpillId: () => `spill-test-${++spillMock.seq}`,
  writeRegionTileSpillRecord: vi.fn(async (id: string, payload: Uint8Array) => {
    if (!spillMock.available) return 'unavailable' as const;
    spillMock.records.set(id, payload.slice());
    return 'opfs' as const;
  }),
  readRegionTileSpillRecord: vi.fn(async (id: string) => spillMock.records.get(id)?.slice() ?? null),
  deleteRegionTileSpillRecord: vi.fn(async (id: string) => { spillMock.records.delete(id); }),
}));

function harness(operation: DocumentGeometryOperation = { kind: 'scale-image', width: 900, height: 750 }, layerCount = 1) {
  const layers = Array.from({ length: layerCount }, (_, index) =>
    createRasterLayer({ id: `layer-${index}`, name: `Photo ${index}`, width: 1200, height: 1000 }),
  );
  const before = createDocument({ name: 'Photo', width: 1200, height: 1000, layers });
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

beforeEach(() => {
  vi.clearAllMocks();
  spillMock.available = false;
  spillMock.records.clear();
  spillMock.seq = 0;
});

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

it('uploads checked Detail pixels, accounts for retained bytes or spills to disk, rolls back upload failures, and keeps progress monotonic', async () => {
  const makeDetailHarness = (targetW: number, targetH: number) => {
    const before = createDocument({
      name: 'Small',
      width: 16,
      height: 12,
      layers: [createRasterLayer({ id: 'photo-1', name: 'Photo', width: 16, height: 12 })],
    });
    const plan = planDocumentGeometry(before, { kind: 'scale-image', width: targetW, height: targetH });
    if (plan.kind !== 'planned') throw new Error('Expected plan.');
    const beforeCp: import('@/engine/boundedDocumentGeometry').GeometryCheckpoint = [];
    const adapter = {
      validateTargets: vi.fn(),
      capture: vi.fn().mockImplementation(async (_plan, step: () => Promise<void>) => {
        await step();
        return beforeCp;
      }),
      transform: vi.fn().mockImplementation(async (work, step: () => Promise<void>, onLayerReplaced?: (count: number) => void) => {
        await step();
        onLayerReplaced?.(work.beforePlan.length);
      }),
      transformSync: vi.fn(),
      matchesPlan: vi.fn(() => true),
      matchesAsync: vi.fn().mockResolvedValue(true),
      restoreAsync: vi.fn().mockResolvedValue(undefined),
      witness: vi.fn(() => () => true),
      matches: vi.fn(() => true),
      restore: vi.fn(),
    };
    const sourcePixels = new Uint8Array(16 * 12 * 4).fill(128);
    const uploadAndVerifyPixelsToLayerChecked = vi.fn(() => true);
    const installLayerPixelsCheckedAsync = vi.fn(async (_layer, _w, _h, _px, opts?: { onProgress?: (f: number) => void }) => {
      opts?.onProgress?.(0.5);
      opts?.onProgress?.(1);
      return true;
    });
    const installPreparedWholeLayerPixelsChecked = vi.fn(() => true);
    const disposeLayerResource = vi.fn();
    const runtime = {
      prepareBoundedDocumentGeometry: vi.fn().mockResolvedValue(adapter),
      createBoundedDocumentGeometry: vi.fn(() => adapter),
      isContextLost: () => false,
      finishBoundedDocumentGeometry: vi.fn(),
      readLayerPixelsSrgbAsync: vi.fn().mockResolvedValue({ width: 16, height: 12, data: sourcePixels }),
      uploadAndVerifyPixelsToLayerChecked,
      installLayerPixelsCheckedAsync,
      installPreparedWholeLayerPixelsChecked,
      disposeLayerResource,
    };
    let redoFn: (() => void) | null = null;
    let undoFn: (() => void) | null = null;
    let commitOptions: Record<string, unknown> | undefined;
    const state = {
      document: before,
      resourceBridge: {},
      history: { estimatedMemoryBytes: 0 },
      acquireDocumentIsolation: vi.fn(() => ({})),
      releaseDocumentIsolation: vi.fn((_token, verify: () => boolean) => { if (!verify()) throw new Error('Invalid publication.'); }),
      quarantineDocumentIsolation: vi.fn(),
      commitCompletedDocumentResourceCommand: vi.fn((_label, _before, after, redo: () => void, undo: () => void, _backups, _bytes, options) => {
        redoFn = redo;
        undoFn = undo;
        commitOptions = options;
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
      detail: 0.5,
      isEditing: () => false,
      pauseRendering: vi.fn(),
      busy: vi.fn(),
      toast: vi.fn(),
    };
    return {
      before, beforeCp, adapter, runtime, state, host,
      uploadAndVerifyPixelsToLayerChecked, installLayerPixelsCheckedAsync,
      installPreparedWholeLayerPixelsChecked, disposeLayerResource,
      getRedo: () => redoFn, getUndo: () => undoFn, getOptions: () => commitOptions,
    };
  };

  // 1) When disk spill is unavailable, spill.residentMemoryBytes() reports retained Detail bytes honestly.
  const inRam = makeDetailHarness(32, 24);
  const clock = vi.spyOn(performance, 'now');
  let now = 0;
  clock.mockImplementation(() => {
    now += GEOMETRY_PROGRESS_DELAY_MS + 50;
    return now;
  });
  try {
    await executeBoundedGeometry(inRam.host);
  } finally {
    clock.mockRestore();
  }
  expect(inRam.installLayerPixelsCheckedAsync).toHaveBeenCalledTimes(1);
  expect(inRam.installPreparedWholeLayerPixelsChecked).toHaveBeenCalledTimes(1);
  expect(inRam.disposeLayerResource).toHaveBeenCalledTimes(1);
  const percents = vi.mocked(inRam.host.busy).mock.calls
    .map(([label]) => (typeof label === 'string' ? /(\d+)%/u.exec(label)?.[1] : null))
    .filter((value): value is string => value !== null)
    .map(Number);
  expect(percents.length).toBeGreaterThan(1);
  for (let i = 1; i < percents.length; i += 1) {
    expect(percents[i]!).toBeGreaterThanOrEqual(percents[i - 1]!);
  }
  const ramSpill = inRam.getOptions()?.spillController as import('@/state/history').CommandSpillController;
  expect(ramSpill.residentMemoryBytes()).toBe(32 * 24 * 4);
  inRam.getUndo()!();
  expect(inRam.adapter.restore).toHaveBeenLastCalledWith(inRam.beforeCp, expect.any(Function));
  inRam.getRedo()!();
  expect(inRam.uploadAndVerifyPixelsToLayerChecked).toHaveBeenCalledTimes(1);
  inRam.uploadAndVerifyPixelsToLayerChecked.mockReturnValueOnce(false);
  expect(() => inRam.getRedo()!()).toThrow('Detail geometry history upload failed.');

  // 2) When disk spill is available, History keeps 0 B resident and hydrates exact pixels for Redo.
  spillMock.available = true;
  const spilled = makeDetailHarness(32, 24);
  await executeBoundedGeometry(spilled.host);
  const diskSpill = spilled.getOptions()?.spillController as import('@/state/history').CommandSpillController;
  expect(spillMock.records.size).toBe(1);
  expect(diskSpill.residentMemoryBytes()).toBe(0);
  expect(diskSpill.needsHydration()).toBe(true);
  expect(await diskSpill.hydrate()).toBe(true);
  expect(diskSpill.residentMemoryBytes()).toBe(32 * 24 * 4);
  spilled.getRedo()!();
  expect(spilled.uploadAndVerifyPixelsToLayerChecked).toHaveBeenCalledTimes(1);
  await diskSpill.beginSpill();
  expect(diskSpill.residentMemoryBytes()).toBe(0);
  (spilled.getOptions()?.disposeRetainedSnapshots as () => void)();
  await Promise.resolve();
  expect(spillMock.records.size).toBe(0);

  // 3) Checked GPU upload failure rolls back to beforeCheckpoint and cleans up spilled records.
  const failing = makeDetailHarness(32, 24);
  failing.installLayerPixelsCheckedAsync.mockResolvedValueOnce(false);
  failing.uploadAndVerifyPixelsToLayerChecked.mockReturnValueOnce(false);
  await executeBoundedGeometry(failing.host);
  expect(failing.adapter.restoreAsync).toHaveBeenCalledTimes(1);
  expect(failing.state.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
  expect(failing.host.toast).toHaveBeenCalledWith(geometryEditFailedMessage(failing.host.plan.operation), 'error');
  expect(spillMock.records.size).toBe(0);

  // 4) Mixed-axis resize (enlarge width, shrink height) skips Detail and uses GPU resampling alone.
  const mixed = makeDetailHarness(32, 6);
  await executeBoundedGeometry(mixed.host);
  expect(mixed.installLayerPixelsCheckedAsync).not.toHaveBeenCalled();
  expect(mixed.uploadAndVerifyPixelsToLayerChecked).not.toHaveBeenCalled();
  expect(mixed.state.commitCompletedDocumentResourceCommand).toHaveBeenCalledTimes(1);
});
