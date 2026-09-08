import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { DemonstrationSourceSnapshotV1 } from '@/lib/automation/agent/creativePartner/demonstration/demonstrationSpanClassifier';
import { createDemonstrationCoordinatorV1, type DemonstrationHostPortV1 } from './demonstrationCoordinator';

function snapshot(): DemonstrationSourceSnapshotV1 {
  const state = useEditorStore.getState(), document = state.document!;
  return { document, history: state.history, settled: true,
    source: { ...creativeAssignmentSourceFixtureV1(), documentId: document.id, revision: document.revision, width: document.width, height: document.height,
      historyEpoch: document.revision, replacementEpoch: state.documentReplacementEpoch },
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
      operations: [{ kind: 'exposure', exposureMilliEv: 250, scope: { kind: 'whole-photo' }, instanceId: 'owned-exposure' }] },
    ownedIds: { strategy: 'masked-adjustment-v1', regionAdjustments: [], protectionLayerId: null, baseLayerId: 'photo', adjustmentLayerId: null, globalEffects: [{ instanceId: 'owned-exposure', effectId: 'exposure' }] } };
}
beforeEach(() => {
  const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 9, height: 5 });
  layer.effects = [mapCreativeAssignmentTreatmentV1({ kind: 'exposure', exposureMilliEv: 250 }, 'exposure')!];
  useEditorStore.getState().setDocument(createDocument({ id: 'manual-photo', name: 'Photo', width: 9, height: 5, layers: [layer] }));
  useEditorStore.getState().setEffectParam('photo', 'exposure', 'exposure', 0.5);
});
function pendingPort() {
  let settle!: (value: Awaited<ReturnType<DemonstrationHostPortV1['prepare']>>) => void;
  const prepare = vi.fn<DemonstrationHostPortV1['prepare']>(() => new Promise(resolve => { settle = resolve; }));
  const capture = vi.fn(snapshot);
  const coordinator = createDemonstrationCoordinatorV1({ snapshot: capture, prepare });
  return { coordinator, capture, prepare, settle: () => settle({ code: 'proposed' }) };
}
describe('explicit demonstration lifecycle', () => {
  it('does no passive capture and never prepares until the exact current review is chosen', async () => {
    const { coordinator, capture, prepare, settle } = pendingPort();
    expect(capture).not.toHaveBeenCalled(); expect(prepare).not.toHaveBeenCalled();
    coordinator.select(1);
    const view = coordinator.getView(), before = snapshot();
    expect(view.example).toMatchObject({ after: { exposureMilliEv: 500 } });
    expect(JSON.stringify(view)).not.toContain('undoStack');
    expect(JSON.stringify(view)).not.toContain('layers');
    await coordinator.propose('forged-review'); expect(prepare).not.toHaveBeenCalled();
    coordinator.explain(view.reviewId!, 'Carry this light forward');
    const work = coordinator.propose(view.reviewId!);
    void coordinator.propose(view.reviewId!);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare.mock.calls[0][0]).toMatchObject({ application: 'reconcile-owned-absolute', manualResult: 'already-applied' });
    settle(); await work;
    expect(coordinator.getView().phase).toBe('proposed');
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  it.each(['stop', 'dismiss', 'dispose'] as const)('%s aborts pending work and ignores late success without reverting the manual edit', async action => {
    const { coordinator, prepare, settle } = pendingPort(); coordinator.select(1);
    const before = snapshot(), work = coordinator.propose(coordinator.getView().reviewId!);
    coordinator[action](); const afterCancel = coordinator.getView();
    expect(prepare.mock.calls[0][1].aborted).toBe(true);
    settle(); await work;
    expect(coordinator.getView()).toBe(afterCancel);
    expect(useEditorStore.getState().document).toBe(before.document); expect(useEditorStore.getState().history).toBe(before.history);
  });

  it('refuses old selection after native Undo/Redo before preparation', async () => {
    const { coordinator, prepare } = pendingPort(); coordinator.select(1);
    const review = coordinator.getView().reviewId!;
    useEditorStore.getState().undo(); useEditorStore.getState().redo();
    await coordinator.propose(review);
    expect(prepare).not.toHaveBeenCalled(); expect(coordinator.getView()).toMatchObject({ phase: 'refused', refusal: { origin: 'demonstration', reason: 'stale-source' } });
    expect(useEditorStore.getState().document?.layers[0].effects[0].params.exposure).toBe(0.5);
  });

  it('does not announce a ready direction after a manual source change during preparation', async () => {
    const { coordinator, settle } = pendingPort(); coordinator.select(1);
    const work = coordinator.propose(coordinator.getView().reviewId!);
    useEditorStore.getState().setEffectParam('photo', 'exposure', 'exposure', 0.75);
    settle(); await work;
    expect(coordinator.getView()).toMatchObject({ phase: 'refused', refusal: { origin: 'demonstration', reason: 'stale-source' } });
    expect(useEditorStore.getState().document?.layers[0].effects[0].params.exposure).toBe(0.75);
  });

  it('supersedes a pending review when another span is explicitly selected', async () => {
    const { coordinator, prepare, settle } = pendingPort(); coordinator.select(1);
    const oldId = coordinator.getView().reviewId!, work = coordinator.propose(oldId);
    coordinator.select(1);
    const replacement = coordinator.getView();
    expect(replacement.reviewId).not.toBe(oldId); expect(prepare.mock.calls[0][1].aborted).toBe(true);
    settle(); await work; expect(coordinator.getView()).toBe(replacement);
  });

  it('keeps explanatory words on refusal and handles unavailable native source without replay', async () => {
    const prepare = vi.fn<DemonstrationHostPortV1['prepare']>(async () => ({ code: 'refused', failure: { origin: 'demonstration', reason: 'unsupported-value' } }));
    const coordinator = createDemonstrationCoordinatorV1({ snapshot, prepare }); coordinator.select(1);
    const id = coordinator.getView().reviewId!; coordinator.explain(id, 'Keep this balance');
    await coordinator.propose(id);
    expect(coordinator.getView()).toMatchObject({ phase: 'refused', explanation: 'Keep this balance', refusal: { origin: 'demonstration', reason: 'unsupported-value' } });
    const unavailable = createDemonstrationCoordinatorV1({ snapshot: () => null, prepare }); unavailable.select(1);
    expect(unavailable.getView().refusal).toEqual({ origin: 'demonstration', reason: 'stale-source' });
  });
  it('keeps a caught preparation-port failure total and assignment-scoped', async () => {
    const prepare = vi.fn<DemonstrationHostPortV1['prepare']>(async () => { throw new Error('port fault'); });
    const coordinator = createDemonstrationCoordinatorV1({ snapshot, prepare }); coordinator.select(1);
    await coordinator.propose(coordinator.getView().reviewId!);
    expect(coordinator.getView()).toMatchObject({ phase: 'refused', refusal: { origin: 'assignment', reason: 'proof-unavailable' } });
  });
  it('retains assignment-scoped recovery returned by preparation', async () => {
    const prepare = vi.fn<DemonstrationHostPortV1['prepare']>(async () => ({ code: 'refused', failure: { origin: 'assignment', reason: 'recovery-required' } }));
    const coordinator = createDemonstrationCoordinatorV1({ snapshot, prepare }); coordinator.select(1);
    await coordinator.propose(coordinator.getView().reviewId!);
    expect(coordinator.getView()).toMatchObject({ phase: 'refused', refusal: { origin: 'assignment', reason: 'recovery-required' } });
  });
});
