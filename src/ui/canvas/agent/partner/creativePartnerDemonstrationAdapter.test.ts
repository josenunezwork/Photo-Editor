import { describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentSourceFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { DemonstrationSourceSnapshotV1 } from '@/lib/automation/agent/creativePartner/demonstration/demonstrationSpanClassifier';
import type { CreativeAssignmentDemonstrationV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentControllerV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { createCreativePartnerDemonstrationAdapterV1, type CreativePartnerDemonstrationDependenciesV1 } from './creativePartnerDemonstrationAdapter';

async function setup() {
  const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 9, height: 5 });
  layer.effects = [mapCreativeAssignmentTreatmentV1({ kind: 'exposure', exposureMilliEv: 250 }, 'exposure')!];
  useEditorStore.getState().setDocument(createDocument({ id: 'manual-photo', name: 'Photo', width: 9, height: 5, layers: [layer] }));
  const previousDocument = useEditorStore.getState().document!;
  const previousSource = { ...creativeAssignmentSourceFixtureV1(), documentId: previousDocument.id, revision: previousDocument.revision,
    replacementEpoch: useEditorStore.getState().documentReplacementEpoch };
  useEditorStore.getState().setEffectParam('photo', 'exposure', 'exposure', 0.5);
  const state = useEditorStore.getState(), document = state.document!;
  const snapshot: DemonstrationSourceSnapshotV1 = { document, history: state.history, settled: true,
    source: { ...previousSource, revision: document.revision, historyEpoch: 1, sourceDigest: 'b'.repeat(64) },
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: previousSource.sourceDigest, regions: [], protection: null,
      operations: [{ kind: 'exposure', exposureMilliEv: 250, scope: { kind: 'whole-photo' }, instanceId: 'owned-exposure' }] },
    ownedIds: { strategy: 'masked-adjustment-v1', regionAdjustments: [], protectionLayerId: null, baseLayerId: 'photo', adjustmentLayerId: null,
      globalEffects: [{ instanceId: 'owned-exposure', effectId: 'exposure' }] } };
  const graph = { ...snapshot.graph, operations: [{ ...snapshot.graph.operations[0], kind: 'exposure' as const, exposureMilliEv: 500 }] };
  const draft = await createCreativeAssignmentDraftV1({ assignmentId: 'assignment-1', branchId: 'kept-branch', parentBranchId: null, intentRevision: 1, graph: snapshot.graph });
  if (!draft) throw new Error('Invalid fixture');
  const prepared = { code: 'prepared' as const, snapshot, previousSource, baseBranchId: draft.branchId, isCurrent: vi.fn(() => true) };
  type Native = NonNullable<ReturnType<CreativePartnerDemonstrationDependenciesV1['native']>>;
  let recoveryRequired = false;
  const native: Native = { recoveryRequired: vi.fn(() => recoveryRequired), prepareManualDemonstration: vi.fn<Native['prepareManualDemonstration']>(async () => prepared),
    acceptManualDemonstration: vi.fn<Native['acceptManualDemonstration']>(async () => ({ code: 'reconciled', source: snapshot.source, graph })) };
  let view = creativeAssignmentViewFixtureV1({ source: previousSource, sourceStatus: 'changed', currentDraft: draft });
  let demonstration: CreativeAssignmentDemonstrationV1 | null = null;
  let finishImmediately = true;
  const subscribers = new Set<() => void>();
  const assignment: CreativeAssignmentControllerV1 = {
    client: { getReviewedRegions: () => null, getView: () => view, subscribe(listener) { subscribers.add(listener); return () => { subscribers.delete(listener); }; },
      dispatch: vi.fn<CreativeAssignmentControllerV1['client']['dispatch']>(input => {
        if (input.type !== 'accept-demonstration' || !demonstration) return { code: 'refused', reason: 'invalid-input' };
        view = { ...view, source: demonstration.currentSource, sourceStatus: 'current', execution: 'awaiting-choice',
          inputContext: { ...input.context, decisionId: 'no-change', intentRevision: input.context.intentRevision + 1 },
          currentDraft: { ...draft, branchId: `${demonstration.reviewId}-branch`, graph: demonstration.graph }, decision: finishImmediately ? { decisionId: 'no-change', kind: 'no-change', attempt: creativeAssignmentAttemptFixtureV1(), branchIds: [], clauseIds: [], delegatedResolutionAllowed: false } : null };
        for (const listener of subscribers) listener();
        return { code: 'accepted' };
      }) },
    host: { dispose() {}, notify: vi.fn<CreativeAssignmentControllerV1['host']['notify']>(event => {
      if (event.type === 'source-invalidated') { view = { ...view, sourceStatus: 'changed', decision: null }; return; }
      if (event.type !== 'demonstration-ready') return;
      demonstration = event.demonstration;
      view = { ...view, decision: { decisionId: demonstration.reviewId, kind: 'demonstration', attempt: creativeAssignmentAttemptFixtureV1(), branchIds: [draft.branchId], clauseIds: [], delegatedResolutionAllowed: false },
        inputContext: { ...view.inputContext!, decisionId: demonstration.reviewId }, actions: { ...view.actions, 'accept-demonstration': { enabled: true } } };
    }) },
  };
  let invalidate = () => {};
  const renderer = {}, bridge = {};
  const ports: CreativePartnerDemonstrationDependenciesV1 = { native: () => native, assignment,
    readEnvironment: () => { const live = useEditorStore.getState(); return live.document ? { document: live.document, history: live.history, renderer, bridge,
      documentEpoch: live.documentReplacementEpoch, contextGeneration: 1 } : null; },
    subscribeInvalidation(listener) { invalidate = listener; return () => {}; }, reconciled: vi.fn(() => true) };
  return { controller: createCreativePartnerDemonstrationAdapterV1(ports), ports, native, prepared, snapshot, assignment, invalidate: () => invalidate(),
    requireRecovery() { recoveryRequired = true; },
    holdAssignment() { finishImmediately = false; },
    setExecution(execution: typeof view.execution, refusal: typeof view.refusal = null) { view = { ...view, execution, refusal }; for (const listener of subscribers) listener(); },
    globalStop() { view = { ...view, viewRevision: view.viewRevision + 1, execution: 'stopped', refusal: 'cancelled' }; for (const listener of subscribers) listener(); } };
}

describe('private demonstration native and Ask join', () => {
  it('lists actual History without preparing; explicit acceptance consumes the exact native ticket and never changes History', async () => {
    const { controller, native, prepared, snapshot, assignment, ports } = await setup();
    const command = snapshot.history.undoStack[0], run = vi.spyOn(command, 'do');
    controller.open();
    expect(controller.getView().history?.rows[0].label).toBe(command.label);
    expect(native.prepareManualDemonstration).not.toHaveBeenCalled();
    await controller.select(1);
    expect(controller.getView().review.example?.after).toEqual({ kind: 'exposure', exposureMilliEv: 500 });
    expect(native.acceptManualDemonstration).not.toHaveBeenCalled();
    const reviewId = controller.getView().review.reviewId!;
    const first = controller.propose(reviewId); void controller.propose(reviewId); await first;
    expect(native.acceptManualDemonstration).toHaveBeenCalledExactlyOnceWith(prepared, expect.any(AbortSignal));
    expect(ports.reconciled).toHaveBeenCalledOnce();
    expect(assignment.host.notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'demonstration-ready', demonstration: expect.objectContaining({ previousSource: prepared.previousSource, currentSource: snapshot.source, baseBranchId: prepared.baseBranchId }) }));
    expect(assignment.client.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'accept-demonstration' }));
    expect(controller.getView().review.phase).toBe('proposed');
    expect(run).not.toHaveBeenCalled(); expect(useEditorStore.getState().document).toBe(snapshot.document); expect(useEditorStore.getState().history).toBe(snapshot.history);
  });
  it('follows a second explicit manual edit using current canonical lineage and the unchanged private native base', async () => {
    const { controller, native, snapshot, prepared, assignment } = await setup();
    controller.open(); await controller.select(1); await controller.propose(controller.getView().review.reviewId!);
    const firstDraft = assignment.client.getView().currentDraft!;
    expect(firstDraft.branchId).not.toBe(prepared.baseBranchId);
    controller.close();
    useEditorStore.getState().setEffectParam('photo', 'exposure', 'exposure', 0.75);
    assignment.host.notify({ type: 'source-invalidated', available: true });
    const state = useEditorStore.getState();
    const source = { ...snapshot.source, revision: state.document!.revision, historyEpoch: 2, sourceDigest: 'c'.repeat(64) };
    const next = { ...prepared, previousSource: snapshot.source, snapshot: { ...snapshot, source, graph: firstDraft.graph, document: state.document!, history: state.history } };
    vi.mocked(native.prepareManualDemonstration).mockResolvedValue(next);
    const graph = { ...firstDraft.graph, operations: [{ ...firstDraft.graph.operations[0], kind: 'exposure' as const, exposureMilliEv: 750 }] };
    vi.mocked(native.acceptManualDemonstration).mockResolvedValue({ code: 'reconciled', source, graph });
    controller.open(); await controller.select(1); await controller.propose(controller.getView().review.reviewId!);
    expect(controller.getView().review.phase).toBe('proposed');
    expect(native.acceptManualDemonstration).toHaveBeenLastCalledWith(next, expect.any(AbortSignal));
    expect(assignment.host.notify).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'demonstration-ready', demonstration: expect.objectContaining({ baseBranchId: firstDraft.branchId, graph }) }));
    expect(useEditorStore.getState().history).toBe(state.history);
  });
  it('refuses stale list identity after Undo/Redo even when the pixels return', async () => {
    const { controller, native } = await setup(); controller.open();
    useEditorStore.getState().undo(); useEditorStore.getState().redo();
    await controller.select(1);
    expect(native.prepareManualDemonstration).not.toHaveBeenCalled(); expect(native.acceptManualDemonstration).not.toHaveBeenCalled();
    expect(controller.getView().refusal).toEqual({ origin: 'demonstration', reason: 'stale-source' });
  });
  it('refuses copied command metadata before native adoption', async () => {
    const { controller, native } = await setup();
    const history = useEditorStore.getState().history;
    history.undoStack[0] = { ...history.undoStack[0] };
    controller.open(); await controller.select(1);
    expect(controller.getView().review.refusal).toEqual({ origin: 'demonstration', reason: 'missing-provenance' });
    expect(native.acceptManualDemonstration).not.toHaveBeenCalled();
  });
  it('does not register any Ask input when the native owner refuses or has drifted', async () => {
    const { controller, native, assignment } = await setup(); controller.open(); await controller.select(1);
    vi.mocked(native.acceptManualDemonstration).mockResolvedValue({ code: 'refused', reason: 'ownership-changed' });
    await controller.propose(controller.getView().review.reviewId!);
    expect(assignment.host.notify).not.toHaveBeenCalled(); expect(assignment.client.dispatch).not.toHaveBeenCalled();
    expect(controller.getView().review.phase).toBe('refused');
  });
  it.each(['close', 'stop', 'dispose'] as const)('%s aborts a native acceptance and ignores late adoption output', async action => {
    const { controller, native, assignment, snapshot } = await setup();
    controller.open(); await controller.select(1);
    type AcceptResult = Awaited<ReturnType<typeof native.acceptManualDemonstration>>;
    let finish!: (result: AcceptResult) => void;
    vi.mocked(native.acceptManualDemonstration).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const work = controller.propose(controller.getView().review.reviewId!);
    controller[action]();
    expect(vi.mocked(native.acceptManualDemonstration).mock.calls[0][1].aborted).toBe(true);
    finish({ code: 'reconciled', source: snapshot.source, graph: snapshot.graph }); await work;
    expect(assignment.host.notify).not.toHaveBeenCalled(); expect(assignment.client.dispatch).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(snapshot.document); expect(useEditorStore.getState().history).toBe(snapshot.history);
  });
  it('global Ask Stop during native proof aborts adoption and cannot restart Ask from a late result', async () => {
    const { controller, native, assignment, snapshot, globalStop } = await setup(); controller.open(); await controller.select(1);
    let finish!: (value: Awaited<ReturnType<typeof native.acceptManualDemonstration>>) => void;
    vi.mocked(native.acceptManualDemonstration).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const work = controller.propose(controller.getView().review.reviewId!); globalStop();
    expect(vi.mocked(native.acceptManualDemonstration).mock.calls[0][1].aborted).toBe(true);
    finish({ code: 'reconciled', source: snapshot.source, graph: snapshot.graph }); await work;
    expect(assignment.host.notify).not.toHaveBeenCalled(); expect(assignment.client.dispatch).not.toHaveBeenCalled();
    expect(assignment.client.getView().execution).toBe('stopped');
  });
  it('global Stop retires staged choices while preserving the issued ticket for native stopped classification', async () => {
    const { controller, native, assignment, snapshot, globalStop } = await setup();
    controller.open(); await controller.select(1);
    const reviewId = controller.getView().review.reviewId!, checkedRange = controller.getView().checkedRange;
    let finish!: (value: Awaited<ReturnType<typeof native.acceptManualDemonstration>>) => void;
    vi.mocked(native.acceptManualDemonstration).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const work = controller.propose(reviewId);
    globalStop(); controller.retireStagingForStop();
    expect(vi.mocked(native.acceptManualDemonstration).mock.calls[0][1].aborted).toBe(true);
    expect(controller.getView()).toMatchObject({ stagedRange: null, checkedRange, rangeMatches: false,
      noteRecovery: null, working: true, review: { phase: 'preparing', reviewId } });
    await controller.select(1); expect(native.prepareManualDemonstration).toHaveBeenCalledOnce();
    finish({ code: 'reconciled', source: snapshot.source, graph: snapshot.graph }); await work;
    expect(controller.getView()).toMatchObject({ working: false, stagedRange: null, review: { phase: 'stopped', refusal: null } });
    expect(assignment.host.notify).not.toHaveBeenCalled(); expect(assignment.client.dispatch).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(snapshot.document); expect(useEditorStore.getState().history).toBe(snapshot.history);
  });
  it('rejects a native result that substitutes a different graph before any Ask registration', async () => {
    const { controller, native, snapshot, assignment } = await setup(); controller.open(); await controller.select(1);
    vi.mocked(native.acceptManualDemonstration).mockResolvedValue({ code: 'reconciled', source: snapshot.source, graph: snapshot.graph });
    await controller.propose(controller.getView().review.reviewId!);
    expect(controller.getView().review.refusal).toEqual({ origin: 'demonstration', reason: 'stale-source' }); expect(assignment.host.notify).not.toHaveBeenCalled();
  });
  it('source invalidation clears review without auto-selecting a new edit', async () => {
    const { controller, native, invalidate } = await setup(); controller.open(); await controller.select(1);
    useEditorStore.getState().setEffectParam('photo', 'exposure', 'exposure', 0.75); invalidate();
    expect(controller.getView()).toMatchObject({ selectedCount: null, refusal: { origin: 'demonstration', reason: 'stale-source' } });
    expect(native.prepareManualDemonstration).toHaveBeenCalledOnce(); expect(native.acceptManualDemonstration).not.toHaveBeenCalled();
  });
  it('latches native recovery through close, invalidation, and stale History without a second native preparation', async () => {
    const { controller, native, requireRecovery } = await setup(); controller.open();
    requireRecovery(); useEditorStore.getState().undo(); useEditorStore.getState().redo();
    await controller.select(1);
    expect(controller.getView().refusal).toEqual({ origin: 'demonstration', reason: 'stale-source' });
    expect(native.prepareManualDemonstration).not.toHaveBeenCalled();
    controller.close(); controller.open();
    expect(controller.getView()).toMatchObject({ history: null, refusal: { origin: 'assignment', reason: 'recovery-required' } });
    await controller.select(1);
    expect(native.prepareManualDemonstration).not.toHaveBeenCalled();
  });
  it('orders stale History before a throwing prepared ticket and maps a current ticket fault to proof-unavailable', async () => {
    const { controller, native, prepared } = await setup();
    const throwing = { ...prepared, isCurrent: vi.fn(() => { throw new Error('context lost'); }) };
    vi.mocked(native.prepareManualDemonstration).mockResolvedValue(throwing);
    controller.open(); await controller.select(1);
    expect(controller.getView().refusal).toEqual({ origin: 'assignment', reason: 'proof-unavailable' });

    const second = await setup(); let finish!: (value: typeof throwing) => void;
    vi.mocked(second.native.prepareManualDemonstration).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    second.controller.open(); const selecting = second.controller.select(1);
    useEditorStore.getState().undo(); useEditorStore.getState().redo(); finish(throwing); await selecting;
    expect(second.controller.getView().refusal).toEqual({ origin: 'demonstration', reason: 'stale-source' });
  });
  it('keeps one guarded demonstration pending through Pause and Continue', async () => {
    const { controller, native, setExecution } = await setup(); controller.open(); await controller.select(1);
    const paused = controller.propose(controller.getView().review.reviewId!);
    expect(native.acceptManualDemonstration).toHaveBeenCalledOnce();
    setExecution('paused');
    expect(controller.getView().review.phase).toBe('preparing');
    setExecution('idle'); await paused;
    expect(controller.getView().review.phase).toBe('proposed');
  });
  it('resolves a stopped assignment terminally without a rebindable proposal', async () => {
    const { controller, native, globalStop, setExecution, holdAssignment } = await setup(); holdAssignment(); controller.open(); await controller.select(1);
    const stopped = controller.propose(controller.getView().review.reviewId!);
    expect(native.acceptManualDemonstration).toHaveBeenCalledOnce();
    await Promise.resolve(); await Promise.resolve();
    globalStop(); await stopped;
    expect(controller.getView().review.phase).toBe('stopped');
    setExecution('idle');
    expect(controller.getView().review.phase).toBe('stopped');
  });
});
