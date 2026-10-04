import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { captureEffectStackDrag } from '@/ui/panels/properties/effectStackDragModel';
import { reuseOwnsState, type EffectSettingsReuseOwner } from '@/ui/panels/properties/effectSettingsReuseOwner';

import { applyEffectSettingsReuse } from './effectSettingsReuseApply';
import { captureReuseValues, reuseSources, type ReuseRequest } from './effectSettingsReuseModel';

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
});
afterEach(() => {
  const state = useEditorStore.getState();
  if (state.effectDraft?.phase === 'active') state.cancelEffectParamChange(state.effectDraft.token);
  else if (state.effectDraft) state.keepEffectDraftCurrentState(state.effectDraft.token);
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
});

function fixture(type: AdjustmentOpType = 'color-balance', prepare?: (document: Document, destination: AdjustmentNode, source: AdjustmentNode) => Document) {
  useEditorStore.getState().newDocument(40, 30, 'transparent');
  useEditorStore.getState().setHubOpen(false);
  useEditorStore.getState().setActiveEssentialPanel('properties');
  useEditorStore.getState().addEffectToActiveLayer(type);
  const layerId = useEditorStore.getState().activeLayerId!;
  const nodeId = useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.id;
  useEditorStore.getState().addEffectToActiveLayer(type);
  const sourceId = useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects[1]!.id;
  if (type === 'color-balance') {
    useEditorStore.getState().setEffectParam(layerId, sourceId, 'cyanRed', [0.2, 0.3, 0.4]);
    useEditorStore.getState().setEffectParam(layerId, sourceId, 'magentaGreen', [-0.2, -0.3, -0.4]);
    useEditorStore.getState().setEffectParam(layerId, sourceId, 'yellowBlue', [0.5, 0.6, 0.7]);
  } else if (type === 'channel-mixer') {
    useEditorStore.getState().setEffectParam(layerId, sourceId, 'rr', 2.5);
    useEditorStore.getState().setEffectParam(layerId, sourceId, 'rg', 0.3);
  } else if (type === 'exposure') {
    useEditorStore.getState().setEffectParam(layerId, sourceId, 'exposure', 2.5);
    useEditorStore.getState().setEffectParam(layerId, sourceId, 'blackLevel', 0.1);
  }
  useEditorStore.getState().setEffectOpacity(layerId, nodeId, 0.35);
  useEditorStore.getState().setEffectOpacity(layerId, sourceId, 0.7);
  useEditorStore.getState().toggleEffect(layerId, sourceId);
  useEditorStore.getState().selectEffect(nodeId);
  if (prepare) {
    const document = useEditorStore.getState().document!;
    const layer = document.layers.find(entry => entry.id === layerId)!;
    useEditorStore.setState({ document: prepare(document, layer.effects[0]!, layer.effects[1]!) });
  }
  useEditorStore.getState().clearHistory();
  const before = useEditorStore.getState();
  const layer = before.document!.layers.find(entry => entry.id === layerId)!;
  const node = layer.effects[0]!;
  const base = captureEffectStackDrag(before, nodeId);
  if (!base) throw new Error('Expected a settled destination');
  const owner: EffectSettingsReuseOwner = {
    ...base, layer: new WeakRef(layer), node: new WeakRef(node), type,
    bridge: before.resourceBridge ? new WeakRef(before.resourceBridge) : null,
    begin: new WeakRef(before.beginEffectParamChange), preview: new WeakRef(before.previewEffectParam),
    commit: new WeakRef(before.commitEffectParamChange),
  };
  const source = reuseSources(before.document!, owner, '', 0).rows[0];
  const original = captureReuseValues(node);
  const values = source && captureReuseValues(source.node.deref()!);
  if (!source || !original || !values) throw new Error('Expected compatible installed settings');
  const request: ReuseRequest = { source, original, values, fields: Object.keys(original).slice(0, 2) };
  const destination = () => useEditorStore.getState().document!.layers.find(entry => entry.id === layerId)!.effects[0]!;
  return { before, owner, request, destination, sourceNode: layer.effects[1]!, layerId };
}

function expectNoDispatch(editor: ReturnType<typeof fixture>, request = editor.request, presented = () => true, outcome = 'refused') {
  const before = useEditorStore.getState();
  const notifications = vi.fn();
  const stop = useEditorStore.subscribe(notifications);
  try { expect(applyEffectSettingsReuse(editor.owner, request, presented)).toBe(outcome); }
  finally { stop(); }
  expect(notifications).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);
  expect(useEditorStore.getState().effectDraft).toBe(before.effectDraft);
}

describe('installed effect settings transfer', () => {
  it.each(['color-balance', 'exposure', 'channel-mixer'] as const)('transfers an explicit %s subset through one draft and one Undo, preserving the source and unrelated fields', type => {
    const editor = fixture(type, (document, destination) => ({ ...document,
      layers: document.layers.map(layer => ({ ...layer, effects: layer.effects.map(node => node === destination
        ? { ...node, params: { ...node.params, retainedImportedField: 'authored' } } : node) })) }));
    const transitions: Array<'begin' | 'preview' | 'commit'> = [];
    const tokens: object[] = [];
    const stop = useEditorStore.subscribe((next, previous) => {
      if (next.effectDraft?.phase === 'active') {
        tokens.push(next.effectDraft.token);
        transitions.push(next.document === previous.document ? 'begin' : 'preview');
      } else if (previous.effectDraft?.phase === 'active' && next.effectDraft === null) transitions.push('commit');
    });
    const original = editor.destination();
    let result;
    try { result = applyEffectSettingsReuse(editor.owner, editor.request, () => true); }
    finally { stop(); }
    expect(result).toBe('applied');
    expect(transitions).toEqual(['begin', 'preview', 'preview', 'commit']);
    expect(tokens.every(token => token === tokens[0])).toBe(true);
    const state = useEditorStore.getState();
    expect(state.effectDraft).toBeNull();
    expect(state.document!.revision).toBe(editor.before.document!.revision + 1);
    expect(state.history.undoStack).toHaveLength(1);
    const changed = editor.destination();
    for (const [name, value] of Object.entries(original.params)) {
      expect(changed.params[name]).toEqual(editor.request.fields.includes(name) ? editor.request.values[name] : value);
    }
    expect({ ...changed, params: original.params }).toEqual(original);
    expect(state.document!.layers.find(layer => layer.id === editor.layerId)!.effects[1]).toBe(editor.sourceNode);
    expect(editor.sourceNode.opacity).toBe(0.7);
    expect(editor.sourceNode.enabled).toBe(false);
    state.undo();
    expect(editor.destination()).toBe(original);
    expect(useEditorStore.getState().document!.layers.find(layer => layer.id === editor.layerId)!.effects[1]).toBe(editor.sourceNode);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    useEditorStore.getState().redo();
    expect(editor.destination()).toBe(changed);
  });

  it.each([{ fields: [] }, { fields: ['preserveLuminosity'] }])('does not dispatch an unchanged subset $fields', ({ fields }) => {
    const editor = fixture();
    expectNoDispatch(editor, { ...editor.request, fields }, () => true, 'unchanged');
  });

  it.each([{ fields: ['cyanRed', 'cyanRed'] }, { fields: ['notAParameter'] }])('refuses an invalid parameter subset $fields', ({ fields }) => {
    const editor = fixture();
    expectNoDispatch(editor, { ...editor.request, fields });
  });

  it('refuses a hidden presentation before opening a draft', () => {
    expectNoDispatch(fixture(), undefined, () => false);
  });

  it('refuses a replaced document even when all IDs and values match', () => {
    const editor = fixture();
    useEditorStore.setState({ document: { ...editor.before.document! } });
    expectNoDispatch(editor);
  });

  it('refuses a locked destination', () => {
    const editor = fixture('color-balance', (document, destination) => ({ ...document,
      layers: document.layers.map(layer => layer.effects.includes(destination) ? { ...layer, locked: true } : layer) }));
    expect(reuseOwnsState(editor.owner, useEditorStore.getState())).toBe(false);
    expectNoDispatch(editor);
  });

  it('refuses using the destination as its own source', () => {
    const editor = fixture();
    const source = { ...editor.request.source, nodeId: editor.owner.sourceId, node: editor.owner.node };
    expectNoDispatch(editor, { ...editor.request, source });
  });

  it('refuses mismatched captured source values', () => {
    const editor = fixture();
    expectNoDispatch(editor, { ...editor.request, values: { ...editor.request.values, cyanRed: [0.9, 0.9, 0.9] } });
  });

  it('leaves an existing foreign draft and its token untouched', () => {
    const editor = fixture();
    const begun = useEditorStore.getState().beginEffectParamChange(editor.layerId, editor.sourceNode.id);
    expect(begun.status).toBe('started');
    expectNoDispatch(editor);
  });

  it('refuses a native projection that would prune an unrelated LUT asset', () => {
    const editor = fixture('color-balance', document => ({ ...document,
      lutAssets: { orphan: { id: 'orphan', digest: 'sha256:orphan', title: null, size: 2,
        domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: new Float32Array(24) } } }));
    expectNoDispatch(editor);
    expect(useEditorStore.getState().document!.lutAssets).toBe(editor.before.document!.lutAssets);
  });

  it('reports interrupted preview publication as unconfirmed and leaves recovery to the owned native draft', () => {
    const editor = fixture();
    const stop = useEditorStore.subscribe((next, previous) => {
      if (next.document !== previous.document && next.effectDraft?.phase === 'active') useEditorStore.setState({ hubOpen: true });
    });
    try {
      expect(applyEffectSettingsReuse(editor.owner, editor.request, () => true)).toBe('unconfirmed');
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(useEditorStore.getState().effectDraft?.phase).toBe('active');
      expect(useEditorStore.getState().document!.layers.find(layer => layer.id === editor.layerId)!.effects[1]).toBe(editor.sourceNode);
    } finally { stop(); }
  });
});
