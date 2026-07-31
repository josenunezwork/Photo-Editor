import { beforeEach, describe, expect, it } from 'vitest';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { createBlankDocument } from '@/model/Document';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import { createHistoryState, type HistoryState } from '@/state/history';
import { consumeAgentCheckedLocalInvariantV1, mintAgentCheckedLocalInvariantV1, type AgentCheckedLocalInvariantCapabilityV1, type AgentCheckedLocalInvariantKindV1, type AgentCheckedLocalTargetV1 } from './agentCheckedLocalInvariantProof';

const before = () => createBlankDocument(20, 20, 'Before');
const target = (value: number | boolean) => ({ binding: 'layer:0', identity: {}, value });
function planned(document: ReturnType<typeof before>, opacity: number) { return { ...document, layers: document.layers.map((layer, index) => index === 0 ? { ...layer, opacity } : layer) }; }
function token(value = 1, expectedValue = 0.4) { const document = before(); const plannedAfter = planned(document, expectedValue); const minted = mintAgentCheckedLocalInvariantV1({ kind: 'set-layer-opacity', before: document, plannedAfter, historyBefore: createHistoryState(), target: { binding: 'layer:0', identity: document.layers[0]!, value }, expectedValue, label: 'Agent-Layer-Properties' }); expect(minted).not.toBeNull(); return { document, capability: minted!, target: target(value) }; }

beforeEach(() => {
  useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Checked local invariant'));
});

type StoreTransition = Readonly<{
  before: ReturnType<typeof before>;
  plannedAfter: ReturnType<typeof before>;
  historyBefore: HistoryState;
  capability: AgentCheckedLocalInvariantCapabilityV1;
  sourceTarget: AgentCheckedLocalTargetV1;
  currentTarget: AgentCheckedLocalTargetV1;
}>;

function storeTransition(kind: AgentCheckedLocalInvariantKindV1): StoreTransition {
  const stateBefore = useEditorStore.getState();
  const beforeDocument = stateBefore.document;
  if (!beforeDocument) throw new Error('Expected a store document');
  const beforeLayer = beforeDocument.layers[0];
  if (!beforeLayer) throw new Error('Expected a raster layer');

  const expectedValue = kind === 'set-layer-opacity' ? 0.4 : false;
  const binding = kind === 'set-effect-enabled' ? 'layer:0:effect:0' : 'layer:0';
  const effect = kind === 'set-effect-enabled' ? createAdjustmentNode('sepia') : null;
  const sourceEffects = effect ? [effect] : beforeLayer.effects;
  const sourceLayer = sourceEffects === beforeLayer.effects ? beforeLayer : { ...beforeLayer, effects: sourceEffects };
  const sourceDocument = sourceLayer === beforeLayer ? beforeDocument : { ...beforeDocument, layers: [sourceLayer] };
  if (sourceDocument !== beforeDocument) {
    useEditorStore.getState().setDocument(sourceDocument);
  }
  const exactStateBefore = useEditorStore.getState();
  const beforeValue = kind === 'set-layer-opacity' ? sourceLayer.opacity : kind === 'set-layer-visibility' ? sourceLayer.visible : sourceLayer.effects[0]?.enabled;
  if (beforeValue === undefined || beforeValue === expectedValue) throw new Error('Unexpected source value');
  const plannedLayer = kind === 'set-layer-opacity'
    ? { ...sourceLayer, opacity: expectedValue as number }
    : kind === 'set-layer-visibility'
      ? { ...sourceLayer, visible: expectedValue as boolean }
      : { ...sourceLayer, effects: [{ ...sourceLayer.effects[0], enabled: expectedValue as boolean }] };
  const plannedAfter = { ...sourceDocument, layers: [plannedLayer] };
  const sourceTarget: AgentCheckedLocalTargetV1 = {
    binding,
    identity: kind === 'set-effect-enabled' ? sourceLayer.effects[0]! : sourceLayer,
    value: beforeValue,
    ...(kind === 'set-effect-enabled' ? { effectBinding: binding, effectIdentity: sourceLayer.effects[0]! } : {}),
  };
  const capability = mintAgentCheckedLocalInvariantV1({
    kind,
    before: sourceDocument,
    plannedAfter,
    historyBefore: exactStateBefore.history,
    target: sourceTarget,
    expectedValue,
    label: 'Agent-Layer-Properties',
  });
  if (!capability) throw new Error(`Expected ${kind} capability`);
  return {
    before: sourceDocument,
    plannedAfter,
    historyBefore: exactStateBefore.history,
    capability,
    sourceTarget,
    currentTarget: {
      ...sourceTarget,
      identity: kind === 'set-effect-enabled' ? plannedLayer.effects[0]! : plannedLayer,
      value: expectedValue,
      ...(kind === 'set-effect-enabled' ? { effectIdentity: plannedLayer.effects[0]! } : {}),
    },
  };
}

function publishAndConsume(transition: StoreTransition, override: Partial<Parameters<typeof consumeAgentCheckedLocalInvariantV1>[1]> = {}) {
  const witness = useEditorStore.getState().commitDocumentChange('Agent-Layer-Properties', transition.before, transition.plannedAfter);
  const stateAfter = useEditorStore.getState();
  const after = stateAfter.document;
  if (!after || !witness) throw new Error('Expected published store transition');
  return consumeAgentCheckedLocalInvariantV1(transition.capability, {
    after,
    published: after,
    historyAfter: stateAfter.history,
    witness,
    undoAvailable: stateAfter.history.undoStack.length > 0,
    command: commandPublishedForDocument(after),
    target: transition.currentTarget,
    ...override,
  });
}

describe('checked-local invariant capabilities', () => {
  it('does not mint no-op or malformed capabilities', () => {
    const document = before(); const plannedAfter = planned(document, 0.4); expect(mintAgentCheckedLocalInvariantV1({ kind: 'set-layer-opacity', before: document, plannedAfter, historyBefore: createHistoryState(), target: target(0.4), expectedValue: 0.4, label: 'Agent-Layer-Properties' })).toBeNull();
    expect(mintAgentCheckedLocalInvariantV1({ kind: 'set-layer-opacity', before: document, plannedAfter, historyBefore: createHistoryState(), target: { ...target(1), binding: 'bad binding' }, expectedValue: 0.4, label: 'Agent-Layer-Properties' })).toBeNull();
  });
  it.each(['unchanged old history', 'ABA clone', 'unrelated command', 'no-op value'])("fails closed for %s", (_case) => {
    const { document, capability } = token(); const after = { ...document, revision: document.revision + 1 };
    expect(consumeAgentCheckedLocalInvariantV1(capability, { after, published: after, historyAfter: createHistoryState(), witness: { documentId: document.id, revision: document.revision + 1 }, undoAvailable: true, command: null, target: target(0.4) })).toMatchObject({ outcome: 'attention-required', reason: 'native-command-unproven' });
  });
  it('rejects forged input and replay', () => {
    const { document, capability } = token(); const after = { ...document, revision: document.revision + 1 };
    expect(consumeAgentCheckedLocalInvariantV1({} as never, { after, published: after, historyAfter: createHistoryState(), witness: null, undoAvailable: true, command: null, target: target(0.4) })).toMatchObject({ reason: 'already-consumed' });
    consumeAgentCheckedLocalInvariantV1(capability, { after, published: after, historyAfter: createHistoryState(), witness: null, undoAvailable: true, command: null, target: target(0.4) });
    expect(consumeAgentCheckedLocalInvariantV1(capability, { after, published: after, historyAfter: createHistoryState(), witness: null, undoAvailable: true, command: null, target: target(0.4) })).toMatchObject({ reason: 'already-consumed' });
  });

  it.each([
    ['set-layer-opacity', 0.4],
    ['set-layer-visibility', false],
    ['set-effect-enabled', false],
  ] as const)('proves a real store-published %s transition with exact command, history, witness, and Undo', (kind, expected) => {
    const transition = storeTransition(kind);
    const proof = publishAndConsume(transition);
    expect(proof).toEqual({ outcome: 'proven', kind, revisionAfter: 2 });
    const state = useEditorStore.getState();
    expect(state.document?.revision).toBe(2);
    expect(state.history.undoStack).toHaveLength(1);
    expect(state.history.undoStack[0]?.label).toBe('Agent-Layer-Properties');
    expect(commandPublishedForDocument(state.document)).toBe(state.history.undoStack[0]);
    if (kind === 'set-layer-opacity') expect(state.document?.layers[0]?.opacity).toBe(expected);
    if (kind === 'set-layer-visibility') expect(state.document?.layers[0]?.visible).toBe(expected);
    if (kind === 'set-effect-enabled') expect(state.document?.layers[0]?.effects[0]?.enabled).toBe(expected);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(transition.before);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
  });

  it('rejects a planned multi-field change before any authority is minted', () => {
    const document = useEditorStore.getState().document;
    if (!document) throw new Error('Expected document');
    const layer = document.layers[0];
    if (!layer) throw new Error('Expected layer');
    const plannedAfter = { ...document, layers: [{ ...layer, opacity: 0.4, visible: false }] };
    expect(mintAgentCheckedLocalInvariantV1({
      kind: 'set-layer-opacity', before: document, plannedAfter,
      historyBefore: useEditorStore.getState().history,
      target: { binding: 'layer:0', identity: layer, value: layer.opacity }, expectedValue: 0.4,
      label: 'Agent-Layer-Properties',
    })).toBeNull();
  });

  it('rejects extra layer keys, arbitrary identities, and mismatched bindings', () => {
    const document = useEditorStore.getState().document;
    if (!document) throw new Error('Expected document');
    const layer = document.layers[0];
    if (!layer) throw new Error('Expected layer');
    const plannedAfter = { ...document, layers: [{ ...layer, opacity: 0.4, unexpected: true }] };
    const base = {
      kind: 'set-layer-opacity' as const,
      before: document,
      plannedAfter,
      historyBefore: useEditorStore.getState().history,
      expectedValue: 0.4,
      label: 'Agent-Layer-Properties',
    };
    expect(mintAgentCheckedLocalInvariantV1({ ...base, target: { binding: 'layer:0', identity: layer, value: layer.opacity } })).toBeNull();
    expect(mintAgentCheckedLocalInvariantV1({ ...base, target: { binding: 'layer:0', identity: {}, value: layer.opacity } })).toBeNull();
    expect(mintAgentCheckedLocalInvariantV1({ ...base, target: { binding: 'layer:9', identity: layer, value: layer.opacity } })).toBeNull();
    expect(mintAgentCheckedLocalInvariantV1({ ...base, target: { binding: 'layer:0:effect:0', identity: layer, value: layer.opacity } })).toBeNull();
  });

  it('rejects opacity NaN, infinities, and out-of-range values', () => {
    const document = useEditorStore.getState().document;
    if (!document) throw new Error('Expected document');
    const layer = document.layers[0];
    if (!layer) throw new Error('Expected layer');
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.01, 1.01]) {
      const plannedAfter = { ...document, layers: [{ ...layer, opacity: value }] };
      expect(mintAgentCheckedLocalInvariantV1({
        kind: 'set-layer-opacity', before: document, plannedAfter,
        historyBefore: useEditorStore.getState().history,
        target: { binding: 'layer:0', identity: layer, value: layer.opacity }, expectedValue: value,
        label: 'Agent-Layer-Properties',
      }), `opacity ${String(value)} must be rejected`).toBeNull();
    }
  });

  it.each([
    ['type', (effect: ReturnType<typeof createAdjustmentNode>) => ({ ...effect, type: 'levels' as const })],
    ['id', (effect: ReturnType<typeof createAdjustmentNode>) => ({ ...effect, id: 'different-effect-id' })],
    ['params', (effect: ReturnType<typeof createAdjustmentNode>) => ({ ...effect, params: { ...effect.params, injected: 1 } })],
    ['opacity', (effect: ReturnType<typeof createAdjustmentNode>) => ({ ...effect, opacity: 0.5 })],
  ] as const)('rejects effect %s drift while changing only enabled', (_field, mutateEffect) => {
    const transition = storeTransition('set-effect-enabled');
    const sourceLayer = transition.before.layers[0];
    const sourceEffect = sourceLayer?.effects[0];
    if (!sourceLayer || !sourceEffect) throw new Error('Expected source effect');
    const changedEffect = mutateEffect(sourceEffect);
    const plannedAfter = { ...transition.before, layers: [{ ...sourceLayer, effects: [{ ...changedEffect, enabled: false }] }] };
    expect(mintAgentCheckedLocalInvariantV1({
      kind: 'set-effect-enabled', before: transition.before, plannedAfter,
      historyBefore: transition.historyBefore, target: transition.sourceTarget,
      expectedValue: false, label: 'Agent-Layer-Properties',
    })).toBeNull();
  });

  it('rejects an arbitrary planned-after replacement even when the native command label matches', () => {
    const transition = storeTransition('set-layer-opacity');
    const unrelatedAfter = { ...transition.before, name: 'Unrelated replacement' };
    const witness = useEditorStore.getState().commitDocumentChange('Agent-Layer-Properties', transition.before, unrelatedAfter);
    const stateAfter = useEditorStore.getState();
    const after = stateAfter.document;
    expect(after && witness).toBeTruthy();
    const proof = consumeAgentCheckedLocalInvariantV1(transition.capability, {
      after: after!, published: after, historyAfter: stateAfter.history, witness,
      undoAvailable: true, command: commandPublishedForDocument(after), target: {
        ...transition.currentTarget, identity: after!.layers[0]!,
      },
    });
    expect(proof).toMatchObject({ outcome: 'attention-required', reason: 'native-command-unproven' });
  });

  it('rejects same-label unrelated commands, ABA clones, target drift, effect drift, and replay', () => {
    const unrelated = storeTransition('set-layer-opacity');
    const unrelatedAfter = { ...unrelated.before, layers: [{ ...unrelated.before.layers[0]!, visible: false }] };
    const unrelatedWitness = useEditorStore.getState().commitDocumentChange('Agent-Layer-Properties', unrelated.before, unrelatedAfter);
    const unrelatedState = useEditorStore.getState();
    expect(consumeAgentCheckedLocalInvariantV1(unrelated.capability, {
      after: unrelatedState.document!, published: unrelatedState.document, historyAfter: unrelatedState.history,
      witness: unrelatedWitness, undoAvailable: true, command: commandPublishedForDocument(unrelatedState.document),
      target: { ...unrelated.currentTarget, identity: unrelatedState.document!.layers[0]! },
    })).toMatchObject({ outcome: 'attention-required', reason: 'native-command-unproven' });

    const aba = storeTransition('set-layer-opacity');
    const abaWitness = useEditorStore.getState().commitDocumentChange('Agent-Layer-Properties', aba.before, aba.plannedAfter);
    const published = useEditorStore.getState().document!;
    const clone = { ...published, layers: published.layers.map((layer) => ({ ...layer })) };
    useEditorStore.getState().setDocument(clone);
    expect(consumeAgentCheckedLocalInvariantV1(aba.capability, {
      after: clone, published: clone, historyAfter: useEditorStore.getState().history,
      witness: abaWitness, undoAvailable: true, command: commandPublishedForDocument(clone), target: {
        ...aba.currentTarget, identity: clone.layers[0]!,
      },
    })).toMatchObject({ outcome: 'attention-required', reason: 'native-command-unproven' });

    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Target drift'));
    const targetDrift = storeTransition('set-layer-opacity');
    const targetProof = publishAndConsume(targetDrift, { target: { ...targetDrift.sourceTarget, value: 0.4 } });
    expect(targetProof).toMatchObject({ outcome: 'attention-required', reason: 'target-drift' });

    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Effect drift'));
    const effectDrift = storeTransition('set-effect-enabled');
    const effectProof = publishAndConsume(effectDrift, { target: { ...effectDrift.currentTarget, effectIdentity: effectDrift.sourceTarget.effectIdentity } });
    expect(effectProof).toMatchObject({ outcome: 'attention-required', reason: 'effect-drift' });

    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Replay'));
    const replay = storeTransition('set-layer-visibility');
    const first = publishAndConsume(replay);
    expect(first.outcome).toBe('proven');
    expect(consumeAgentCheckedLocalInvariantV1(replay.capability, {
      after: useEditorStore.getState().document!, published: useEditorStore.getState().document,
      historyAfter: useEditorStore.getState().history, witness: null, undoAvailable: true,
      command: commandPublishedForDocument(useEditorStore.getState().document), target: replay.currentTarget,
    })).toMatchObject({ outcome: 'attention-required', reason: 'already-consumed' });
  });
});
