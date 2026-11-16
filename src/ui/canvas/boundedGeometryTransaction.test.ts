import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { executeBoundedGeometry, type BoundedGeometryHost } from './boundedGeometryTransaction';
import { useEditorStore } from '@/state/editorStore';
import { GeometryTextureAllocationError } from '@/engine/boundedDocumentGeometry';
import type { Compositor } from '@/engine/Compositor';
import { geometryEditCancelledMessage, geometryEditFailedMessage, geometryEditRecoveryRequiredMessage } from './geometryEditCopy';

vi.mock('@/state/editorStore', () => ({ useEditorStore: { getState: vi.fn() } }));

function harness() {
  const before = createDocument({ name: 'Photo', width: 1200, height: 1000, layers: [createRasterLayer({ name: 'Photo', width: 1200, height: 1000 })] });
  const plan = planDocumentGeometry(before, { kind: 'flip-horizontal' });
  if (plan.kind !== 'planned') throw new Error('Expected plan.');
  const checkpoint: import('@/engine/boundedDocumentGeometry').GeometryCheckpoint = [];
  const adapter = { validateTargets: vi.fn(), capture: vi.fn().mockResolvedValue(checkpoint), transform: vi.fn().mockResolvedValue(undefined), matchesAsync: vi.fn().mockResolvedValue(true),
    restoreAsync: vi.fn().mockResolvedValue(undefined), witness: vi.fn(() => () => true), matches: vi.fn(() => true), restore: vi.fn() };
  const runtime = { prepareBoundedDocumentGeometry: vi.fn().mockResolvedValue(adapter), isContextLost: () => false, finishBoundedDocumentGeometry: vi.fn() };
  const state = { document: before, resourceBridge: {}, history: { estimatedMemoryBytes: 0 },
    acquireDocumentIsolation: vi.fn(() => ({})), releaseDocumentIsolation: vi.fn((_token, verify: () => boolean) => { if (!verify()) throw new Error('Invalid publication.'); }),
    quarantineDocumentIsolation: vi.fn(), commitCompletedDocumentResourceCommand: vi.fn((_label, _before, after) => { state.document = { ...after, revision: before.revision + 1 }; return {}; }) };
  vi.mocked(useEditorStore.getState).mockImplementation(() => state as unknown as ReturnType<typeof useEditorStore.getState>);
  const host: BoundedGeometryHost = { runtime: runtime as unknown as Compositor, precision: 'float16', currentRuntime: () => runtime as unknown as Compositor,
    plan, isEditing: () => false, pauseRendering: vi.fn(), busy: vi.fn(), toast: vi.fn() };
  return { host, adapter, state, before };
}

beforeEach(() => vi.clearAllMocks());

describe('bounded geometry transaction publication and recovery', () => {
  it('publishes exactly one command after disk capture, transformation and exact verification', async () => {
    const { host, adapter, state } = harness();
    await executeBoundedGeometry(host);
    expect(adapter.capture).toHaveBeenCalledTimes(2);
    expect(state.commitCompletedDocumentResourceCommand).toHaveBeenCalledTimes(1);
    expect(adapter.matchesAsync.mock.invocationCallOrder[0]).toBeLessThan(state.commitCompletedDocumentResourceCommand.mock.invocationCallOrder[0]!);
    expect(state.releaseDocumentIsolation).toHaveBeenCalledTimes(1);
    expect(state.quarantineDocumentIsolation).not.toHaveBeenCalled();
    expect(host.pauseRendering).toHaveBeenLastCalledWith(false);
  });
  it('rolls back before publication when the transformed pixels cannot be verified', async () => {
    const { host, adapter, state, before } = harness();
    adapter.matchesAsync.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await executeBoundedGeometry(host);
    expect(adapter.restoreAsync).toHaveBeenCalledTimes(1);
    expect(state.document).toBe(before);
    expect(state.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
    expect(state.quarantineDocumentIsolation).not.toHaveBeenCalled();
    expect(host.toast).toHaveBeenCalledWith(geometryEditFailedMessage(host.plan.operation), 'error');
  });
  it('quarantines an inexact rollback instead of releasing an editing lease', async () => {
    const { host, adapter, state } = harness();
    adapter.matchesAsync.mockResolvedValue(false);
    await executeBoundedGeometry(host);
    expect(state.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
    expect(state.releaseDocumentIsolation).not.toHaveBeenCalled();
    expect(state.quarantineDocumentIsolation).toHaveBeenCalledTimes(1);
    expect(host.toast).toHaveBeenCalledWith(geometryEditRecoveryRequiredMessage(host.plan.operation), 'error');
  });
  it('cancels a long transform and restores the predecessor without adding History', async () => {
    const { host, adapter, state, before } = harness();
    const clock = vi.spyOn(performance, 'now');
    let now = 0;
    clock.mockImplementation(() => now += 400);
    const cancellableHost = { ...host, busy: vi.fn((_label: string | null, cancel: (() => void) | null) => cancel?.()) };
    adapter.transform.mockImplementation(async (_work, step) => { await step(); });
    try {
      await executeBoundedGeometry(cancellableHost);
      expect(adapter.restoreAsync).toHaveBeenCalledTimes(1);
      expect(state.document).toBe(before);
      expect(state.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
      expect(host.toast).toHaveBeenCalledWith(geometryEditCancelledMessage(host.plan.operation), 'info');
    } finally { clock.mockRestore(); }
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
