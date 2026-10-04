import { vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { DemonstrationSourceSnapshotV1 } from '@/lib/automation/agent/creativePartner/demonstration/demonstrationSpanClassifier';
import { createDemonstrationWorkspaceControllerV1, type DemonstrationWorkspacePortV1 } from './demonstrationWorkspaceController';

/** Real settled native History suffixes; only the private proof/preparation ports are controlled. */
export function demonstrationWorkspaceFixtureV1(onPrepared: () => void = () => {}) {
  const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 9, height: 5 });
  layer.effects = [mapCreativeAssignmentTreatmentV1({ kind: 'exposure', exposureMilliEv: 250 }, 'exposure')!];
  useEditorStore.getState().setDocument(createDocument({ id: 'manual-photo', name: 'Photo', width: 9, height: 5, layers: [layer] }));
  useEditorStore.getState().setEffectParam('photo', 'exposure', 'exposure', 0.5);
  useEditorStore.getState().setEffectParam('photo', 'exposure', 'exposure', 0.75);
  const state = useEditorStore.getState(), document = state.document!;
  const snapshot: DemonstrationSourceSnapshotV1 = { document, history: state.history, settled: true,
    source: { ...creativeAssignmentSourceFixtureV1(), documentId: document.id, revision: document.revision,
      historyEpoch: document.revision, replacementEpoch: state.documentReplacementEpoch },
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
      operations: [{ kind: 'exposure', exposureMilliEv: 250, scope: { kind: 'whole-photo' }, instanceId: 'owned-exposure' }] },
    ownedIds: { strategy: 'masked-adjustment-v1', regionAdjustments: [], protectionLayerId: null,
      baseLayerId: 'photo', adjustmentLayerId: null, globalEffects: [{ instanceId: 'owned-exposure', effectId: 'exposure' }] } };
  const rows = state.history.undoStack.slice().reverse().map((command, index) => ({
    commandId: `command-${index}`, label: command.label, count: index + 1,
  }));
  let invalidate = () => {};
  const port: DemonstrationWorkspacePortV1 = {
    listHistory: vi.fn(() => ({ listId: 'native-list', rows })),
    selectHistory: vi.fn<DemonstrationWorkspacePortV1['selectHistory']>(async () => ({ code: 'selected' })),
    snapshot: vi.fn(() => snapshot),
    prepare: vi.fn<DemonstrationWorkspacePortV1['prepare']>(async () => { onPrepared(); return { code: 'proposed' }; }),
    subscribeInvalidation(listener) { invalidate = listener; return () => {}; },
  };
  return { controller: createDemonstrationWorkspaceControllerV1(port), port, rows, snapshot, invalidate: () => invalidate() };
}
