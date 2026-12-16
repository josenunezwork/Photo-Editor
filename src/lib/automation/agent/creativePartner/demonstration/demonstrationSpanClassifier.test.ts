import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { createExactHistoryRecipeMintWitnessV1, bindHistoryRecipeMintWitnessPlanV1, consumeHistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { classifyDemonstrationSpanV1, selectDemonstrationSuffixV1, type DemonstrationSelectionV1, type DemonstrationSourceSnapshotV1 } from './demonstrationSpanClassifier';

const exposure = { kind: 'exposure' as const, exposureMilliEv: 250 };
const temperature = { kind: 'temperature' as const, temperaturePermille: 180, tintPermille: 0 };
function snapshot(overrides: Partial<DemonstrationSourceSnapshotV1> = {}): DemonstrationSourceSnapshotV1 {
  const state = useEditorStore.getState(), document = state.document!;
  return { document, history: state.history, settled: state.effectDraft === null && state.opacityDraft === null,
    source: { ...creativeAssignmentSourceFixtureV1(), documentId: document.id, revision: document.revision,
      replacementEpoch: state.documentReplacementEpoch, historyEpoch: document.revision, width: document.width, height: document.height },
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
      operations: [{ ...exposure, instanceId: 'exposure-role', scope: { kind: 'whole-photo' } }, { ...temperature, instanceId: 'temperature-role', scope: { kind: 'whole-photo' } }] },
    ownedIds: { strategy: 'masked-adjustment-v1', regionAdjustments: [], protectionLayerId: null, baseLayerId: 'photo', adjustmentLayerId: null, globalEffects: [{ instanceId: 'exposure-role', effectId: 'exposure-node' }, { instanceId: 'temperature-role', effectId: 'temperature-node' }] }, ...overrides };
}
function selection(current = snapshot(), count = 1): DemonstrationSelectionV1 {
  const value = selectDemonstrationSuffixV1(current, count);
  if ('code' in value) throw new Error(`Fixture selection refused: ${value.reason}`);
  return value;
}
const tune = (value: number) => useEditorStore.getState().setEffectParam('photo', 'exposure-node', 'exposure', value);
beforeEach(() => {
  const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 9, height: 5 });
  layer.effects = [mapCreativeAssignmentTreatmentV1(exposure, 'exposure-node')!, mapCreativeAssignmentTreatmentV1(temperature, 'temperature-node')!];
  useEditorStore.getState().setDocument(createDocument({ id: 'demonstration-photo', name: 'Photo', width: 9, height: 5, layers: [layer] }));
});

describe('explicit trusted manual span classification', () => {
  it('reads a native parameter edit without replaying or rewriting the manual command', () => {
    tune(0.5);
    const current = snapshot(), command = current.history.undoStack[0];
    const doSpy = vi.spyOn(command, 'do'), undoSpy = vi.spyOn(command, 'undo');
    expect(classifyDemonstrationSpanV1(selection(current), current)).toMatchObject({ code: 'classified', before: exposure,
      after: { kind: 'exposure', exposureMilliEv: 500 }, commandCount: 1, changed: true });
    expect(useEditorStore.getState().document).toBe(current.document);
    expect(useEditorStore.getState().history).toBe(current.history);
    expect(doSpy).not.toHaveBeenCalled(); expect(undoSpy).not.toHaveBeenCalled();
  });

  it('admits only the global-only shape under the explicit masked strategy', () => {
    tune(0.5); const current = snapshot();
    const ownedIds = { ...current.ownedIds, strategy: 'masked-adjustment-v1' as const, regionAdjustments: [], protectionLayerId: null };
    const global = { ...current, ownedIds };
    expect(classifyDemonstrationSpanV1(selection(global), global)).toMatchObject({ code: 'classified', after: { exposureMilliEv: 500 } });
    const local = { ...global, ownedIds: { ...ownedIds, regionAdjustments: [{ regionId: 'area', layerId: 'adjustment', effects: [] }] } };
    expect(classifyDemonstrationSpanV1(selection(local), local)).toEqual({ code: 'refused', reason: 'unsupported-span' });
    const protectedValue = { ...global, ownedIds: { ...ownedIds, protectionLayerId: 'protected' } };
    expect(classifyDemonstrationSpanV1(selection(protectedValue), protectedValue)).toEqual({ code: 'refused', reason: 'unsupported-span' });
  });

  it('recognizes a native whole-photo adjustment-layer value without moving it onto the source raster', () => {
    const base = createRasterLayer({ id: 'photo', name: 'Photo', width: 9, height: 5 });
    const adjustment = createAdjustmentLayer({ id: 'global-adjustment', name: 'Ask', width: 9, height: 5,
      effects: [mapCreativeAssignmentTreatmentV1(exposure, 'exposure-node')!] });
    useEditorStore.getState().setDocument(createDocument({ id: 'backdrop-photo', name: 'Photo', width: 9, height: 5, layers: [base, adjustment] }));
    useEditorStore.getState().setEffectParam('global-adjustment', 'exposure-node', 'exposure', 0.5);
    const current = snapshot();
    const next = { ...current, ownedIds: { ...current.ownedIds, adjustmentLayerId: 'global-adjustment' } };
    expect(classifyDemonstrationSpanV1(selection(next), next)).toMatchObject({ code: 'classified', before: exposure, after: { exposureMilliEv: 500 } });
    expect(useEditorStore.getState().document!.layers[0].effects).toHaveLength(0);
  });

  it('reads an edit on a photo whose optional fields were cleared by hand', () => {
    const document = useEditorStore.getState().document!;
    useEditorStore.getState().setDocument({ ...document, layers: document.layers.map(layer => ({ ...layer, hasMask: true, maskProperties: undefined })) });
    tune(0.5);
    const current = snapshot();
    expect(classifyDemonstrationSpanV1(selection(current), current)).toMatchObject({ code: 'classified', after: { exposureMilliEv: 500 } });
  });

  it('uses first before and final absolute after across repeated tuning, including exact decimal units', () => {
    tune(0.125); tune(-0.001); tune(0.251);
    expect(classifyDemonstrationSpanV1(selection(snapshot(), 3), snapshot())).toMatchObject({ code: 'classified', before: exposure,
      after: { kind: 'exposure', exposureMilliEv: 251 }, commandCount: 3 });
  });

  it('recognizes a no-net-change span without inventing a new edit', () => {
    tune(0.5); tune(0.25);
    expect(classifyDemonstrationSpanV1(selection(snapshot(), 2), snapshot())).toMatchObject({ code: 'classified', changed: false, before: exposure, after: exposure });
  });

  it('admits temperature with the same exact W1 mapping', () => {
    useEditorStore.getState().setEffectParam('photo', 'temperature-node', 'temperature', -0.12);
    expect(classifyDemonstrationSpanV1(selection(), snapshot())).toMatchObject({ code: 'classified', instanceId: 'temperature-role',
      before: temperature, after: { kind: 'temperature', temperaturePermille: -120, tintPermille: 0 } });
  });

  it('admits the complete eight-command boundary', () => {
    for (let index = 1; index <= 8; index += 1) tune(index / 10);
    expect(classifyDemonstrationSpanV1(selection(snapshot(), 8), snapshot())).toMatchObject({ code: 'classified', commandCount: 8,
      before: exposure, after: { kind: 'exposure', exposureMilliEv: 800 } });
  });

  it('admits the settled drag as one command but refuses its live preview', () => {
    const state = useEditorStore.getState();
    const begun = state.beginEffectParamChange('photo', 'exposure-node');
    expect(begun.status).toBe('started');
    if (begun.status !== 'started') throw new Error('Expected an owned adjustment draft.');
    expect(state.previewEffectParam(begun.token, 'exposure', 0.75).status).toBe('previewed');
    expect(selectDemonstrationSuffixV1(snapshot(), 1)).toMatchObject({ code: 'refused' });
    expect(state.previewEffectParam(begun.token, 'exposure', 1).status).toBe('previewed');
    expect(state.commitEffectParamChange(begun.token)).toMatchObject({ status: 'committed', undoReady: true });
    expect(classifyDemonstrationSpanV1(selection(), snapshot())).toMatchObject({ code: 'classified', before: exposure, after: { kind: 'exposure', exposureMilliEv: 1000 }, commandCount: 1 });
  });

  it.each([0, -1, 9, 1.5, NaN])('refuses invalid selected count %s', count => {
    tune(0.5);
    expect(selectDemonstrationSuffixV1(snapshot(), count)).toEqual({ code: 'refused', reason: 'invalid-selection' });
  });

  it('rejects forged metadata and a copied exact command', () => {
    tune(0.5);
    const current = snapshot(), original = current.history.undoStack[0];
    const forged = { ...original, recipeMintWitness: {} as NonNullable<Command['recipeMintWitness']> };
    for (const command of [forged, { ...original }]) {
      const history = { ...current.history, undoStack: [command] };
      const next = { ...current, history };
      expect(classifyDemonstrationSpanV1(selection(next), next)).toEqual({ code: 'refused', reason: 'missing-provenance' });
    }
  });

  it('rejects duplicate commands and selections that are not the current suffix', () => {
    tune(0.5); tune(0.75);
    const current = snapshot();
    const duplicate = { ...current, history: { ...current.history, undoStack: [current.history.undoStack[1], current.history.undoStack[1]] } };
    expect(classifyDemonstrationSpanV1(selection(duplicate, 2), duplicate)).toEqual({ code: 'refused', reason: 'invalid-selection' });
    expect(classifyDemonstrationSpanV1({ ...selection(current), commands: [current.history.undoStack[0]] }, current)).toEqual({ code: 'refused', reason: 'invalid-selection' });
  });

  it('refuses a trusted agent command even if it looks exactly like manual tuning', () => {
    const before = useEditorStore.getState().document!;
    tune(0.5);
    const current = snapshot(), original = current.history.undoStack[0];
    const witness = createExactHistoryRecipeMintWitnessV1({ type: 'minted-effect-add', scope: 'layer', op: 'exposure', params: { exposure: 0.5, blackLevel: 0 }, opacityBps: 10000 },
      { producer: 'agent-add-effect', parentRecipeId: null, parentRecipeDigest: null, stepIndex: null, supersedesKey: 'exposure-node' }, before);
    bindHistoryRecipeMintWitnessPlanV1(witness, before, current.document);
    const foreign = { ...original, recipeMintWitness: undefined as Command['recipeMintWitness'] };
    foreign.recipeMintWitness = consumeHistoryRecipeMintWitnessV1(witness, before, current.document, foreign) ?? undefined;
    const next = { ...current, history: { ...current.history, undoStack: [foreign] } };
    expect(classifyDemonstrationSpanV1(selection(next), next)).toEqual({ code: 'refused', reason: 'foreign-edit' });
  });

  it('never adopts a matching native node without the assignment ownership mapping', () => {
    tune(0.5);
    const current = snapshot();
    const next = { ...current, ownedIds: { ...current.ownedIds, globalEffects: [] } };
    expect(classifyDemonstrationSpanV1(selection(next), next)).toEqual({ code: 'refused', reason: 'foreign-edit' });
  });

  it('refuses an actual added adjustment even when a host accidentally maps its new node as owned', () => {
    useEditorStore.getState().addAdjustmentLayer('exposure');
    const current = snapshot(), added = current.document.layers.find(layer => layer.type === 'adjustment')!;
    const next = { ...current, ownedIds: { ...current.ownedIds, adjustmentLayerId: added.id, globalEffects: [{ instanceId: 'exposure-role', effectId: added.effects[0].id }] } };
    expect(classifyDemonstrationSpanV1(selection(next), next)).toEqual({ code: 'refused', reason: 'unsupported-span' });
  });

  /**
   * R90 retired `raster-carrier-v1`, so a snapshot naming it is no longer a shape this classifier
   * could ever have been handed — it is a foreign or stale record. It is refused by name, not
   * inspected: a strategy this build cannot compile says nothing reliable about where a native
   * value lives, and answering `classified` would bind a demonstration to a graph that is not there.
   */
  it('refuses an owned graph naming the retired raster-carrier strategy', () => {
    tune(0.5); const current = snapshot();
    const next = { ...current, ownedIds: { ...current.ownedIds, strategy: 'raster-carrier-v1' as unknown as 'masked-adjustment-v1' } };
    expect(classifyDemonstrationSpanV1(selection(next), next)).toEqual({ code: 'refused', reason: 'unsupported-span' });
  });

  it('rejects a compound operator witness whose successor also changes foreign metadata', () => {
    const before = useEditorStore.getState().document!; tune(0.5);
    const current = snapshot();
    const successor = { ...current.document, name: 'Unrelated rename' };
    const command: Command = { label: 'Change effect parameter', do: vi.fn(), undo: vi.fn() };
    const witness = createExactHistoryRecipeMintWitnessV1({ type: 'minted-effect-add', scope: 'layer', op: 'exposure', params: { exposure: 0.5, blackLevel: 0 }, opacityBps: 10000 },
      { producer: 'operator-add-effect', parentRecipeId: null, parentRecipeDigest: null, stepIndex: null, supersedesKey: 'exposure-node' }, before);
    bindHistoryRecipeMintWitnessPlanV1(witness, before, successor);
    command.recipeMintWitness = consumeHistoryRecipeMintWitnessV1(witness, before, successor, command) ?? undefined;
    const next = { ...current, document: successor, history: { ...current.history, undoStack: [command] } };
    expect(classifyDemonstrationSpanV1(selection(next), next)).toEqual({ code: 'refused', reason: 'unsupported-span' });
    expect(command.do).not.toHaveBeenCalled(); expect(command.undo).not.toHaveBeenCalled();
  });

  // ADR 0099: a person's own manual exposure is admitted on the native range (−8…8 stops); past it is out of catalog.
  it.each([0.2505, 8.001, Infinity])('refuses nonrepresentable or out-of-catalog exposure %s', value => {
    tune(value);
    expect(classifyDemonstrationSpanV1(selection(), snapshot())).toMatchObject({ code: 'refused' });
  });

  it('refuses fixed parameter and opacity changes, rather than claiming only exposure changed', () => {
    useEditorStore.getState().setEffectParam('photo', 'exposure-node', 'blackLevel', 0.1);
    expect(classifyDemonstrationSpanV1(selection(), snapshot())).toEqual({ code: 'refused', reason: 'unsupported-value' });
    useEditorStore.getState().setEffectOpacity('photo', 'temperature-node', 0.5);
    expect(classifyDemonstrationSpanV1(selection(), snapshot())).toEqual({ code: 'refused', reason: 'unsupported-span' });
  });

  it('rejects mixed roles and any brush command without losing either manual edit', () => {
    tune(0.5); useEditorStore.getState().setEffectParam('photo', 'temperature-node', 'temperature', 0.2);
    expect(classifyDemonstrationSpanV1(selection(snapshot(), 2), snapshot())).toEqual({ code: 'refused', reason: 'unsupported-span' });
    const current = snapshot();
    const brush: Command = { label: 'Change effect parameter', do: vi.fn(), undo: vi.fn(), icon: 'brush' };
    const next = { ...current, history: { ...current.history, undoStack: [...current.history.undoStack, brush] } };
    expect(classifyDemonstrationSpanV1(selection(next, 2), next)).toEqual({ code: 'refused', reason: 'missing-provenance' });
    expect(useEditorStore.getState().history).toBe(current.history); expect(brush.do).not.toHaveBeenCalled();
  });

  it('invalidates old selection through native Undo/Redo ABA even if the document returns', () => {
    tune(0.5);
    const chosen = selection();
    useEditorStore.getState().undo(); useEditorStore.getState().redo();
    expect(classifyDemonstrationSpanV1(chosen, snapshot())).toEqual({ code: 'refused', reason: 'stale-source' });
    expect(useEditorStore.getState().document?.layers[0].effects[0].params.exposure).toBe(0.5);
  });

  it.each(['historyEpoch', 'replacementEpoch', 'resourceGeneration', 'rendererGeneration'] as const)('refuses changed %s', key => {
    tune(0.5);
    const current = snapshot(), chosen = selection(current);
    expect(classifyDemonstrationSpanV1(chosen, { ...current, source: { ...current.source, [key]: current.source[key] + 1 } })).toEqual({ code: 'refused', reason: 'stale-source' });
  });

  it('refuses active redo branches, cleared history and source replacement', () => {
    tune(0.5); tune(0.75);
    const chosen = selection();
    useEditorStore.getState().undo();
    expect(selectDemonstrationSuffixV1(snapshot(), 1)).toEqual({ code: 'refused', reason: 'busy' });
    useEditorStore.getState().redo(); useEditorStore.getState().clearHistory();
    expect(classifyDemonstrationSpanV1(chosen, snapshot())).toEqual({ code: 'refused', reason: 'stale-source' });
    useEditorStore.getState().setDocument({ ...useEditorStore.getState().document! });
    expect(classifyDemonstrationSpanV1(chosen, snapshot())).toEqual({ code: 'refused', reason: 'stale-source' });
  });
});
