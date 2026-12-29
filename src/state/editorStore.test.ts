import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PANEL_DOCK_DEFAULT_WIDTH, PANEL_DOCK_MAX_WIDTH, PANEL_DOCK_MIN_WIDTH } from '@/lib/shell/panelDock';
import type { LayerSelectionPixels } from '@/engine/CompositorReadback';
import { getPreset, instantiateOpPresetNodes, opPresetInstanceKey } from '@/engine/ops/presets';
import { createAdjustmentNode, getOpDefinition } from '@/engine/ops/registry';
import { setSeedLocked } from '@/lib/effect/seedLock';
import { readableTextOf } from '@/lib/text/readableText';
import { judgeTextInk } from '@/lib/text/textInk';
import { getTextStylePreset } from '@/lib/text/textStylePresets';
import { createBlankDocument, createDocument, replaceLayers } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, createTextContent } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';

import {
  HISTORY_MEMORY_EVICTION_WARNING_MESSAGE,
  HISTORY_MEMORY_WARNING_MESSAGE,
  commandPublishedForDocument,
  commandPublishedForWitness,
  documentsSharePublishedLineage,
  editorDocumentSessionsEqual,
  initializeBlankDocumentResources,
  normalizeLayerOperationIds,
  normalizeSelectedLayerIds,
  useEditorStore,
  type EditorDocumentSession,
  type LayerResourceBridge,
} from './editorStore';
import { createHistoryState } from './history';

const EDITOR_DOCUMENT_SESSION_KEYS = [
  'document', 'dirty', 'savedProjectName', 'savedProjectDestination', 'viewport', 'activeLayerId', 'selectedLayerIds', 'history', 'layerThumbnails',
  'pendingInitialFit', 'opacityDraft', 'effectDraft', 'selectedEffectId', 'activeEditTarget', 'quickMaskActive', 'channelTarget',
  'lastPickedColor', 'lastPickedColorContext', 'compareEffectsEnabled', 'compareEffectsSplit',
  'compareEffectsPeek', 'effectSoloTarget', 'documentStartContext',
] as const satisfies readonly (keyof EditorDocumentSession)[];

const seedPalette = (savedColors: string[]) => { localStorage.setItem('gimpshop.savedColors.v1', JSON.stringify(savedColors)); useEditorStore.setState({ savedColors }); };

beforeEach(() => {
  const store = useEditorStore.getState();
  if (store.effectDraft?.phase === 'active') store.cancelEffectParamChange(store.effectDraft.token);
  const remainingDraft = useEditorStore.getState().effectDraft;
  if (remainingDraft?.phase === 'conflict') store.keepEffectDraftCurrentState(remainingDraft.token);
  useEditorStore.setState({
    customLayerStylePresets: [],
    customPresets: [],
    customTextStylePresets: [],
    compareEffectsEnabled: false,
    compareEffectsPeek: false,
    compareEffectsSplit: 0.5,
    effectSoloTarget: null,
    documentStartContext: null,
    lastPickedColor: null,
    lastPickedColorContext: null,
    pinnedColorSamplers: [],
    recentColors: [],
    resourceBridge: null,
    automationIsolationQuarantine: null,
    savedColors: [],
  });
});

describe('unavailable LUT effect controls', () => {
  it('refuses to re-enable a missing LUT without adding a history entry or revision', () => {
    const layer = createRasterLayer({ id: 'lut-layer', name: 'LUT', width: 2, height: 2 });
    const node = createAdjustmentNode('3d-lut');
    node.enabled = false;
    node.disabledReason = 'missing-lut-asset';
    node.params.assetId = 'gone';
    node.params.digest = 'sha256:' + 'a'.repeat(64);
    const document = createDocument({ name: 'Unavailable', width: 2, height: 2, layers: [{ ...layer, effects: [node] }], activeLayerId: layer.id });
    useEditorStore.getState().setDocument(document);
    const before = useEditorStore.getState().document!;
    useEditorStore.getState().toggleEffect(layer.id, node.id);
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});

describe('editorStore live document sessions', () => {
  it('keeps a reviewed selection unchanged while a save-held document transition is active', () => {
    useEditorStore.getState().setDocument(createBlankDocument(2, 1, 'Save transition'));
    const before = useEditorStore.getState().document;
    const transition = useEditorStore.getState().acquireDocumentTransition();

    try {
      expect(() => useEditorStore.getState().assertDocumentTransitionIdle()).toThrow(
        'A document tab is still loading; wait before changing the editor document.',
      );
      expect(() => useEditorStore.getState().setSelectionDirect(
        createSelectionFromMask(2, 1, new Float32Array([1, 0])),
        'Select Subject',
      )).toThrow('A document tab is still loading; wait before changing the editor document.');
      expect(useEditorStore.getState().document).toBe(before);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    } finally {
      useEditorStore.getState().releaseDocumentTransition(transition);
    }

    useEditorStore.getState().setSelectionDirect(
      createSelectionFromMask(2, 1, new Float32Array([1, 0])),
      'Select Subject',
    );
    expect(useEditorStore.getState().document?.selection?.data).toEqual(new Float32Array([1, 0]));
  });

  it('keeps exact lineage through a resource gesture, Undo, and Redo without admitting a clone', () => {
    useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'Resource lineage'));
    const opened = useEditorStore.getState().document!;
    useEditorStore.getState().commitCompletedResourceCommand('Smudge stroke', () => undefined, () => undefined);
    const painted = useEditorStore.getState().document!;
    expect(documentsSharePublishedLineage(opened, painted)).toBe(true);
    useEditorStore.getState().undo();
    const undone = useEditorStore.getState().document!;
    expect(documentsSharePublishedLineage(opened, undone)).toBe(true);
    useEditorStore.getState().redo();
    const redone = useEditorStore.getState().document!;

    expect(documentsSharePublishedLineage(opened, redone)).toBe(true);
    useEditorStore.getState().setDocument({ ...redone }, { dirty: true });
    expect(documentsSharePublishedLineage(opened, useEditorStore.getState().document!)).toBe(false);
  });

  it('keeps long command lineage weak and bounded without retaining a document graph', () => {
    useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'Long lineage'));
    const opened = useEditorStore.getState().document!;
    let current = opened;
    for (let index = 0; index < 128; index += 1) {
      useEditorStore.getState().commitDocumentChange(`Edit ${index}`, current, { ...current, name: `Long lineage ${index}` });
      current = useEditorStore.getState().document!;
    }
    expect(documentsSharePublishedLineage(opened, current)).toBe(true);
  });

  it('passes an explicit completed-resource coalesce key to history without inferring one', () => {
    useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'Coalesce plumbing'));
    useEditorStore.getState().commitCompletedResourceCommand(
      'Gesture publication', () => undefined, () => undefined, undefined, undefined,
      { coalesceKey: 'gesture:one' },
    );
    useEditorStore.getState().commitCompletedResourceCommand(
      'Unrelated publication', () => undefined, () => undefined,
    );
    expect(useEditorStore.getState().history.undoStack.map((command) => command.coalesceKey)).toEqual([
      'gesture:one', undefined,
    ]);
  });

  it('retires completed-resource CPU snapshots exactly once', () => {
    useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'Tile retirement'));
    const dispose = vi.fn();
    useEditorStore.getState().commitCompletedResourceCommand(
      'Brush stroke', () => undefined, () => undefined, undefined, 64,
      { disposeRetainedSnapshots: dispose, coalesceKey: 'brush-gesture:one' },
    );
    useEditorStore.getState().clearHistory();
    useEditorStore.getState().clearHistory();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('names the eviction once per document when undo history is full', () => {
    useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'Undo eviction'));
    // A cap small enough that the second ordinary edit spends the first one.
    useEditorStore.setState({ history: createHistoryState(120, 100), historyMemoryWarning: null });

    useEditorStore.getState().commitCompletedResourceCommand('Rotate once', () => undefined, () => undefined, undefined, 80);
    expect(useEditorStore.getState().historyMemoryWarning).toBeNull();

    useEditorStore.getState().commitCompletedResourceCommand('Rotate twice', () => undefined, () => undefined, undefined, 80);
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual(['Rotate twice']);
    expect(useEditorStore.getState().historyMemoryWarning?.message).toBe(HISTORY_MEMORY_EVICTION_WARNING_MESSAGE);

    // Said once per document: a rotate-heavy session must not re-toast on every eviction.
    useEditorStore.getState().dismissHistoryMemoryWarning();
    useEditorStore.getState().commitCompletedResourceCommand('Rotate again', () => undefined, () => undefined, undefined, 80);
    expect(useEditorStore.getState().historyMemoryWarning).toBeNull();
  });

  it('keeps the oversized-edit sentence for a single edit larger than the whole budget', () => {
    useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'Oversized edit'));
    useEditorStore.setState({ history: createHistoryState(120, 100), historyMemoryWarning: null });

    useEditorStore.getState().commitCompletedResourceCommand('Liquify whole canvas', () => undefined, () => undefined, undefined, 500);

    expect(useEditorStore.getState().historyMemoryWarning?.message).toBe(HISTORY_MEMORY_WARNING_MESSAGE);
  });

  it('re-arms the eviction warning after the user clears history', () => {
    useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'Re-armed eviction'));
    useEditorStore.setState({ history: createHistoryState(120, 100), historyMemoryWarning: null });
    useEditorStore.getState().commitCompletedResourceCommand('Rotate once', () => undefined, () => undefined, undefined, 80);
    useEditorStore.getState().commitCompletedResourceCommand('Rotate twice', () => undefined, () => undefined, undefined, 80);
    expect(useEditorStore.getState().historyMemoryWarning?.message).toBe(HISTORY_MEMORY_EVICTION_WARNING_MESSAGE);
    useEditorStore.getState().dismissHistoryMemoryWarning();

    // Clear History empties the timeline on purpose, so a later eviction is genuinely new.
    useEditorStore.getState().clearHistory();
    useEditorStore.getState().commitCompletedResourceCommand('Rotate thrice', () => undefined, () => undefined, undefined, 80);
    useEditorStore.getState().commitCompletedResourceCommand('Rotate again', () => undefined, () => undefined, undefined, 80);

    expect(useEditorStore.getState().historyMemoryWarning?.message).toBe(HISTORY_MEMORY_EVICTION_WARNING_MESSAGE);
  });

  it('publishes a completed document and its new command before a retired redo disposer frees then throws', () => {
    const before = createBlankDocument(20, 20, 'Two phase before');
    const after = { ...before, name: 'Two phase after' };
    const retiredDispose = vi.fn(() => { throw new Error('freed then failed'); });
    const retiredUndo = vi.fn();
    const history = createHistoryState();
    const retained = { label: 'Older command', do: () => undefined, undo: () => undefined };
    const retired = { label: 'Retired redo', do: () => undefined, undo: retiredUndo, dispose: retiredDispose };
    useEditorStore.getState().setDocument(before);
    useEditorStore.setState({ history: { ...history, undoStack: [retained], redoStack: [retired] } });

    const witness = useEditorStore.getState().commitDocumentChange('Publish new document', before, after);
    const published = useEditorStore.getState();
    const publishedDocument = published.document;

    expect(witness).not.toBeNull();
    expect(publishedDocument?.name).toBe('Two phase after');
    expect(published.history.undoStack.map((command) => command.label)).toEqual(['Older command', 'Publish new document']);
    expect(published.history.redoStack).toEqual([]);
    expect(published.history.undoStack).not.toContain(retired);
    expect(retiredDispose).toHaveBeenCalledOnce();
    expect(published.historyMemoryWarning?.message).toContain('latest edit is still saved');
    expect(commandPublishedForDocument(publishedDocument)).toBe(published.history.undoStack[1]);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    expect(retiredUndo).not.toHaveBeenCalled();
  });

  it('keeps a published completed command after subscriber and retired-cleanup failures', () => {
    const before = createBlankDocument(20, 20, 'Subscriber two phase before');
    const after = { ...before, name: 'Subscriber two phase after' };
    const dispose = vi.fn(() => { throw new Error('freed then failed'); });
    const history = createHistoryState();
    useEditorStore.getState().setDocument(before);
    useEditorStore.setState({ history: { ...history, redoStack: [{ label: 'Retired', do: () => undefined, undo: () => undefined, dispose }] } });
    let threw = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!threw && state.history !== previous.history && state.history.undoStack[state.history.undoStack.length - 1]?.label === 'Subscriber published') {
        threw = true;
        throw new Error('subscriber failed after publication');
      }
    });

    const witness = useEditorStore.getState().commitDocumentChange('Subscriber published', before, after);
    unsubscribe();

    expect(witness).not.toBeNull();
    expect(useEditorStore.getState().document?.name).toBe('Subscriber two phase after');
    expect(useEditorStore.getState().history.undoStack[useEditorStore.getState().history.undoStack.length - 1]?.label).toBe('Subscriber published');
    expect(useEditorStore.getState().history.redoStack).toEqual([]);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('retains an outer command and releases its detached redo exactly once when a subscriber follows up then throws', () => {
    const source = createBlankDocument(20, 20, 'Reentrant ownership source');
    const retiredDispose = vi.fn();
    const disposeBackup = vi.fn();
    const history = createHistoryState();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ disposeBackup }));
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({
      history: {
        ...history,
        redoStack: [{ label: 'Detached redo', do: () => undefined, undo: () => undefined, dispose: retiredDispose }],
      },
    });
    let reentered = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!reentered && state.history !== previous.history && state.history.undoStack[state.history.undoStack.length - 1]?.label === 'Outer retained') {
        reentered = true;
        useEditorStore.getState().commitCompletedResourceCommand(
          'Subscriber follow-up',
          () => undefined,
          () => undefined,
        );
        throw new Error('subscriber failed after follow-up');
      }
    });

    const witness = useEditorStore.getState().commitCompletedResourceCommand(
      'Outer retained',
      () => undefined,
      () => undefined,
      ['outer-backup'],
    );
    unsubscribe();

    expect(witness).not.toBeNull();
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual([
      'Outer retained',
    ]);
    expect(useEditorStore.getState().history.redoStack).toEqual([]);
    expect(retiredDispose).toHaveBeenCalledOnce();
    expect(disposeBackup).not.toHaveBeenCalled();

    useEditorStore.getState().undo();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().history.redoStack.map((command) => command.label)).toEqual([
      'Outer retained',
    ]);

    useEditorStore.getState().clearHistory();
    expect(retiredDispose).toHaveBeenCalledOnce();
    expect(disposeBackup).toHaveBeenCalledWith('outer-backup');
    expect(disposeBackup).toHaveBeenCalledOnce();
  });

  it('does not dispose a retired command a reentrant subscriber makes reachable again', () => {
    const source = createBlankDocument(20, 20, 'Reattached retired source');
    const retiredDispose = vi.fn();
    const retired = { label: 'Reattached redo', do: () => undefined, undo: () => undefined, dispose: retiredDispose };
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({ history: { ...createHistoryState(), redoStack: [retired] } });
    let reentered = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!reentered && state.history !== previous.history && state.history.undoStack[state.history.undoStack.length - 1]?.label === 'Outer command') {
        reentered = true;
        useEditorStore.setState({ history: { ...state.history, redoStack: [retired] } });
        throw new Error('subscriber reattached retired command');
      }
    });

    const witness = useEditorStore.getState().commitCompletedResourceCommand(
      'Outer command',
      () => undefined,
      () => undefined,
    );
    unsubscribe();

    expect(witness).not.toBeNull();
    expect(useEditorStore.getState().history.redoStack).toEqual([retired]);
    expect(retiredDispose).not.toHaveBeenCalled();
    useEditorStore.getState().clearHistory();
    expect(retiredDispose).toHaveBeenCalledOnce();
  });

  it('rechecks reachability between retired disposers when an earlier disposer reattaches a later command', () => {
    const source = createBlankDocument(20, 20, 'Per-disposer reachability source');
    const disposeLater = vi.fn();
    const later = { label: 'Later retired', do: () => undefined, undo: () => undefined, dispose: disposeLater };
    const disposeFirst = vi.fn(() => {
      useEditorStore.setState((state) => ({ history: { ...state.history, redoStack: [later] } }));
    });
    const first = { label: 'First retired', do: () => undefined, undo: () => undefined, dispose: disposeFirst };
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({ history: { ...createHistoryState(), redoStack: [first, later] } });

    useEditorStore.getState().commitCompletedResourceCommand('Outer command', () => undefined, () => undefined);

    expect(disposeFirst).toHaveBeenCalledOnce();
    expect(disposeLater).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.redoStack).toEqual([later]);
    useEditorStore.getState().clearHistory();
    expect(disposeLater).toHaveBeenCalledOnce();
  });

  it('removes a command that reattaches itself from inside its disposer', () => {
    const redo = vi.fn();
    const undo = vi.fn();
    const selfDispose = vi.fn(() => {
      useEditorStore.setState((state) => ({ history: { ...state.history, redoStack: [self] } }));
    });
    const self = { label: 'Self-reattaching retired', do: redo, undo, dispose: selfDispose };
    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Self-reattach clear'));
    useEditorStore.setState({ history: { ...createHistoryState(), undoStack: [self] } });

    useEditorStore.getState().clearHistory();
    expect(selfDispose).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toEqual([]);
    expect(useEditorStore.getState().history.redoStack).toEqual([]);
    // Even a hostile subscriber that reattaches after every sanitation publish
    // cannot make the freed command executable.
    let reinserting = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!reinserting && state.history !== previous.history) {
        reinserting = true;
        useEditorStore.setState((current) => ({ history: { ...current.history, redoStack: [self] } }));
        reinserting = false;
      }
    });
    useEditorStore.setState((state) => ({ history: { ...state.history, redoStack: [self] } }));
    useEditorStore.getState().redo();
    unsubscribe();
    expect(redo).not.toHaveBeenCalled();
    expect(undo).not.toHaveBeenCalled();
  });

  it('removes a self-reattaching retired redo during a planned push cleanup', () => {
    const selfDispose = vi.fn(() => {
      useEditorStore.setState((state) => ({ history: { ...state.history, redoStack: [self] } }));
    });
    const self = { label: 'Self-reattaching redo', do: () => undefined, undo: () => undefined, dispose: selfDispose };
    const source = createBlankDocument(20, 20, 'Self-reattach push');
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({ history: { ...createHistoryState(), redoStack: [self] } });

    useEditorStore.getState().commitCompletedResourceCommand('New command', () => undefined, () => undefined);
    expect(selfDispose).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.redoStack).toEqual([]);
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual(['New command']);
  });

  it('sweeps an earlier freed command a later disposer reattaches', () => {
    const disposeFirst = vi.fn();
    const first = { label: 'First freed', do: () => undefined, undo: () => undefined, dispose: disposeFirst };
    const disposeLater = vi.fn(() => {
      useEditorStore.setState((state) => ({ history: { ...state.history, redoStack: [first] } }));
    });
    const later = { label: 'Later retired', do: () => undefined, undo: () => undefined, dispose: disposeLater };
    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Later reattach clear'));
    useEditorStore.setState({ history: { ...createHistoryState(), undoStack: [first, later] } });

    useEditorStore.getState().clearHistory();
    expect(disposeFirst).toHaveBeenCalledOnce();
    expect(disposeLater).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toEqual([]);
    expect(useEditorStore.getState().history.redoStack).toEqual([]);
  });

  it('resolves only the exact current document published by its completed command', () => {
    const before = createBlankDocument(20, 20, 'Resolver before');
    const after = { ...before, name: 'Resolver after' };
    useEditorStore.getState().setDocument(before);
    useEditorStore.getState().commitDocumentChange('Resolver command', before, after);
    const exact = useEditorStore.getState().document;
    const latestHistory = useEditorStore.getState().history.undoStack;
    const exactCommand = latestHistory[latestHistory.length - 1] ?? null;

    expect(commandPublishedForDocument(exact)).toBe(exactCommand);
    expect(commandPublishedForDocument(exact ? { ...exact } : null)).toBeNull();

    let replaced = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!replaced && state.document !== previous.document && state.document?.name === 'Reentrant replacement') {
        replaced = true;
        useEditorStore.setState({ document: { ...state.document } });
      }
    });
    const current = useEditorStore.getState().document;
    if (!current) throw new Error('Expected resolver document.');
    useEditorStore.getState().commitDocumentChange('Reentrant command', current, { ...current, name: 'Reentrant replacement' });
    unsubscribe();

    expect(commandPublishedForDocument(useEditorStore.getState().document)).toBeNull();
  });

  it('retains a witness receipt when a synchronous subscriber replaces the published document', () => {
    const before = createBlankDocument(20, 20, 'Witness receipt before');
    const after = { ...before, name: 'Witness receipt after' };
    useEditorStore.getState().setDocument(before);
    let replaced = false;
    const impostor = { label: 'Content-Aware Scale', do: () => undefined, undo: () => undefined };
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!replaced && state.document !== previous.document && state.document?.name === 'Witness receipt after') {
        replaced = true;
        useEditorStore.setState({
          document: { ...state.document },
          history: { ...state.history, undoStack: [...state.history.undoStack, impostor] },
        });
      }
    });

    const witness = useEditorStore.getState().commitDocumentChange('Content-Aware Scale', before, after);
    unsubscribe();
    const state = useEditorStore.getState();
    const outer = state.history.undoStack.at(-2);

    expect(witness).not.toBeNull();
    expect(commandPublishedForWitness(witness)).toBe(outer);
    expect(commandPublishedForWitness(witness)).not.toBe(state.history.undoStack.at(-1));
    expect(commandPublishedForDocument(state.document)).toBeNull();

    const deref = vi.spyOn(WeakRef.prototype, 'deref').mockReturnValue(undefined);
    try {
      expect(commandPublishedForWitness(witness)).toBeNull();
    } finally {
      deref.mockRestore();
    }
    expect(commandPublishedForWitness(witness)).toBe(outer);
  });

  it('moves completed resource commands exactly once across undo and redo when document subscribers throw after publication', () => {
    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Resource undo witness'));
    const redo = vi.fn();
    const inverse = vi.fn();
    useEditorStore.getState().commitCompletedResourceCommand('Pixel resource command', redo, inverse);
    let phase: 'undo' | 'redo' | null = 'undo';
    let threwUndo = false;
    let threwRedo = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.document === previous.document) {
        return;
      }
      if (phase === 'undo' && !threwUndo) {
        threwUndo = true;
        throw new Error('undo subscriber failed');
      }
      if (phase === 'redo' && !threwRedo) {
        threwRedo = true;
        throw new Error('redo subscriber failed');
      }
    });

    expect(() => useEditorStore.getState().undo()).not.toThrow();
    expect(inverse).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().history.redoStack.map((command) => command.label)).toEqual(['Pixel resource command']);
    useEditorStore.getState().undo();
    expect(inverse).toHaveBeenCalledOnce();

    phase = 'redo';
    expect(() => useEditorStore.getState().redo()).not.toThrow();
    unsubscribe();
    expect(redo).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual(['Pixel resource command']);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    useEditorStore.getState().redo();
    expect(redo).toHaveBeenCalledOnce();
  });

  it('reconciles an already-inverted resource command below a subscriber follow-up without applying its inverse twice', () => {
    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Undo follow-up source'));
    const inverse = vi.fn();
    useEditorStore.getState().commitCompletedResourceCommand('Outer pixel', () => undefined, inverse);
    let fired = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!fired && state.document !== previous.document) {
        fired = true;
        useEditorStore.getState().commitCompletedResourceCommand('Follow-up', () => undefined, () => undefined);
        throw new Error('undo follow-up subscriber failed');
      }
    });

    expect(() => useEditorStore.getState().undo()).not.toThrow();
    unsubscribe();
    expect(inverse).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toEqual([]);
    expect(useEditorStore.getState().history.redoStack.map((command) => command.label)).toEqual(['Outer pixel']);
    useEditorStore.getState().undo();
    useEditorStore.getState().undo();
    expect(inverse).toHaveBeenCalledOnce();
  });

  it('reconciles an already-redone resource command before a subscriber follow-up without losing its backup', () => {
    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Redo follow-up source'));
    const redo = vi.fn();
    const inverse = vi.fn();
    const disposeBackup = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ disposeBackup }));
    useEditorStore.getState().commitCompletedResourceCommand('Outer pixel', redo, inverse, ['outer-backup']);
    useEditorStore.getState().undo();
    expect(inverse).toHaveBeenCalledOnce();
    let fired = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!fired && state.document !== previous.document) {
        fired = true;
        useEditorStore.getState().commitCompletedResourceCommand('Follow-up', () => undefined, () => undefined);
        throw new Error('redo follow-up subscriber failed');
      }
    });

    expect(() => useEditorStore.getState().redo()).not.toThrow();
    unsubscribe();
    expect(redo).toHaveBeenCalledOnce();
    expect(disposeBackup).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual(['Outer pixel']);
    useEditorStore.getState().undo();
    useEditorStore.getState().undo();
    expect(inverse).toHaveBeenCalledTimes(2);
    useEditorStore.getState().clearHistory();
    expect(disposeBackup).toHaveBeenCalledWith('outer-backup');
  });

  it('preserves a non-throwing subscriber follow-up across resource undo and redo', () => {
    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Silent follow-up source'));
    const redo = vi.fn();
    const inverse = vi.fn();
    useEditorStore.getState().commitCompletedResourceCommand('Outer pixel', redo, inverse);
    let phase: 'undo' | 'redo' | null = 'undo';
    let undoFollowed = false;
    let redoFollowed = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.document === previous.document) {
        return;
      }
      if (phase === 'undo' && !undoFollowed) {
        undoFollowed = true;
        useEditorStore.getState().commitCompletedResourceCommand('Undo follow-up', () => undefined, () => undefined);
      }
      if (phase === 'redo' && !redoFollowed) {
        redoFollowed = true;
        useEditorStore.getState().commitCompletedResourceCommand('Redo follow-up', () => undefined, () => undefined);
      }
    });

    useEditorStore.getState().undo();
    expect(inverse).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toEqual([]);
    expect(useEditorStore.getState().history.redoStack.map((command) => command.label)).toEqual(['Outer pixel']);

    // Restore the outer command to redo deterministically, then exercise a
    // normal-returning follow-up during redo.
    phase = null;
    useEditorStore.getState().undo();
    useEditorStore.getState().redo();
    phase = 'redo';
    useEditorStore.getState().redo();
    unsubscribe();
    expect(redo).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual([
      'Outer pixel',
    ]);
  });

  it('uses the same reconciled step boundary when jumping through history', () => {
    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Jump follow-up source'));
    const inverse = vi.fn();
    useEditorStore.getState().commitCompletedResourceCommand('Outer pixel', () => undefined, inverse);
    let followed = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!followed && state.document !== previous.document) {
        followed = true;
        useEditorStore.getState().commitCompletedResourceCommand('Jump follow-up', () => undefined, () => undefined);
      }
    });

    useEditorStore.getState().jumpToHistory(-1);
    unsubscribe();
    expect(inverse).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().history.redoStack.map((command) => command.label)).toEqual([
      'Outer pixel',
    ]);
  });

  it('preserves a non-resource document-command follow-up when undo publishes normally', () => {
    const before = createBlankDocument(20, 20, 'Document follow-up before');
    const after = { ...before, name: 'Document outer after' };
    useEditorStore.getState().setDocument(before);
    useEditorStore.getState().commitDocumentChange('Document outer', before, after);
    let followed = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!followed && state.document !== previous.document) {
        followed = true;
        const current = state.document;
        if (current) {
          useEditorStore.getState().commitDocumentChange('Document follow-up', current, { ...current, name: 'Document follow-up after' });
        }
      }
    });

    useEditorStore.getState().undo();
    unsubscribe();
    expect(useEditorStore.getState().history.undoStack).toEqual([]);
    expect(useEditorStore.getState().history.redoStack.map((command) => command.label)).toEqual(['Document outer']);
  });

  it('honors clear-history reentry during resource undo and releases the detached backup once', () => {
    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Clear during undo'));
    const inverse = vi.fn();
    const disposeBackup = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ disposeBackup }));
    useEditorStore.getState().commitCompletedResourceCommand('Outer pixel', () => undefined, inverse, ['clear-undo-backup']);
    let cleared = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!cleared && state.document !== previous.document) {
        cleared = true;
        useEditorStore.getState().clearHistory();
      }
    });

    useEditorStore.getState().undo();
    unsubscribe();
    expect(inverse).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toEqual([]);
    expect(useEditorStore.getState().history.redoStack.map((command) => command.label)).toEqual(['Outer pixel']);
    expect(disposeBackup).not.toHaveBeenCalled();
  });

  it('honors clear-history reentry during resource redo and releases the detached backup once', () => {
    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Clear during redo'));
    const redo = vi.fn();
    const disposeBackup = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ disposeBackup }));
    useEditorStore.getState().commitCompletedResourceCommand('Outer pixel', redo, () => undefined, ['clear-redo-backup']);
    useEditorStore.getState().undo();
    let cleared = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!cleared && state.document !== previous.document) {
        cleared = true;
        useEditorStore.getState().clearHistory();
      }
    });

    useEditorStore.getState().redo();
    unsubscribe();
    expect(redo).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual(['Outer pixel']);
    expect(useEditorStore.getState().history.redoStack).toEqual([]);
    expect(disposeBackup).not.toHaveBeenCalled();
  });

  it('honors a document replacement during resource undo rather than resurrecting its old command', () => {
    const source = createBlankDocument(20, 20, 'Replacement source');
    const replacement = { ...source, name: 'Same-id replacement target' };
    const disposeBackup = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ disposeBackup }));
    useEditorStore.getState().setDocument(source);
    useEditorStore.getState().commitCompletedResourceCommand('Outer pixel', () => undefined, () => undefined, ['replacement-backup']);
    let replaced = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!replaced && state.document !== previous.document) {
        replaced = true;
        useEditorStore.getState().setDocument(replacement);
        useEditorStore.getState().commitCompletedResourceCommand('Replacement follow-up', () => undefined, () => undefined);
      }
    });

    useEditorStore.getState().undo();
    unsubscribe();
    expect(useEditorStore.getState().document?.id).toBe(replacement.id);
    expect(useEditorStore.getState().document?.name).toBe(source.name);
    expect(useEditorStore.getState().history.undoStack).toEqual([]);
    expect(useEditorStore.getState().history.redoStack.map((command) => command.label)).toEqual(['Outer pixel']);
    expect(disposeBackup).not.toHaveBeenCalled();
  });

  it('rejects recursive undo from a synchronous subscriber so the inverse runs once', () => {
    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Recursive undo source'));
    const inverse = vi.fn();
    useEditorStore.getState().commitCompletedResourceCommand('Outer pixel', () => undefined, inverse);
    let attempted = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!attempted && state.document !== previous.document) {
        attempted = true;
        expect(() => useEditorStore.getState().undo()).toThrow('already running');
      }
    });

    useEditorStore.getState().undo();
    unsubscribe();
    expect(inverse).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toEqual([]);
    expect(useEditorStore.getState().history.redoStack.map((command) => command.label)).toEqual(['Outer pixel']);
  });

  it('does not reuse a stale resource publication witness after a pre-bump inverse failure', () => {
    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Witness reset source'));
    let failInverse = false;
    const inverse = vi.fn(() => {
      if (failInverse) throw new Error('inverse failed before publication');
    });
    useEditorStore.getState().commitCompletedResourceCommand('Outer pixel', () => undefined, inverse);
    useEditorStore.getState().undo();
    useEditorStore.getState().redo();
    failInverse = true;

    expect(() => useEditorStore.getState().undo()).toThrow('inverse failed before publication');
    expect(inverse).toHaveBeenCalledTimes(2);
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual(['Outer pixel']);
    expect(useEditorStore.getState().history.redoStack).toEqual([]);
  });

  it('keeps the exact-session comparator audited against every session field', () => {
    // How the view sits in the window is not compared: the window may change while a session is away.
    const { viewportBox: _box, viewportFollowsCanvas: _follows, ...session } = useEditorStore.getState().captureDocumentSession();
    expect(EDITOR_DOCUMENT_SESSION_KEYS).toHaveLength(Object.keys(session).length);
    for (const key of EDITOR_DOCUMENT_SESSION_KEYS) {
      expect(key in session).toBe(true);
    }
  });

  it('detects when only the paint target differs from a captured session', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Channel restore'));
    const composite = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().selectChannelRow('red');
    useEditorStore.getState().showAllChannelsVisible();
    const restricted = useEditorStore.getState().captureDocumentSession();

    expect(restricted).toEqual({ ...composite, channelTarget: { red: true, green: false, blue: false, alpha: false } });
    expect(editorDocumentSessionsEqual(restricted, composite)).toBe(false);
    useEditorStore.getState().restoreDocumentSession(restricted);
    expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), restricted)).toBe(true);
  });

  it('returns the exact completed-command revision even when a subscriber immediately commits again', () => {
    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Witness source'));
    const revisionBefore = useEditorStore.getState().document?.revision;
    if (revisionBefore === undefined) {
      throw new Error('Expected a witness source document.');
    }
    let reentered = false;
    const unsubscribe = useEditorStore.subscribe((state, previousState) => {
      if (!reentered && state.document?.revision === (previousState.document?.revision ?? -1) + 1) {
        reentered = true;
        useEditorStore.getState().commitCompletedResourceCommand(
          'Subscriber follow-up',
          () => undefined,
          () => undefined,
        );
      }
    });

    const witness = useEditorStore.getState().commitCompletedResourceCommand(
      'Witnessed pixel change',
      () => undefined,
      () => undefined,
    );
    unsubscribe();

    expect(witness).toEqual({
      documentId: useEditorStore.getState().document?.id,
      revision: revisionBefore + 1,
    });
    expect(Object.isFrozen(witness)).toBe(true);
    expect(useEditorStore.getState().document?.revision).toBe(revisionBefore + 1);
  });

  it('requires the exact document-isolation capability for replacement, restore, and completed commits', () => {
    const source = createBlankDocument(20, 20, 'Isolated source');
    useEditorStore.getState().setDocument(source);
    const session = useEditorStore.getState().captureDocumentSession();
    const token = useEditorStore.getState().acquireDocumentIsolation(source.id);

    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
    expect(() => useEditorStore.getState().acquireDocumentIsolation(source.id)).toThrow('Another automation variant');
    const foreignToken = Object.freeze({}) as typeof token;
    expect(() => useEditorStore.getState().assertDocumentIsolation(foreignToken)).toThrow('not active');
    expect(() => useEditorStore.getState().setDocument(createBlankDocument(10, 10, 'Foreign replacement'))).toThrow('Automation owns');
    expect(() => useEditorStore.getState().setDocument(
      createBlankDocument(10, 10, 'Token replacement'),
      { isolationToken: token },
    )).toThrow('Automation owns');
    expect(() => useEditorStore.getState().restoreDocumentSession(session)).toThrow('Automation owns');
    expect(() => useEditorStore.getState().commitCompletedResourceCommand('Foreign mutation', () => undefined, () => undefined)).toThrow('Automation owns');

    const witness = useEditorStore.getState().commitCompletedResourceCommand(
      'Authorized mutation',
      () => undefined,
      () => undefined,
      undefined,
      undefined,
      { isolationToken: token },
    );
    expect(witness?.documentId).toBe(source.id);
    expect(witness?.revision).toBe(source.revision + 1);

    const authorizedCommand = useEditorStore.getState().history.undoStack[useEditorStore.getState().history.undoStack.length - 1];
    if (!authorizedCommand) throw new Error('Expected authorized history command.');
    expect(() => authorizedCommand.undo()).not.toThrow();
    expect(() => authorizedCommand.do()).not.toThrow();

    useEditorStore.getState().restoreDocumentSession(session, token);
    useEditorStore.getState().releaseDocumentIsolation(token, () => useEditorStore.getState().document === source);
    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(false);
    expect(() => useEditorStore.getState().assertDocumentIsolation(token)).toThrow('not active');
    expect(() => useEditorStore.getState().commitCompletedResourceCommand(
      'Released capability',
      () => undefined,
      () => undefined,
      undefined,
      undefined,
      { isolationToken: token },
    )).toThrow('not active');
    expect(() => authorizedCommand.undo()).toThrow('not active');
  });

  it('proves ownership by token-bound document object identity, not a forgeable document id', () => {
    const source = createBlankDocument(20, 20, 'Provenance source');
    useEditorStore.getState().setDocument(source);
    const token = useEditorStore.getState().acquireDocumentIsolation(source.id);

    expect(useEditorStore.getState().isolationOwnsDocument(token, source)).toBe(true);
    const sameIdForeign = { ...source, layers: [...source.layers] };
    expect(useEditorStore.getState().isolationOwnsDocument(token, sameIdForeign)).toBe(false);

    const witness = useEditorStore.getState().commitCompletedResourceCommand(
      'Authorized provenance update',
      () => undefined,
      () => undefined,
      undefined,
      undefined,
      { isolationToken: token },
    );
    const ownedAfterCommit = useEditorStore.getState().document;
    expect(witness).not.toBeNull();
    expect(ownedAfterCommit).not.toBeNull();
    expect(useEditorStore.getState().isolationOwnsDocument(token, ownedAfterCommit!)).toBe(true);
    expect(useEditorStore.getState().isolationOwnsDocument(token, { ...ownedAfterCommit! })).toBe(false);

    useEditorStore.getState().releaseDocumentIsolation(token, () => useEditorStore.getState().document === ownedAfterCommit);
  });

  it('blocks supported session/workspace actions from a synchronous public release subscriber', () => {
    const source = createBlankDocument(20, 20, 'Release subscriber source');
    useEditorStore.getState().setDocument(source);
    const token = useEditorStore.getState().acquireDocumentIsolation(source.id);
    const blocked: string[] = [];
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (!state.automationDocumentIsolationActive) {
        const actions: readonly [string, () => void][] = [
          ['viewport', () => useEditorStore.getState().setViewport({ zoom: 2 })],
          ['foreground', () => useEditorStore.getState().setForegroundColor('#123456')],
          ['swap-colors', () => useEditorStore.getState().swapColors()],
          ['reset-colors', () => useEditorStore.getState().resetColors()],
          ['picked', () => useEditorStore.getState().recordPickedColor({ hex: '#123456', target: 'foreground', source: 'merged', sampleSize: 1, x: 0, y: 0 })],
          ['hub', () => useEditorStore.getState().setHubOpen(true)],
          ['compare', () => useEditorStore.getState().setCompareEffectsEnabled(false)],
          ['command', () => useEditorStore.getState().commitCompletedResourceCommand('late', () => undefined, () => undefined)],
          ['replacement', () => useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'late'))],
        ];
        for (const [name, action] of actions) {
          try { action(); } catch { blocked.push(name); }
        }
      }
    });

    useEditorStore.getState().releaseDocumentIsolation(token, () => useEditorStore.getState().document === source);
    unsubscribe();
    expect(blocked).toEqual(['viewport', 'foreground', 'swap-colors', 'reset-colors', 'picked', 'hub', 'compare', 'command', 'replacement']);
  });

  it('detects a reentrant restore listener changing a session field before an exact-session check', () => {
    const source = createBlankDocument(20, 20, 'Restore integrity source');
    useEditorStore.getState().setDocument(source);
    const session = useEditorStore.getState().captureDocumentSession();
    const token = useEditorStore.getState().acquireDocumentIsolation(source.id);
    let tampered = false;
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (!tampered && state.document === source) {
        tampered = true;
        useEditorStore.setState({ viewport: { zoom: 2, panX: 4, panY: 5 } });
      }
    });

    useEditorStore.getState().restoreDocumentSession(session, token);
    expect(useEditorStore.getState().viewport).not.toBe(session.viewport);
    expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), session)).toBe(false);

    // This direct store probe cleans up after proving the reentrant condition;
    // the product path turns the same failed exact-session check into quarantine.
    unsubscribe();
    useEditorStore.getState().restoreDocumentSession(session, token);
    useEditorStore.getState().releaseDocumentIsolation(token, () => editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), session));
  });

  it('gates ordinary strict-isolation mutation entry points but keeps permissive variant branches compatible', async () => {
    const source = createBlankDocument(20, 20, 'Strict source');
    useEditorStore.getState().setDocument(source);
    const activeLayerId = source.activeLayerId;
    if (!activeLayerId) throw new Error('Expected an active layer.');

    const opacity = useEditorStore.getState().beginLayerOpacityChange(activeLayerId);
    if (opacity.status !== 'started') throw new Error('Expected an opacity token.');
    expect(useEditorStore.getState().cancelLayerOpacityChange(opacity.token).status).toBe('cancelled');
    const token = useEditorStore.getState().acquireDocumentIsolation(source.id);
    const guarded = useEditorStore.getState();

    expect(() => useEditorStore.getState().addLayer({ name: 'Blocked layer' })).toThrow('Automation owns');
    expect(() => useEditorStore.getState().previewDocument({ ...source, name: 'Blocked preview' })).toThrow('Automation owns');
    expect(() => useEditorStore.getState().setActiveLayer(activeLayerId)).toThrow('Automation owns');
    expect(() => useEditorStore.getState().setActiveEditTarget({ kind: 'layer', layerId: activeLayerId })).toThrow('Automation owns');
    expect(useEditorStore.getState().beginLayerOpacityChange(activeLayerId).status).toBe('refused');
    expect(useEditorStore.getState().previewLayerOpacity(opacity.token, 0.5).status).toBe('refused');
    expect(useEditorStore.getState().commitLayerOpacityChange(opacity.token).status).toBe('refused');
    expect(useEditorStore.getState().cancelLayerOpacityChange(opacity.token).status).toBe('refused');
    expect(useEditorStore.getState().keepLayerOpacityCurrentState(opacity.token).status).toBe('refused');
    expect(useEditorStore.getState().document).toBe(guarded.document);
    expect(useEditorStore.getState().history).toBe(guarded.history);
    expect(useEditorStore.getState().opacityDraft).toBeNull();
    expect(() => useEditorStore.getState().markDocumentDirty()).toThrow('Automation owns');
    expect(() => useEditorStore.getState().undo()).toThrow('Automation owns');
    expect(() => useEditorStore.getState().redo()).toThrow('Automation owns');
    expect(() => useEditorStore.getState().jumpToHistory(0)).toThrow('Automation owns');
    expect(() => useEditorStore.getState().clearHistory()).toThrow('Automation owns');
    expect(() => useEditorStore.getState().newDocument(10, 10, 'transparent')).toThrow('Automation owns');
    const revisionBeforeAuthorizedResize = useEditorStore.getState().document?.revision;
    expect(() => useEditorStore.getState().resizeCanvas(24, 24)).toThrow('Automation owns');
    expect(useEditorStore.getState().document?.revision).toBe(revisionBeforeAuthorizedResize);
    useEditorStore.getState().resizeCanvas(24, 24, 'top-left', { isolationToken: token });
    expect(useEditorStore.getState().document?.width).toBe(24);

    useEditorStore.getState().restoreDocumentSession({ ...useEditorStore.getState().captureDocumentSession(), document: source }, token);
    useEditorStore.getState().releaseDocumentIsolation(token, () => useEditorStore.getState().document === source);

    await useEditorStore.getState().withRevertedDocumentState(async () => {
      useEditorStore.getState().addLayer({ name: 'Permissive variant layer' });
      useEditorStore.getState().previewDocument({ ...useEditorStore.getState().document!, name: 'Variant preview' });
      useEditorStore.getState().undo();
      useEditorStore.getState().redo();
    });
    expect(useEditorStore.getState().document).toBe(source);

    // A variant's canvas size changes under its branch's own token, and goes with the branch.
    await useEditorStore.getState().withRevertedDocumentState(async (isolationToken) => {
      useEditorStore.getState().resizeCanvas(12, 12, 'center', { isolationToken });
      expect(useEditorStore.getState().document?.width).toBe(12);
      useEditorStore.getState().addLayer({ name: 'After the crop' });
    });

    expect(useEditorStore.getState().document).toBe(source);
  });

  it('restores and releases when disposable variant-history installation throws', async () => {
    const source = createBlankDocument(20, 20, 'Variant setup source');
    useEditorStore.getState().setDocument(source);
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (state.automationDocumentIsolationActive && state.history !== sourceSession.history) {
        throw new Error('history install subscriber failed');
      }
    });

    try {
      await expect(useEditorStore.getState().withRevertedDocumentState(async () => undefined))
        .rejects.toThrow('Automation variant failed and cleanup was incomplete.');
    } finally {
      unsubscribe();
    }

    expect(useEditorStore.getState().document).toBe(sourceSession.document);
    expect(useEditorStore.getState().history).toBe(sourceSession.history);
    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(false);
  });

  it('restores and releases after successful variant inverses even when backup disposal reports a leak', async () => {
    const source = createBlankDocument(20, 20, 'Variant disposal source');
    const undo = vi.fn();
    const disposeBackup = vi.fn(() => { throw new Error('backup release failed'); });
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ disposeBackup }));
    useEditorStore.getState().setDocument(source);

    await expect(useEditorStore.getState().withRevertedDocumentState(async () => {
      useEditorStore.getState().commitCompletedResourceCommand(
        'Disposable variant command',
        () => undefined,
        undo,
        ['variant-backup'],
      );
    })).rejects.toThrow('Automation variant cleanup was incomplete.');

    expect(undo).toHaveBeenCalledOnce();
    expect(disposeBackup).toHaveBeenCalledWith('variant-backup');
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(false);
  });

  it('surfaces a variant rejection that carries no reason after restoring the source', async () => {
    const source = createBlankDocument(20, 20, 'Variant reasonless rejection source');
    useEditorStore.getState().setDocument(source);

    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a reasonless rejection is the case under test
    await expect(useEditorStore.getState().withRevertedDocumentState(() => Promise.reject())).rejects.toBeUndefined();

    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(false);
  });

  it('detaches the public variant timeline before backup disposal can reenter undo', async () => {
    const source = createBlankDocument(20, 20, 'Variant reentrant disposal source');
    const inverse = vi.fn();
    const disposeBackup = vi.fn(() => useEditorStore.getState().undo());
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ disposeBackup }));
    useEditorStore.getState().setDocument(source);

    await useEditorStore.getState().withRevertedDocumentState(async () => {
      useEditorStore.getState().commitCompletedResourceCommand(
        'Variant command',
        () => undefined,
        inverse,
        ['variant-backup'],
      );
    });

    expect(inverse).toHaveBeenCalledOnce();
    expect(disposeBackup).toHaveBeenCalledWith('variant-backup');
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(false);
  });

  it('binds completed document commands to the installed after-document revision', () => {
    const before = createBlankDocument(20, 20, 'Before');
    const after = { ...before, name: 'After' };
    useEditorStore.getState().setDocument(before);

    const witness = useEditorStore.getState().commitDocumentChange('Rename document', before, after);

    expect(useEditorStore.getState().document?.name).toBe('After');
    expect(useEditorStore.getState().document?.revision).toBe(after.revision + 1);
    expect(witness).toEqual({ documentId: after.id, revision: after.revision + 1 });
  });

  it('restores the exact document, viewport, undo and redo timeline without serialization', () => {
    useEditorStore.getState().setDocument(createBlankDocument(100, 50, 'First'), { dirty: true, savedProjectName: 'first.gimpshop' });
    useEditorStore.getState().addLayer({ name: 'Retained layer' });
    const retainedLayerIds = useEditorStore.getState().document?.layers.map((layer) => layer.id) ?? [];
    useEditorStore.getState().setLayerSelection(retainedLayerIds, retainedLayerIds[retainedLayerIds.length - 1]);
    useEditorStore.getState().setViewport({ zoom: 2, panX: 12, panY: -7 });
    const retained = useEditorStore.getState().captureDocumentSession();

    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Second'));
    useEditorStore.getState().restoreDocumentSession(retained);

    expect(useEditorStore.getState().document).toBe(retained.document);
    expect(useEditorStore.getState().history).toBe(retained.history);
    expect(useEditorStore.getState().viewport).toEqual({ zoom: 2, panX: 12, panY: -7 });
    expect(useEditorStore.getState().selectedLayerIds).toEqual(retainedLayerIds);
    expect(useEditorStore.getState().savedProjectName).toBe('first.gimpshop');
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Add layer');

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);
  });

  it('reverts an automation variant branch without consuming the source redo or leaking created layers', async () => {
    const disposeLayer = vi.fn();
    const createLayer = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ createLayer, disposeLayer }));
    useEditorStore.getState().setDocument(createBlankDocument(100, 50, 'Variant source'), { dirty: false });
    useEditorStore.getState().addLayer({ name: 'Redo source' });
    useEditorStore.getState().undo();
    useEditorStore.getState().setViewport({ zoom: 1.7, panX: 15, panY: -4 });
    useEditorStore.getState().setForegroundColor('#123456');
    useEditorStore.getState().setBackgroundColor('#abcdef');
    const source = useEditorStore.getState().captureDocumentSession();
    const sourceRecentColors = useEditorStore.getState().recentColors;

    await expect(useEditorStore.getState().withRevertedDocumentState(async () => {
      useEditorStore.getState().addLayer({ name: 'Variant-only layer' });
      useEditorStore.getState().setForegroundColor('#ff0000');
      throw new Error('variant failed');
    })).rejects.toThrow('variant failed');

    const restored = useEditorStore.getState();
    expect(restored.document).toBe(source.document);
    expect(restored.history).toBe(source.history);
    expect(restored.history.redoStack).toHaveLength(1);
    expect(restored.dirty).toBe(source.dirty);
    expect(restored.viewport).toEqual({ zoom: 1.7, panX: 15, panY: -4 });
    expect(restored.foregroundColor).toBe('#123456');
    expect(restored.backgroundColor).toBe('#abcdef');
    expect(restored.recentColors).toEqual(sourceRecentColors);
    expect(restored.document?.layers.map((layer) => layer.name)).not.toContain('Variant-only layer');
    expect(createLayer).toHaveBeenCalledTimes(2);
    // One disposal belongs to the pre-existing source undo; the second is the
    // variant-only layer, proving it did not remain resident after rollback.
    expect(disposeLayer).toHaveBeenCalledTimes(2);
  });

  it('restores the exact multi-layer selection after an automation variant', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(32, 32, 'Selection source'));
    useEditorStore.getState().addLayer({ name: 'Retained selection member' });
    const sourceLayerIds = useEditorStore.getState().document?.layers.map((layer) => layer.id) ?? [];
    useEditorStore.getState().setLayerSelection(sourceLayerIds, sourceLayerIds[sourceLayerIds.length - 1]);
    const source = useEditorStore.getState().captureDocumentSession();

    await useEditorStore.getState().withRevertedDocumentState(async () => {
      useEditorStore.getState().setActiveLayer(sourceLayerIds[0]);
      expect(useEditorStore.getState().selectedLayerIds).toEqual([sourceLayerIds[0]]);
    });

    expect(useEditorStore.getState().captureDocumentSession()).toMatchObject({
      document: source.document,
      activeLayerId: source.activeLayerId,
      selectedLayerIds: source.selectedLayerIds,
    });
    expect(useEditorStore.getState().selectedLayerIds).toEqual(sourceLayerIds);
  });

  it('blocks document replacement while an automation variant branch is active', async () => {
    const source = createBlankDocument(32, 32, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });

    await useEditorStore.getState().withRevertedDocumentState(async () => {
      expect(() => useEditorStore.getState().setDocument(
        createBlankDocument(16, 16, 'Unexpected replacement'),
      )).toThrow('Automation owns the active document until the variant is restored.');
    });

    expect(useEditorStore.getState().document).toBe(source);
  });

  it('exposes the isolation lease for the global UI guard until a slow variant restores the source', async () => {
    const source = createBlankDocument(32, 32, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    let continueVariant!: () => void;
    const slowVariant = new Promise<void>((resolve) => {
      continueVariant = resolve;
    });

    const run = useEditorStore.getState().withRevertedDocumentState(async () => {
      useEditorStore.getState().addLayer({ name: 'Variant-only layer' });
      await slowVariant;
    });

    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
    // The app shell makes this lease inert, so a manual menu/shortcut mutation
    // cannot be dispatched while this branch owns the active document.
    continueVariant();
    await run;

    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(false);
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
  });

  it('disposes the closed session layer and history resources', () => {
    const document = createBlankDocument(10, 10, 'Close me');
    const disposeLayer = vi.fn();
    const disposeHistory = vi.fn();
    const bridge = createResourceBridgeMock({ disposeLayer });
    useEditorStore.getState().setResourceBridge(bridge);
    useEditorStore.getState().setDocument(document);
    const session = useEditorStore.getState().captureDocumentSession();
    session.history.undoStack.push({ label: 'Owned snapshot', do: () => undefined, undo: () => undefined, dispose: disposeHistory });

    useEditorStore.getState().disposeDocumentSession(session);

    expect(disposeLayer).toHaveBeenCalledWith(document.activeLayerId);
    expect(disposeHistory).toHaveBeenCalledOnce();
  });

  it('attempts every session resource cleanup and reports failures after the attempt', () => {
    const document = createBlankDocument(10, 10, 'Failing close');
    const first = document.layers[0]?.id;
    const second = createRasterLayer({ name: 'Second', width: 10, height: 10 });
    const twoLayer = { ...document, layers: [...document.layers, second] };
    const disposeLayer = vi.fn((id: string) => {
      if (id === first) throw new Error('first layer failed');
    });
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ disposeLayer }));
    useEditorStore.getState().setDocument(twoLayer);
    const session = useEditorStore.getState().captureDocumentSession();
    session.history.undoStack.push({ label: 'bad history', do: () => undefined, undo: () => undefined, dispose: () => { throw new Error('history failed'); } });

    expect(() => useEditorStore.getState().disposeDocumentSession(session)).toThrow('Could not dispose');
    expect(disposeLayer).toHaveBeenCalledWith(first);
    expect(disposeLayer).toHaveBeenCalledWith(second.id);
  });

  it('attempts every completed-command backup disposer when one backup fails', () => {
    const disposeBackup = vi.fn((id: string) => {
      if (id === 'first-backup') throw new Error('first backup failed');
    });
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ disposeBackup }));
    useEditorStore.getState().setDocument(createBlankDocument(10, 10, 'Backup disposal'));
    useEditorStore.getState().commitCompletedResourceCommand(
      'Owned backups',
      () => undefined,
      () => undefined,
      ['first-backup', 'second-backup'],
    );

    expect(() => useEditorStore.getState().clearHistory()).toThrow('Could not dispose');
    expect(disposeBackup).toHaveBeenCalledWith('first-backup');
    expect(disposeBackup).toHaveBeenCalledWith('second-backup');
  });

  it('detaches history before a failing explicit clear so later undo and redo cannot touch disposed commands', () => {
    const undo = vi.fn();
    const redo = vi.fn();
    const dispose = vi.fn(() => { throw new Error('backup disposal failed'); });
    useEditorStore.getState().setDocument(createBlankDocument(10, 10, 'Safe explicit clear'));
    const history = useEditorStore.getState().history;
    history.undoStack.push({ label: 'Disposed command', do: redo, undo, dispose });
    useEditorStore.setState({ history });

    expect(() => useEditorStore.getState().clearHistory()).toThrow('Could not dispose');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    useEditorStore.getState().undo();
    useEditorStore.getState().redo();
    expect(undo).not.toHaveBeenCalled();
    expect(redo).not.toHaveBeenCalled();
  });

  it('still disposes detached history when a clear-history subscriber throws after publication', () => {
    const dispose = vi.fn();
    const history = createHistoryState();
    useEditorStore.getState().setDocument(createBlankDocument(10, 10, 'Clear subscriber failure'));
    useEditorStore.setState({
      history: {
        ...history,
        undoStack: [{ label: 'Detached command', do: () => undefined, undo: () => undefined, dispose }],
      },
    });
    let threw = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!threw && state.history !== previous.history && state.history.undoStack.length === 0) {
        threw = true;
        throw new Error('clear subscriber failed');
      }
    });

    expect(() => useEditorStore.getState().clearHistory()).toThrow('clear subscriber failed');
    unsubscribe();
    expect(useEditorStore.getState().history.undoStack).toEqual([]);
    expect(useEditorStore.getState().history.redoStack).toEqual([]);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('disposes masked group and adjustment backing resources with their session', () => {
    const raster = createRasterLayer({ name: 'Pixels', width: 10, height: 10 });
    const group = createGroupLayer({ name: 'Masked group', width: 10, height: 10, hasMask: true });
    const adjustment = {
      ...createAdjustmentLayer({ name: 'Masked adjustment', width: 10, height: 10, effects: [] }),
      hasMask: true,
    };
    const document = createDocument({
      name: 'Close all resources',
      width: 10,
      height: 10,
      layers: [raster, group, adjustment],
      activeLayerId: adjustment.id,
    });
    const disposeLayer = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ disposeLayer }));
    useEditorStore.getState().setDocument(document);

    useEditorStore.getState().disposeDocumentSession(useEditorStore.getState().captureDocumentSession());

    expect(disposeLayer.mock.calls.map(([id]) => id)).toEqual([
      raster.id,
      group.id,
      adjustment.id,
    ]);
  });

  it('releases an added layer resource on undo and recreates it on redo', () => {
    const document = createBlankDocument(10, 10, 'Add lifecycle');
    const createLayer = vi.fn();
    const disposeLayer = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ createLayer, disposeLayer }));
    useEditorStore.getState().setDocument(document);

    useEditorStore.getState().addLayer({ name: 'Temporary' });
    const added = useEditorStore.getState().document?.layers.find((layer) => layer.name === 'Temporary');

    if (!added) {
      throw new Error('Expected the added layer');
    }

    expect(createLayer).toHaveBeenCalledTimes(1);
    useEditorStore.getState().undo();
    expect(disposeLayer).toHaveBeenCalledWith(added.id);
    expect(useEditorStore.getState().document?.layers.some((layer) => layer.id === added.id)).toBe(false);

    useEditorStore.getState().redo();
    expect(createLayer).toHaveBeenCalledTimes(2);
    expect(useEditorStore.getState().document?.layers.some((layer) => layer.id === added.id)).toBe(true);
  });

  it('releases every duplicated raster resource on undo and recreates the subtree on redo', () => {
    const group = createGroupLayer({ name: 'Source group', width: 10, height: 10 });
    const first = createRasterLayer({ name: 'First', width: 10, height: 10, parentId: group.id });
    const second = createRasterLayer({ name: 'Second', width: 10, height: 10, parentId: group.id });
    const document = createDocument({
      name: 'Duplicate lifecycle',
      width: 10,
      height: 10,
      layers: [group, first, second],
      activeLayerId: group.id,
    });
    const duplicateLayer = vi.fn();
    const disposeLayer = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ duplicateLayer, disposeLayer }));
    useEditorStore.getState().setDocument(document);

    useEditorStore.getState().duplicateActiveLayer();
    const sourceIds = new Set(document.layers.map((layer) => layer.id));
    const duplicatedRasterIds = useEditorStore.getState().document?.layers
      .filter((layer) => layer.type === 'raster' && !sourceIds.has(layer.id))
      .map((layer) => layer.id) ?? [];

    expect(duplicatedRasterIds).toHaveLength(2);
    expect(duplicateLayer).toHaveBeenCalledTimes(2);
    useEditorStore.getState().undo();
    expect(disposeLayer.mock.calls.map(([id]) => id)).toEqual(duplicatedRasterIds);

    useEditorStore.getState().redo();
    expect(duplicateLayer).toHaveBeenCalledTimes(4);
  });

  it('rolls back every allocated duplicate when a subtree copy fails partway through', () => {
    const group = createGroupLayer({ name: 'Source group', width: 10, height: 10 });
    const first = createRasterLayer({ name: 'First', width: 10, height: 10, parentId: group.id });
    const second = createRasterLayer({ name: 'Second', width: 10, height: 10, parentId: group.id });
    const document = createDocument({
      name: 'Failed duplicate',
      width: 10,
      height: 10,
      layers: [group, first, second],
      activeLayerId: group.id,
    });
    const attemptedIds: string[] = [];
    const duplicateLayer = vi.fn<LayerResourceBridge['duplicateLayer']>((_sourceId, target) => {
      attemptedIds.push(target.id);

      if (attemptedIds.length === 2) {
        throw new Error('simulated subtree upload failure');
      }
    });
    const disposeLayer = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ duplicateLayer, disposeLayer }));
    useEditorStore.getState().setDocument(document);

    expect(() => useEditorStore.getState().duplicateActiveLayer()).toThrow('simulated subtree upload failure');

    expect(disposeLayer.mock.calls.map(([id]) => id)).toEqual(attemptedIds);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('duplicates and releases a masked group resource entry with its subtree', () => {
    const group = createGroupLayer({ name: 'Masked group', width: 10, height: 10, hasMask: true });
    const child = createRasterLayer({ name: 'Child', width: 10, height: 10, parentId: group.id });
    const document = createDocument({
      name: 'Duplicate masked group',
      width: 10,
      height: 10,
      layers: [group, child],
      activeLayerId: group.id,
    });
    const duplicateLayer = vi.fn();
    const disposeLayer = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ duplicateLayer, disposeLayer }));
    useEditorStore.getState().setDocument(document);

    useEditorStore.getState().duplicateActiveLayer();
    const duplicateGroup = useEditorStore.getState().document?.layers.find((layer) => (
      layer.type === 'group' && layer.id !== group.id
    ));

    if (!duplicateGroup) {
      throw new Error('Expected the duplicated group');
    }

    expect(duplicateGroup.hasMask).toBe(true);
    expect(duplicateLayer).toHaveBeenCalledWith(group.id, duplicateGroup);
    useEditorStore.getState().undo();
    expect(disposeLayer).toHaveBeenCalledWith(duplicateGroup.id);

    useEditorStore.getState().redo();
    expect(duplicateLayer.mock.calls.filter(([sourceId]) => sourceId === group.id)).toHaveLength(2);
  });

  it('restores a deleted non-raster mask through its retained backup', () => {
    const group = createGroupLayer({ name: 'Masked group', width: 10, height: 10, hasMask: true });
    const document = createDocument({
      name: 'Delete masked group',
      width: 10,
      height: 10,
      layers: [group],
      activeLayerId: group.id,
    });
    const copyLayer = vi.fn();
    const copyMask = vi.fn();
    const createMask = vi.fn();
    const disposeLayer = vi.fn();
    const replaceLayer = vi.fn();
    const replaceMask = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer,
      copyMask,
      createMask,
      disposeLayer,
      replaceLayer,
      replaceMask,
    }));
    useEditorStore.getState().setDocument(document);

    useEditorStore.getState().deleteActiveLayer();
    const maskBackupId = copyMask.mock.calls[0]?.[1];

    expect(copyLayer).not.toHaveBeenCalled();
    expect(maskBackupId).toEqual(expect.any(String));
    expect(disposeLayer).toHaveBeenCalledWith(group.id);
    expect(useEditorStore.getState().document?.layers).toHaveLength(0);

    useEditorStore.getState().undo();
    expect(createMask).toHaveBeenCalledWith(group, 1);
    expect(replaceLayer).not.toHaveBeenCalled();
    expect(replaceMask).toHaveBeenCalledWith(maskBackupId, group.id);
    expect(useEditorStore.getState().document?.layers[0]).toBe(group);

    useEditorStore.getState().redo();
    expect(copyMask).toHaveBeenCalledTimes(1);
    expect(disposeLayer.mock.calls.filter(([id]) => id === group.id)).toHaveLength(2);
  });

  it('rolls back an add-layer texture when allocation throws after creating its id', () => {
    const document = createBlankDocument(10, 10, 'Failed add');
    const disposeLayer = vi.fn();
    let allocatedId: string | null = null;
    const createLayer = vi.fn<LayerResourceBridge['createLayer']>((layer) => {
      allocatedId = layer.id;
      throw new Error('simulated upload failure');
    });
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ createLayer, disposeLayer }));
    useEditorStore.getState().setDocument(document);

    expect(() => useEditorStore.getState().addLayer({ name: 'Failed layer' })).toThrow('simulated upload failure');

    expect(disposeLayer).toHaveBeenCalledWith(allocatedId);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('releases a non-raster mask dummy source when adding the mask is undone', () => {
    const group = createGroupLayer({ name: 'Group', width: 10, height: 10 });
    const document = createDocument({
      name: 'Group mask lifecycle',
      width: 10,
      height: 10,
      layers: [group],
      activeLayerId: group.id,
    });
    const createMask = vi.fn();
    const deleteMask = vi.fn();
    const disposeLayer = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ createMask, deleteMask, disposeLayer }));
    useEditorStore.getState().setDocument(document);

    useEditorStore.getState().addLayerMask('white');
    useEditorStore.getState().undo();

    expect(disposeLayer).toHaveBeenCalledWith(group.id);
    expect(deleteMask).not.toHaveBeenCalled();
    useEditorStore.getState().redo();
    expect(createMask).toHaveBeenCalledTimes(2);
  });

  it('rolls back a partial raster or non-raster mask allocation when createMask throws', () => {
    const raster = createBlankDocument(10, 10, 'Failed raster mask');
    const deleteMask = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      createMask: () => { throw new Error('raster allocation failed after allocation'); },
      deleteMask,
    }));
    useEditorStore.getState().setDocument(raster);
    expect(() => useEditorStore.getState().addLayerMask('white')).toThrow('raster allocation failed');
    expect(deleteMask).toHaveBeenCalledWith(raster.activeLayerId);
    expect(useEditorStore.getState().document).toBe(raster);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    const group = createGroupLayer({ name: 'Failed group mask', width: 10, height: 10 });
    const groupDocument = createDocument({ name: 'Failed group mask', width: 10, height: 10, layers: [group], activeLayerId: group.id });
    const disposeLayer = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      createMask: () => { throw new Error('group allocation failed after allocation'); },
      disposeLayer,
    }));
    useEditorStore.getState().setDocument(groupDocument);
    expect(() => useEditorStore.getState().addLayerMask('white')).toThrow('group allocation failed');
    expect(disposeLayer).toHaveBeenCalledWith(group.id);
    expect(useEditorStore.getState().document).toBe(groupDocument);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('resolves a fresh bridge for exact mask bytes on undo and redo after context restore', () => {
    useEditorStore.getState().newDocument(2, 1, 'transparent');
    const firstUploads: number[][] = []; const secondUploads: number[][] = []; const firstDeletes = vi.fn(); const secondDeletes = vi.fn();
    const first = createResourceBridgeMock({ uploadMask: (_id, _width, _height, data) => firstUploads.push(Array.from(data)), deleteMask: firstDeletes });
    const second = createResourceBridgeMock({ uploadMask: (_id, _width, _height, data) => secondUploads.push(Array.from(data)), deleteMask: secondDeletes });
    useEditorStore.getState().setResourceBridge(first);
    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(2, 1, new Float32Array([1, 0])), 'Exact reviewed selection');
    useEditorStore.getState().addLayerMask('selection');
    expect(firstUploads).toEqual([[1, 0]]);

    useEditorStore.getState().setResourceBridge(second);
    useEditorStore.getState().undo();
    expect(secondDeletes).toHaveBeenCalledTimes(1);
    useEditorStore.getState().redo();
    expect(secondUploads).toEqual([[1, 0]]);
  });

  it('fails undo and redo before metadata publication when the current bridge is missing', () => {
    useEditorStore.getState().newDocument(2, 1, 'transparent');
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock());
    useEditorStore.getState().addLayerMask('white');
    useEditorStore.getState().setResourceBridge(null);
    expect(() => useEditorStore.getState().undo()).toThrow('backing store is unavailable');
    expect(activeLayer().hasMask).toBe(true);

    const restored = createResourceBridgeMock();
    useEditorStore.getState().setResourceBridge(restored);
    useEditorStore.getState().undo();
    expect(activeLayer().hasMask).toBe(false);
    useEditorStore.getState().setResourceBridge(null);
    expect(() => useEditorStore.getState().redo()).toThrow('backing store is unavailable');
    expect(activeLayer().hasMask).toBe(false);
  });

  it('fails undo without publishing metadata when deleteMask replaces the live bridge', () => {
    useEditorStore.getState().newDocument(2, 1, 'transparent');
    const stable = createResourceBridgeMock();
    useEditorStore.getState().setResourceBridge(stable);
    useEditorStore.getState().addLayerMask('white');
    const maskedDocument = useEditorStore.getState().document;
    const undoLength = useEditorStore.getState().history.undoStack.length;
    const redoLength = useEditorStore.getState().history.redoStack.length;
    const replacement = createResourceBridgeMock();
    const swapping = createResourceBridgeMock({
      deleteMask: () => { useEditorStore.getState().setResourceBridge(replacement); },
    });
    useEditorStore.getState().setResourceBridge(swapping);

    expect(() => useEditorStore.getState().undo()).toThrow('backing store changed while removing the mask');
    expect(useEditorStore.getState().document).toBe(maskedDocument);
    expect(activeLayer().hasMask).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(undoLength);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(redoLength);
  });
});

describe('editorStore fresh blank canvas lifecycle', () => {
  it('allocates a transparent raster resource for automation-created blank documents', () => {
    const document = createBlankDocument(100, 50, 'Automation blank');
    const created: Array<{ fill: readonly [number, number, number, number] | undefined; layerId: string }> = [];
    const bridge = createResourceBridgeMock({
      createLayer: (layer, fill) => created.push({ fill, layerId: layer.id }),
    });

    initializeBlankDocumentResources(document, bridge);

    expect(created).toEqual([{
      fill: [0, 0, 0, 0],
      layerId: document.activeLayerId,
    }]);
  });

  it('keeps launch guidance through view, workspace, and structural changes until content is authored', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');

    useEditorStore.getState().setActiveTool('brush');
    useEditorStore.getState().setViewport({ panX: 12, panY: -4, zoom: 1.5 });
    useEditorStore.getState().setExperienceMode('pro');
    useEditorStore.getState().markDocumentSaved('blank.gimpshop');

    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');

    useEditorStore.getState().addLayer();

    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');
    let undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Add layer');

    useEditorStore.getState().addTextLayer({ content: 'Hello' });

    expect(useEditorStore.getState().documentStartContext).toBeNull();
    undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Add text layer');
  });

  it('restores and reconsumes launch guidance when the first authored content is undone and redone', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayer({ fill: 'white' });

    expect(useEditorStore.getState().documentStartContext).toBeNull();

    useEditorStore.getState().undo();

    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');

    useEditorStore.getState().redo();

    expect(useEditorStore.getState().documentStartContext).toBeNull();
  });

  it('makes completed document and pixel-resource content boundaries reversible', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const beforePlacement = useEditorStore.getState().document;

    if (!beforePlacement) {
      throw new Error('Expected a document');
    }

    useEditorStore.getState().commitDocumentChange(
      'Place image',
      beforePlacement,
      { ...beforePlacement, name: 'Placed content' },
      { consumesFreshCanvas: true },
    );

    expect(useEditorStore.getState().documentStartContext).toBeNull();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().documentStartContext).toBeNull();

    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().commitCompletedResourceCommand(
      'Brush stroke',
      () => undefined,
      () => undefined,
      undefined,
      undefined,
      { consumesFreshCanvas: true },
    );

    expect(useEditorStore.getState().documentStartContext).toBeNull();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().documentStartContext).toBeNull();
  });

  it('clears fresh-canvas guidance for loaded documents and accepts an explicit blank-canvas boundary', () => {
    const layer = createRasterLayer({ id: 'loaded', name: 'Loaded image', width: 80, height: 40 });
    const document = createDocument({
      id: 'loaded-document',
      name: 'Loaded image',
      width: 80,
      height: 40,
      layers: [layer],
      activeLayerId: layer.id,
    });

    useEditorStore.getState().setDocument(document, {
      dirty: true,
      startContext: 'blank-canvas',
    });
    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');

    useEditorStore.getState().setDocument(document, { dirty: false });
    expect(useEditorStore.getState().documentStartContext).toBeNull();

    useEditorStore.getState().setDocument(null);
    expect(useEditorStore.getState().documentStartContext).toBeNull();
  });

  it('does not consume launch guidance for canonical no-op document commands', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer');
    }

    useEditorStore.getState().setLayerOffset(layerId, { x: 0, y: 0 });
    useEditorStore.getState().setLayerOpacity(layerId, 1);
    useEditorStore.getState().setLayerVisibility(layerId, true);
    useEditorStore.getState().setLayerLocked(layerId, false);
    useEditorStore.getState().selectNone();
    const document = useEditorStore.getState().document;

    if (!document) {
      throw new Error('Expected a document');
    }

    useEditorStore.getState().commitDocumentChange('No-op preview', document, document);

    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('preserves launch guidance across a canceled document preview', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const before = useEditorStore.getState().document;
    const layerId = before?.activeLayerId;

    if (!before || !layerId) {
      throw new Error('Expected an active layer');
    }

    const opacity = useEditorStore.getState().beginLayerOpacityChange(layerId);
    if (opacity.status !== 'started') throw new Error('Expected an opacity token.');
    expect(useEditorStore.getState().previewLayerOpacity(opacity.token, 0.5).status).toBe('previewed');

    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    expect(useEditorStore.getState().cancelLayerOpacityChange(opacity.token).status).toBe('cancelled');

    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});

describe('editorStore.applyPreset', () => {
  it('commits the exact deterministic nodes shown by a look audition as one undoable command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const before = useEditorStore.getState().document;
    const preset = getPreset('portra-soft');
    const layerId = before?.activeLayerId;

    if (!before || !preset || !layerId) {
      throw new Error('Expected a document, active layer, and Portra Soft preset');
    }

    const expected = instantiateOpPresetNodes(
      preset,
      opPresetInstanceKey(before.id, before.revision, layerId, preset.id),
    );

    useEditorStore.getState().applyPreset(preset.id);

    expect(activeLayer().effects).toEqual(expected);
    expect(useEditorStore.getState().selectedEffectId).toBe(expected[expected.length - 1]?.id);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Apply Portra Soft');
    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');

    useEditorStore.getState().undo();

    expect(activeLayer().effects).toEqual([]);
    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');

    useEditorStore.getState().redo();

    expect(activeLayer().effects).toEqual(expected);
    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');
  });

  it('applies a captured definition without consulting mutable custom presets', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const captured = { id: 'queued-look', label: 'Queued Look', nodes: [{ type: 'brightness-contrast' as const, params: { contrast: 0.31 } }] };
    // Simulate deletion or replacement after a durable job was reviewed.
    useEditorStore.setState({ customPresets: [{ ...captured, label: 'Mutated Look', nodes: [{ type: 'vibrance', params: { vibrance: 0.8 } }] }] });

    useEditorStore.getState().applyPresetDefinition(captured);

    expect(activeLayer().effects).toMatchObject([{ type: 'brightness-contrast', params: { contrast: 0.31 } }]);
    expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Apply Queued Look');
  });
});

function activeLayerOffset(): { x: number; y: number } {
  const document = useEditorStore.getState().document;
  const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId);

  if (!layer) {
    throw new Error('Expected an active layer');
  }

  return layer.offset;
}

function activeLayer() {
  const document = useEditorStore.getState().document;
  const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId);

  if (!layer) {
    throw new Error('Expected an active layer');
  }

  return layer;
}

function layerByName(name: string) {
  const document = useEditorStore.getState().document;
  const layer = document?.layers.find((candidate) => candidate.name === name);

  if (!layer) {
    throw new Error('Expected layer named ' + name);
  }

  return layer;
}

function layerNames(): string[] {
  const document = useEditorStore.getState().document;

  if (!document) {
    throw new Error('Expected a document');
  }

  return document.layers.map((layer) => layer.name);
}

function documentGuides() {
  const document = useEditorStore.getState().document;

  if (!document) {
    throw new Error('Expected a document');
  }

  return document.guides;
}

function rectMask(width: number, height: number, x: number, y: number, w: number, h: number): Float32Array {
  const mask = new Float32Array(width * height);

  for (let row = y; row < y + h; row += 1) {
    for (let column = x; column < x + w; column += 1) {
      mask[row * width + column] = 1;
    }
  }

  return mask;
}

function createResourceBridgeMock(overrides: Partial<LayerResourceBridge> = {}): LayerResourceBridge {
  const bridge: LayerResourceBridge = {
    applyCoverage: () => {},
    applyCoverageRegion: () => {},
    applyDisplacementWarp: () => {},
    applyImage: () => {},
    applyMask: () => {},
    captureCompositeSample: () => null,
    captureHistogram: () => null,
    clearLayer: () => {},
    copyLayer: () => {},
    copyMask: () => {},
    createLayer: () => {},
    createMask: () => {},
    deleteMask: () => {},
    disposeBackup: () => {},
    disposeLayer: () => {},
    duplicateLayer: () => {},
    flipLayer: () => {},
    getPerfStats: () => null,
    invalidateEffectCache: () => {},
    invalidateEffectCaches: () => {},
    installLayerPixelsChecked: () => true,
    replaceLayer: () => {},
    replaceMask: () => {},
    resampleDrawable: () => {},
    restoreLayer: () => {},
    restoreMask: () => {},
    rotateLayer: () => {},
    runBenchmark: () => null,
    uploadMask: () => {},
    ...overrides,
  };
  // The ordinary store suite does not model a compositor. Model the checked
  // replacement boundary by delegating to its existing fake image sink, so
  // text lifecycle expectations continue to observe a completed install.
  if (!bridge.replaceLayerPixelsChecked) {
    bridge.replaceLayerPixelsChecked = (layer, width, height, pixels) => {
      bridge.applyImage(layer.id, 'layer', width, height, pixels, 1);
      return true;
    };
  }
  return bridge;
}

function deferredLayerSelectionReadback() {
  let resolve!: (pixels: LayerSelectionPixels) => void;
  const promise = new Promise<LayerSelectionPixels>((done) => { resolve = done; });
  return { promise, resolve };
}

function withCanvasDocumentStub(run: () => void): void {
  const globalWithDocument = globalThis as unknown as { document?: Document };
  const previousDocument = globalWithDocument.document;

  const createStubCanvas = () => {
    const canvas = { width: 1, height: 1 };
    const context = {
      clearRect: () => {},
      fillStyle: '#000000',
      fillText: () => {},
      font: '',
      getImageData: () => {
        const data = new Uint8ClampedArray(canvas.width * canvas.height * 4);
        const alphaIndex = Math.min(data.length - 1, 3);
        data[alphaIndex] = 255;
        return { data };
      },
      measureText: (text: string) => ({ width: text.length * 8 }),
      textAlign: 'left',
      textBaseline: 'top',
    };

    return {
      getContext: () => context as unknown as CanvasRenderingContext2D,
      get height() {
        return canvas.height;
      },
      set height(value: number) {
        canvas.height = value;
      },
      get width() {
        return canvas.width;
      },
      set width(value: number) {
        canvas.width = value;
      },
    };
  };

  globalWithDocument.document = {
    createElement: (tagName: string) => {
      if (tagName !== 'canvas') {
        throw new Error('Unexpected test element: ' + tagName);
      }

      return createStubCanvas() as unknown as HTMLCanvasElement;
    },
  } as unknown as Document;

  try {
    run();
  } finally {
    if (previousDocument) {
      globalWithDocument.document = previousDocument;
    } else {
      delete globalWithDocument.document;
    }
  }
}

describe('editorStore.resizeCanvas', () => {
  it('routes exact resize operations to the checked Canvas host without changing model state first', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const before = useEditorStore.getState().document;
    const historyBefore = useEditorStore.getState().history;
    const executeManualDocumentGeometry = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ executeManualDocumentGeometry }));

    useEditorStore.getState().resizeCanvas(120, 70);
    useEditorStore.getState().resizeCanvas(120, 70, 'center');

    expect(executeManualDocumentGeometry).toHaveBeenNthCalledWith(1, { kind: 'resize-canvas', width: 120, height: 70, anchor: 'top-left' });
    expect(executeManualDocumentGeometry).toHaveBeenNthCalledWith(2, { kind: 'resize-canvas', width: 120, height: 70, anchor: 'center' });
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history).toBe(historyBefore);
  });

  it('refuses a bridge-less manual resize without unchecked model or history mutation', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const before = useEditorStore.getState().document;
    const historyBefore = useEditorStore.getState().history;

    useEditorStore.getState().resizeCanvas(120, 70, 'center');

    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history).toBe(historyBefore);
  });
});

describe('editorStore guides', () => {
  it('adds a clamped guide as an undoable command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    const guideId = useEditorStore.getState().addGuide('vertical', 140);

    expect(guideId).toEqual(expect.any(String));
    expect(documentGuides()).toEqual([
      { id: guideId, orientation: 'vertical', position: 100 },
    ]);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Add vertical guide');

    useEditorStore.getState().undo();
    expect(documentGuides()).toEqual([]);

    useEditorStore.getState().redo();
    expect(documentGuides()).toEqual([
      { id: guideId, orientation: 'vertical', position: 100 },
    ]);
  });

  it('returns an existing duplicate and rejects invalid or documentless additions without history churn', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const guideId = useEditorStore.getState().addGuide('horizontal', 25);
    const historyLength = useEditorStore.getState().history.undoStack.length;

    expect(useEditorStore.getState().addGuide('horizontal', 25)).toBe(guideId);
    expect(useEditorStore.getState().addGuide('horizontal', Number.NaN)).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);

    useEditorStore.getState().setDocument(null);
    expect(useEditorStore.getState().addGuide('vertical', 10)).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('adds a grid of guides as one step, leaving out the ones already there', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addGuide('vertical', 50);
    const lines = [{ orientation: 'vertical', position: 50 }, { orientation: 'horizontal', position: 25 }, { orientation: 'horizontal', position: 40 }] as const;
    const steps = useEditorStore.getState().history.undoStack.length;

    expect(useEditorStore.getState().addGuides(lines)).toBe(2);
    expect(documentGuides()).toHaveLength(3);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(steps + 1);
    expect(useEditorStore.getState().addGuides(lines)).toBe(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(steps + 1);
    useEditorStore.getState().undo();
    expect(documentGuides()).toHaveLength(1);
  });

  it('moves guides with clamping and skips missing or unchanged moves', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const guideId = useEditorStore.getState().addGuide('horizontal', 20);

    if (!guideId) {
      throw new Error('Expected guide id');
    }

    const historyBefore = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().moveGuide(guideId, 80);

    expect(documentGuides()[0]?.position).toBe(50);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyBefore + 1);

    useEditorStore.getState().moveGuide(guideId, 50);
    useEditorStore.getState().moveGuide('missing', 10);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyBefore + 1);

    useEditorStore.getState().undo();
    expect(documentGuides()[0]?.position).toBe(20);
    useEditorStore.getState().redo();
    expect(documentGuides()[0]?.position).toBe(50);
  });

  it('deletes one guide and clears the remainder without no-op history entries', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const verticalId = useEditorStore.getState().addGuide('vertical', 20);
    const horizontalId = useEditorStore.getState().addGuide('horizontal', 30);

    if (!verticalId || !horizontalId) {
      throw new Error('Expected guide ids');
    }

    useEditorStore.getState().deleteGuide(verticalId);
    expect(documentGuides().map((guide) => guide.id)).toEqual([horizontalId]);

    const afterDelete = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().deleteGuide('missing');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(afterDelete);

    useEditorStore.getState().clearGuides();
    expect(documentGuides()).toEqual([]);

    const afterClear = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().clearGuides();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(afterClear);

    useEditorStore.getState().undo();
    expect(documentGuides().map((guide) => guide.id)).toEqual([horizontalId]);
  });

  it('routes flips and quarter turns to the checked Canvas host without publishing an unchecked model', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const before = useEditorStore.getState().document;
    const historyBefore = useEditorStore.getState().history;
    const executeManualDocumentGeometry = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ executeManualDocumentGeometry }));

    useEditorStore.getState().flipDocument('horizontal');
    useEditorStore.getState().rotateDocument(true);
    expect(executeManualDocumentGeometry).toHaveBeenNthCalledWith(1, { kind: 'flip-horizontal' });
    expect(executeManualDocumentGeometry).toHaveBeenNthCalledWith(2, { kind: 'rotate-90-cw' });
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history).toBe(historyBefore);
  });
});

describe('editorStore.resetEffectParams', () => {
  it('restores every parameter and opacity to op defaults as one undoable command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const node = activeLayer().effects[0];

    if (!node) {
      throw new Error('Expected an effect node');
    }

    const defaults = { ...node.params };
    const firstParam = Object.keys(node.params)[0];

    if (!firstParam) {
      throw new Error('Expected at least one parameter');
    }

    useEditorStore.getState().setEffectParam(layerId, node.id, firstParam, 0.9);
    useEditorStore.getState().setEffectOpacity(layerId, node.id, 0.3);

    const tuned = activeLayer().effects[0];
    expect(tuned?.params[firstParam]).toBe(0.9);
    expect(tuned?.opacity).toBe(0.3);

    const undoBefore = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().resetEffectParams(layerId, node.id);

    const reset = activeLayer().effects[0];
    expect(reset?.params).toEqual(defaults);
    expect(reset?.opacity).toBe(1);
    expect(useEditorStore.getState().history.undoStack.length).toBe(undoBefore + 1);

    useEditorStore.getState().undo();
    const afterUndo = activeLayer().effects[0];
    expect(afterUndo?.params[firstParam]).toBe(0.9);
    expect(afterUndo?.opacity).toBe(0.3);
  });

  it('is a no-op with no history entry when the node is already at defaults', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const node = activeLayer().effects[0];

    if (!node) {
      throw new Error('Expected an effect node');
    }

    const undoBefore = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().resetEffectParams(layerId, node.id);
    expect(useEditorStore.getState().history.undoStack.length).toBe(undoBefore);
  });

  it.each([
    'levels',
    'curves',
    'hue-saturation',
    'color-balance',
    'selective-color',
    'gradient-map',
  ] as const)('is a no-op with zero History entries on untouched %s structured defaults', (type) => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document!.activeLayerId!;
    useEditorStore.getState().addEffectToActiveLayer(type);
    const node = activeLayer().effects[0]!;
    const documentBefore = useEditorStore.getState().document;
    const undoBefore = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().resetEffectParams(layerId, node.id);

    expect(useEditorStore.getState().document).toBe(documentBefore);
    expect(useEditorStore.getState().history.undoStack.length).toBe(undoBefore);
  });

  it('restores modified structured defaults without aliasing shared registry objects', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document!.activeLayerId!;

    useEditorStore.getState().addEffectToActiveLayer('curves');
    const curvesNode = activeLayer().effects[0]!;
    const curvesSpec = getOpDefinition('curves').params.find((spec) => spec.name === 'curves')!;
    const bentCurves = JSON.parse(JSON.stringify(curvesSpec.defaultValue));
    bentCurves.value = [{ id: 'p0', x: 0, y: 0 }, { id: 'p1', x: 0.5, y: 0.75 }, { id: 'p2', x: 1, y: 1 }];
    useEditorStore.getState().setEffectParam(layerId, curvesNode.id, 'curves', bentCurves);
    useEditorStore.getState().resetEffectParams(layerId, curvesNode.id);

    const resetCurves = activeLayer().effects[0]!;
    expect(resetCurves.params.curves).toEqual(curvesSpec.defaultValue);
    expect(resetCurves.params.curves).not.toBe(curvesSpec.defaultValue);

    useEditorStore.getState().addEffectToActiveLayer('color-balance');
    const cbNode = activeLayer().effects[1]!;
    const cbSpec = getOpDefinition('color-balance').params.find((spec) => spec.name === 'cyanRed')!;
    useEditorStore.getState().setEffectParam(layerId, cbNode.id, 'cyanRed', [0.5, 0, -0.25]);
    useEditorStore.getState().resetEffectParams(layerId, cbNode.id);

    const resetCb = activeLayer().effects[1]!;
    expect(resetCb.params.cyanRed).toEqual(cbSpec.defaultValue);
    expect(resetCb.params.cyanRed).not.toBe(cbSpec.defaultValue);
  });

  it('preserves a locked seed across reset and skips History when only the locked seed differs', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document!.activeLayerId!;
    useEditorStore.getState().addEffectToActiveLayer('noise-rgb');
    const node = activeLayer().effects[0]!;
    useEditorStore.getState().setEffectParam(layerId, node.id, 'seed', 7777);
    useEditorStore.getState().setEffectParam(layerId, node.id, 'red', 0.85);
    setSeedLocked(node.id, true);

    try {
      useEditorStore.getState().resetEffectParams(layerId, node.id);
      const reset = activeLayer().effects[0]!;
      expect(reset.params.seed).toBe(7777);
      expect(reset.params.red).toBe(node.params.red);

      const undoBefore = useEditorStore.getState().history.undoStack.length;
      useEditorStore.getState().resetEffectParams(layerId, node.id);
      expect(useEditorStore.getState().history.undoStack.length).toBe(undoBefore);
    } finally {
      setSeedLocked(node.id, false);
    }
  });
});

describe('editorStore.setLayerStyleParam coalescing', () => {
  /**
   * Layer styles are model-only, so a live slider drag collapses through `coalesceKey` +
   * `undoDocument` instead of carrying its own draft state — the Blend If contract. Without a
   * key every step is its own entry, which is what the Inspector shipped.
   */
  it('merges writes that share a key and undoes to the retained pre-gesture document', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('drop-shadow');
    const style = activeLayer().styles[0];

    if (!style) {
      throw new Error('Expected a layer style');
    }

    const before = useEditorStore.getState().document;

    if (!before) {
      throw new Error('Expected a document');
    }

    const depth = useEditorStore.getState().history.undoStack.length;
    const gesture = { coalesceKey: 'layer-style-param:test:distance:1', undoDocument: before };

    for (const value of [10, 20, 30, 40]) {
      useEditorStore.getState().setLayerStyleParam(style.id, 'distance', value, gesture);
    }

    expect(activeLayer().styles[0]?.params.distance).toBe(40);
    expect(useEditorStore.getState().history.undoStack.length).toBe(depth + 1);

    useEditorStore.getState().undo();
    expect(activeLayer().styles[0]?.params.distance).toBe(8);
  });

  it('keeps unkeyed writes as separate entries', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('drop-shadow');
    const style = activeLayer().styles[0];

    if (!style) {
      throw new Error('Expected a layer style');
    }

    const depth = useEditorStore.getState().history.undoStack.length;

    for (const value of [10, 20, 30, 40]) {
      useEditorStore.getState().setLayerStyleParam(style.id, 'distance', value);
    }

    expect(useEditorStore.getState().history.undoStack.length).toBe(depth + 4);
  });

  it('does not merge two gestures on the same parameter', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('drop-shadow');
    const style = activeLayer().styles[0];

    if (!style) {
      throw new Error('Expected a layer style');
    }

    const depth = useEditorStore.getState().history.undoStack.length;
    const first = useEditorStore.getState().document;

    if (!first) {
      throw new Error('Expected a document');
    }

    useEditorStore.getState().setLayerStyleParam(style.id, 'distance', 10, {
      coalesceKey: 'layer-style-param:test:distance:1',
      undoDocument: first,
    });
    const second = useEditorStore.getState().document;

    if (!second) {
      throw new Error('Expected a document');
    }

    useEditorStore.getState().setLayerStyleParam(style.id, 'distance', 20, {
      coalesceKey: 'layer-style-param:test:distance:2',
      undoDocument: second,
    });

    expect(useEditorStore.getState().history.undoStack.length).toBe(depth + 2);
    useEditorStore.getState().undo();
    expect(activeLayer().styles[0]?.params.distance).toBe(10);
  });
});

describe('editorStore.resetLayerStyleParams', () => {
  it('restores every parameter to preset defaults as one undoable command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().addLayerStyle('drop-shadow');
    const style = activeLayer().styles[0];

    if (!style) {
      throw new Error('Expected a layer style');
    }

    const defaults = { ...style.params };

    useEditorStore.getState().setLayerStyleParam(style.id, 'distance', 42);
    useEditorStore.getState().setLayerStyleParam(style.id, 'size', 30);

    const tuned = activeLayer().styles[0];
    expect(tuned?.params.distance).toBe(42);
    expect(tuned?.params.size).toBe(30);

    const undoBefore = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().resetLayerStyleParams(layerId, style.id);

    const reset = activeLayer().styles[0];
    expect(reset?.params).toEqual(defaults);
    expect(useEditorStore.getState().history.undoStack.length).toBe(undoBefore + 1);

    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Reset Drop Shadow');

    useEditorStore.getState().undo();
    const afterUndo = activeLayer().styles[0];
    expect(afterUndo?.params.distance).toBe(42);
    expect(afterUndo?.params.size).toBe(30);
  });

  it('is a no-op with no history entry when the style is already at defaults', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().addLayerStyle('stroke');
    const style = activeLayer().styles[0];

    if (!style) {
      throw new Error('Expected a layer style');
    }

    const undoBefore = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().resetLayerStyleParams(layerId, style.id);
    expect(useEditorStore.getState().history.undoStack.length).toBe(undoBefore);
  });
});

describe('editorStore effect-param preview revisions', () => {
  function topUndoLabel(): string | undefined {
    const { undoStack } = useEditorStore.getState().history;
    return undoStack[undoStack.length - 1]?.label;
  }

  function setupEffectDraft() {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const node = activeLayer().effects[0];

    if (!node) {
      throw new Error('Expected an effect node');
    }

    const firstParam = Object.keys(node.params)[0];

    if (!firstParam) {
      throw new Error('Expected at least one parameter');
    }

    return { layerId, nodeId: node.id, firstParam };
  }

  it('stamps a transient (negative) revision on preview ticks while a draft is active', () => {
    const { layerId, nodeId, firstParam } = setupEffectDraft();
    const committedRevision = useEditorStore.getState().document?.revision ?? null;
    expect(committedRevision).not.toBeNull();
    expect(isTransientRenderRevision(committedRevision as number)).toBe(false);

    const draft = useEditorStore.getState().beginEffectParamChange(layerId, nodeId);
    if (draft.status !== 'started') throw new Error('Expected an effect draft.');
    useEditorStore.getState().previewEffectParam(draft.token, firstParam, 0.4);
    const firstTick = useEditorStore.getState().document?.revision ?? null;
    expect(firstTick).not.toBeNull();
    expect(isTransientRenderRevision(firstTick as number)).toBe(true);

    useEditorStore.getState().previewEffectParam(draft.token, firstParam, 0.6);
    const secondTick = useEditorStore.getState().document?.revision ?? null;
    // Unique per tick so the compositor re-renders each frame during the drag.
    expect(secondTick).not.toBe(firstTick);
    expect(isTransientRenderRevision(secondTick as number)).toBe(true);
  });

  it('does not stamp a transient revision when there is no active draft (keyboard/discrete edits)', () => {
    const { layerId, nodeId, firstParam } = setupEffectDraft();

    useEditorStore.getState().setEffectParam(layerId, nodeId, firstParam, 0.4);
    const revision = useEditorStore.getState().document?.revision ?? null;
    expect(revision).not.toBeNull();
    expect(isTransientRenderRevision(revision as number)).toBe(false);
  });

  it('restores a real, positive, monotonic revision on commit and records history', () => {
    const { layerId, nodeId, firstParam } = setupEffectDraft();
    const before = useEditorStore.getState().document?.revision ?? 0;
    const undoBefore = useEditorStore.getState().history.undoStack.length;

    const draft = useEditorStore.getState().beginEffectParamChange(layerId, nodeId);
    if (draft.status !== 'started') throw new Error('Expected an effect draft.');
    useEditorStore.getState().previewEffectParam(draft.token, firstParam, 0.4);
    useEditorStore.getState().previewEffectParam(draft.token, firstParam, 0.7);
    useEditorStore.getState().commitEffectParamChange(draft.token);

    const after = useEditorStore.getState().document?.revision ?? null;
    expect(after).not.toBeNull();
    expect(isTransientRenderRevision(after as number)).toBe(false);
    expect(after as number).toBeGreaterThan(before);
    expect(activeLayer().effects[0]?.params[firstParam]).toBe(0.7);
    expect(useEditorStore.getState().history.undoStack.length).toBe(undoBefore + 1);
    expect(topUndoLabel()).toBe('Brightness-Contrast: Brightness');
  });

  it('names the effect and parameter for a param-slider drag', () => {
    const { layerId, nodeId, firstParam } = setupEffectDraft();

    const draft = useEditorStore.getState().beginEffectParamChange(layerId, nodeId, 'param');
    if (draft.status !== 'started') throw new Error('Expected an effect draft.');
    useEditorStore.getState().previewEffectParam(draft.token, firstParam, 0.4);
    useEditorStore.getState().commitEffectParamChange(draft.token);

    expect(topUndoLabel()).toBe('Brightness-Contrast: Brightness');
  });

  it('distinguishes discrete edits to different parameters', () => {
    const { layerId, nodeId } = setupEffectDraft();
    const count = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().setEffectParam(layerId, nodeId, 'contrast', 0.3);
    expect(topUndoLabel()).toBe('Brightness-Contrast: Contrast');
    useEditorStore.getState().setEffectParam(layerId, nodeId, 'brightness', 0.2);
    expect(topUndoLabel()).toBe('Brightness-Contrast: Brightness');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(count + 2);
  });

  it('keeps specifically named parameter edits in the adjustment History category', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('posterize');
    const layerId = useEditorStore.getState().activeLayerId!;
    const node = activeLayer().effects[0]!;
    useEditorStore.getState().setEffectParam(layerId, node.id, 'levels', 6);
    expect(topUndoLabel()).toBe('Posterize: Levels');
    expect(useEditorStore.getState().history.undoStack.at(-1)?.icon).toBe('adjustment');
  });

  it('labels an opacity-slider drag with the effect name regardless of input method', () => {
    const { layerId, nodeId } = setupEffectDraft();

    const draft = useEditorStore.getState().beginEffectParamChange(layerId, nodeId, 'opacity');
    if (draft.status !== 'started') throw new Error('Expected an effect draft.');
    useEditorStore.getState().previewEffectOpacity(draft.token, 0.5);
    useEditorStore.getState().commitEffectParamChange(draft.token);

    expect(activeLayer().effects[0]?.opacity).toBe(0.5);
    // Direct number entry (setEffectOpacity) and slider drag must share one label.
    expect(topUndoLabel()).toBe('Change Brightness-Contrast opacity');
  });

  it('restores a real revision on the opacity preview/commit path too', () => {
    const { layerId, nodeId } = setupEffectDraft();

    const draft = useEditorStore.getState().beginEffectParamChange(layerId, nodeId, 'opacity');
    if (draft.status !== 'started') throw new Error('Expected an effect draft.');
    useEditorStore.getState().previewEffectOpacity(draft.token, 0.5);
    expect(isTransientRenderRevision(useEditorStore.getState().document?.revision as number)).toBe(true);

    useEditorStore.getState().commitEffectParamChange(draft.token);
    expect(isTransientRenderRevision(useEditorStore.getState().document?.revision as number)).toBe(false);
    expect(activeLayer().effects[0]?.opacity).toBe(0.5);
  });
});

describe('editorStore.saveCurrentLayerAsPreset', () => {
  it('uses the requested custom preset name', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');

    useEditorStore.getState().saveCurrentLayerAsPreset('Moody Punch');

    const presets = useEditorStore.getState().customPresets;
    expect(presets[presets.length - 1]?.label).toBe('Moody Punch');
  });

  it('preserves node enabled state and opacity when saving and applying a custom look', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('levels');
    const source = activeLayer().effects[0];

    if (!source) {
      throw new Error('Expected a source effect');
    }

    useEditorStore.getState().setEffectOpacity(layerId, source.id, 0.42);
    useEditorStore.getState().toggleEffect(layerId, source.id);
    const tuned = activeLayer().effects[0];

    if (!tuned) {
      throw new Error('Expected a tuned source effect');
    }

    useEditorStore.getState().saveCurrentLayerAsPreset('Faded Levels');
    const preset = useEditorStore.getState().customPresets[0];

    expect(preset?.nodes[0]?.enabled).toBe(false);
    expect(preset?.nodes[0]?.opacity).toBe(0.42);
    expect(preset?.nodes[0]?.params).toEqual(tuned.params);
    expect(preset?.nodes[0]?.params).not.toBe(tuned.params);

    if (!preset) {
      throw new Error('Expected a custom preset');
    }

    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().applyPreset(preset.id);

    const applied = activeLayer().effects[0];
    expect(applied?.id).not.toBe(source.id);
    expect(applied?.type).toBe('levels');
    expect(applied?.enabled).toBe(false);
    expect(applied?.opacity).toBe(0.42);

    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Apply Faded Levels');

    useEditorStore.getState().undo();

    expect(activeLayer().effects).toEqual([]);
  });

  it('suffixes duplicate custom preset names', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');

    useEditorStore.getState().saveCurrentLayerAsPreset('Moody Punch');
    useEditorStore.getState().saveCurrentLayerAsPreset('Moody Punch');

    expect(useEditorStore.getState().customPresets.map((preset) => preset.label)).toEqual(['Moody Punch', 'Moody Punch 2']);
  });

  it('deletes custom presets by id', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().saveCurrentLayerAsPreset('Moody Punch');
    const presetId = useEditorStore.getState().customPresets[0]?.id;

    if (!presetId) {
      throw new Error('Expected a custom preset id');
    }

    useEditorStore.getState().deleteCustomPreset(presetId);

    expect(useEditorStore.getState().customPresets).toEqual([]);
  });
});

describe('editorStore.duplicateEffect', () => {
  it('inserts a deep-cloned effect copy after the source and selects it', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('levels');
    const source = activeLayer().effects[0];

    if (!source) {
      throw new Error('Expected a source effect');
    }

    useEditorStore.getState().duplicateEffect(layerId, source.id);

    const effects = activeLayer().effects;
    expect(effects).toHaveLength(2);
    expect(effects[0]).toBe(source);
    expect(effects[1]?.id).not.toBe(source.id);
    expect(effects[1]?.type).toBe(source.type);
    expect(effects[1]?.enabled).toBe(source.enabled);
    expect(effects[1]?.opacity).toBe(source.opacity);
    expect(effects[1]?.params).toEqual(source.params);
    expect(effects[1]?.params).not.toBe(source.params);
    expect(effects[1]?.params.levels).not.toBe(source.params.levels);
    expect(useEditorStore.getState().selectedEffectId).toBe(effects[1]?.id);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Duplicate Levels');
  });

  it('undoes a duplicated effect back to the source selection', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const source = activeLayer().effects[0];

    if (!source) {
      throw new Error('Expected a source effect');
    }

    useEditorStore.getState().duplicateEffect(layerId, source.id);
    useEditorStore.getState().undo();

    expect(activeLayer().effects.map((effect) => effect.id)).toEqual([source.id]);
    expect(useEditorStore.getState().selectedEffectId).toBe(source.id);
  });
});

describe('editorStore.deleteEffects', () => {
  it('removes several effects as one undoable command and reports whether anything changed', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;
    if (!layerId) throw new Error('Expected an active layer id');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('levels');
    useEditorStore.getState().addEffectToActiveLayer('vibrance');
    const [first, second, third] = activeLayer().effects;
    if (!first || !second || !third) throw new Error('Expected three effects');
    const historyLength = useEditorStore.getState().history.undoStack.length;

    expect(useEditorStore.getState().deleteEffects('Take off', [{ layerId, nodeId: first.id }, { layerId, nodeId: third.id }])).toBe(true);
    expect(activeLayer().effects.map((effect) => effect.id)).toEqual([second.id]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength + 1);
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Take off');

    useEditorStore.getState().undo();
    expect(activeLayer().effects.map((effect) => effect.id)).toEqual([first.id, second.id, third.id]);
    expect(useEditorStore.getState().deleteEffects('Take off', [{ layerId, nodeId: 'missing' }])).toBe(false);
  });

  it('gives a remaining effect other settings in the same step', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document!.activeLayerId!;
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('vibrance');
    const before = activeLayer().effects, node = { ...before[0]!, params: { ...before[0]!.params, brightness: 0.4 } };
    const steps = useEditorStore.getState().history.undoStack.length;
    expect(useEditorStore.getState().deleteEffects('Take off', [{ layerId, nodeId: before[1]!.id }], [{ layerId, node }])).toBe(true);
    expect(activeLayer().effects).toEqual([node]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(steps + 1);
    useEditorStore.getState().undo();
    expect(activeLayer().effects).toEqual(before);
    expect(useEditorStore.getState().deleteEffects('Take off', [], [{ layerId, node: { ...node, id: 'missing' } }])).toBe(false);
  });
});

describe('editorStore.setEffectStackEnabled', () => {
  it('bypasses every effect in the stack as one undoable command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('levels');

    useEditorStore.getState().setEffectStackEnabled(layerId, false);

    expect(activeLayer().effects.map((effect) => effect.enabled)).toEqual([false, false]);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Hide adjustments');

    useEditorStore.getState().undo();

    expect(activeLayer().effects.map((effect) => effect.enabled)).toEqual([true, true]);
  });

  it('enables a mixed stack without adding history for an already enabled stack', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('levels');
    const firstEffect = activeLayer().effects[0];

    if (!firstEffect) {
      throw new Error('Expected a first effect');
    }

    useEditorStore.getState().toggleEffect(layerId, firstEffect.id);
    useEditorStore.getState().setEffectStackEnabled(layerId, true);

    expect(activeLayer().effects.map((effect) => effect.enabled)).toEqual([true, true]);
    const enabledUndoStack = useEditorStore.getState().history.undoStack;
    expect(enabledUndoStack[enabledUndoStack.length - 1]?.label).toBe('Show adjustments');

    const historyLength = enabledUndoStack.length;
    useEditorStore.getState().setEffectStackEnabled(layerId, true);

    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
  });
});

describe('editorStore effect solo target', () => {
  it('stores only view ownership and keeps it while the selected effect is tuned', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('film-grain');
    const before = useEditorStore.getState();
    const layerId = before.document?.activeLayerId;
    const node = activeLayer().effects.find((effect) => effect.type === 'film-grain');

    if (!before.document || !layerId || !node) {
      throw new Error('Expected an active film-grain effect');
    }

    const target = { documentId: before.document.id, layerId, nodeId: node.id };
    const historyLength = before.history.undoStack.length;
    const dirty = before.dirty;
    useEditorStore.getState().setEffectSoloTarget(target);

    expect(useEditorStore.getState().effectSoloTarget).toEqual(target);
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
    expect(useEditorStore.getState().dirty).toBe(dirty);

    useEditorStore.getState().setActiveLayer(layerId);
    expect(useEditorStore.getState().effectSoloTarget).toEqual(target);

    useEditorStore.getState().setEffectParam(layerId, node.id, 'intensity', 0.2);

    expect(useEditorStore.getState().effectSoloTarget).toEqual(target);
  });

  it('clears on effect selection, active-layer, workspace, and document replacement boundaries', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('film-grain');
    const document = useEditorStore.getState().document;
    const layer = activeLayer();
    const first = layer.effects[0];
    const second = layer.effects[1];

    if (!document || !first || !second) {
      throw new Error('Expected a two-effect stack');
    }

    const target = { documentId: document.id, layerId: layer.id, nodeId: second.id };
    useEditorStore.getState().setEffectSoloTarget(target);
    useEditorStore.getState().selectEffect(first.id);
    expect(useEditorStore.getState().effectSoloTarget).toBeNull();

    useEditorStore.getState().selectEffect(second.id);
    useEditorStore.getState().setEffectSoloTarget(target);
    useEditorStore.getState().addLayer();
    expect(useEditorStore.getState().effectSoloTarget).toBeNull();

    useEditorStore.getState().setActiveLayer(layer.id);
    expect(useEditorStore.getState().selectedEffectId).toBeNull();
    useEditorStore.getState().selectEffect(second.id);
    useEditorStore.getState().setEffectSoloTarget(target);
    useEditorStore.getState().resetWorkspace();
    expect(useEditorStore.getState().effectSoloTarget).toBeNull();

    useEditorStore.getState().setEffectSoloTarget(target);
    useEditorStore.getState().setDocument(createBlankDocument(20, 20));
    expect(useEditorStore.getState().effectSoloTarget).toBeNull();
  });
});

describe('editorStore.duplicateLayerStyle', () => {
  it('inserts a deep-cloned layer style copy after the source', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('drop-shadow');
    const sourceId = activeLayer().styles[0]?.id;

    if (!sourceId) {
      throw new Error('Expected a source style');
    }

    useEditorStore.getState().setLayerStyleParam(sourceId, 'size', 18);
    useEditorStore.getState().toggleLayerStyle(sourceId);
    const source = activeLayer().styles[0];

    if (!source) {
      throw new Error('Expected a tuned source style');
    }

    useEditorStore.getState().duplicateLayerStyle(source.id);

    const styles = activeLayer().styles;
    expect(styles).toHaveLength(2);
    expect(styles[0]).toBe(source);
    expect(styles[1]?.id).not.toBe(source.id);
    expect(styles[1]?.type).toBe(source.type);
    expect(styles[1]?.enabled).toBe(false);
    expect(styles[1]?.params).toEqual(source.params);
    expect(styles[1]?.params).not.toBe(source.params);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Duplicate Drop Shadow');
  });

  it('undoes a duplicated layer style', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('stroke');
    const source = activeLayer().styles[0];

    if (!source) {
      throw new Error('Expected a source style');
    }

    useEditorStore.getState().duplicateLayerStyle(source.id);
    useEditorStore.getState().undo();

    expect(activeLayer().styles.map((style) => style.id)).toEqual([source.id]);
  });
});

describe('editorStore.setLayerStylesEnabled', () => {
  it('bypasses every layer style as one undoable command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addLayerStyle('drop-shadow');
    useEditorStore.getState().addLayerStyle('stroke');

    useEditorStore.getState().setLayerStylesEnabled(layerId, false);

    expect(activeLayer().styles.map((style) => style.enabled)).toEqual([false, false]);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Hide layer styles');

    useEditorStore.getState().undo();

    expect(activeLayer().styles.map((style) => style.enabled)).toEqual([true, true]);
  });

  it('enables a mixed layer style stack without adding history for an already enabled stack', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addLayerStyle('drop-shadow');
    useEditorStore.getState().addLayerStyle('stroke');
    const firstStyle = activeLayer().styles[0];

    if (!firstStyle) {
      throw new Error('Expected a first style');
    }

    useEditorStore.getState().toggleLayerStyle(firstStyle.id);
    useEditorStore.getState().setLayerStylesEnabled(layerId, true);

    expect(activeLayer().styles.map((style) => style.enabled)).toEqual([true, true]);
    const enabledUndoStack = useEditorStore.getState().history.undoStack;
    expect(enabledUndoStack[enabledUndoStack.length - 1]?.label).toBe('Show layer styles');

    const historyLength = enabledUndoStack.length;
    useEditorStore.getState().setLayerStylesEnabled(layerId, true);

    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
  });
});

describe('editorStore.reorderLayerStyle', () => {
  it('reorders layer styles as one undoable command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addLayerStyle('drop-shadow');
    useEditorStore.getState().addLayerStyle('stroke');
    useEditorStore.getState().addLayerStyle('outer-glow');
    const [shadow, stroke, glow] = activeLayer().styles;

    if (!shadow || !stroke || !glow) {
      throw new Error('Expected three styles');
    }

    useEditorStore.getState().reorderLayerStyle(layerId, shadow.id, glow.id);

    expect(activeLayer().styles.map((style) => style.id)).toEqual([stroke.id, glow.id, shadow.id]);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Reorder layer styles');

    useEditorStore.getState().undo();

    expect(activeLayer().styles.map((style) => style.id)).toEqual([shadow.id, stroke.id, glow.id]);
  });

  it('does not add history when dropping a layer style on itself', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addLayerStyle('drop-shadow');
    const style = activeLayer().styles[0];

    if (!style) {
      throw new Error('Expected a style');
    }

    const historyLength = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().reorderLayerStyle(layerId, style.id, style.id);

    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
  });

  it('honors above/below drop placement in both drag directions', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addLayerStyle('drop-shadow');
    useEditorStore.getState().addLayerStyle('stroke');
    useEditorStore.getState().addLayerStyle('outer-glow');
    const [shadow, stroke, glow] = activeLayer().styles;

    if (!shadow || !stroke || !glow) {
      throw new Error('Expected three styles');
    }

    useEditorStore.getState().reorderLayerStyle(layerId, shadow.id, glow.id, 'above');

    expect(activeLayer().styles.map((style) => style.id)).toEqual([stroke.id, shadow.id, glow.id]);

    useEditorStore.getState().reorderLayerStyle(layerId, shadow.id, glow.id, 'below');

    expect(activeLayer().styles.map((style) => style.id)).toEqual([stroke.id, glow.id, shadow.id]);

    useEditorStore.getState().reorderLayerStyle(layerId, shadow.id, stroke.id, 'above');

    expect(activeLayer().styles.map((style) => style.id)).toEqual([shadow.id, stroke.id, glow.id]);
  });

  it('does not add history when the placed drop keeps the current order', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addLayerStyle('drop-shadow');
    useEditorStore.getState().addLayerStyle('stroke');
    const [shadow, stroke] = activeLayer().styles;

    if (!shadow || !stroke) {
      throw new Error('Expected two styles');
    }

    const historyLength = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().reorderLayerStyle(layerId, shadow.id, stroke.id, 'above');
    useEditorStore.getState().reorderLayerStyle(layerId, stroke.id, shadow.id, 'below');

    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
    expect(activeLayer().styles.map((style) => style.id)).toEqual([shadow.id, stroke.id]);
  });
});

describe('editorStore.reorderEffect drop placement', () => {
  it('inserts above or below the target row in both drag directions', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('levels');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const [first, second, third] = activeLayer().effects;

    if (!first || !second || !third) {
      throw new Error('Expected three effects');
    }

    useEditorStore.getState().reorderEffect(layerId, first.id, third.id, 'above');

    expect(activeLayer().effects.map((effect) => effect.id)).toEqual([second.id, first.id, third.id]);

    useEditorStore.getState().reorderEffect(layerId, third.id, second.id, 'above');

    expect(activeLayer().effects.map((effect) => effect.id)).toEqual([third.id, second.id, first.id]);

    useEditorStore.getState().reorderEffect(layerId, third.id, first.id, 'below');

    expect(activeLayer().effects.map((effect) => effect.id)).toEqual([second.id, first.id, third.id]);

    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Reorder adjustments');
  });

  it('does not add history when the placed drop keeps the current order', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('levels');
    const [top, bottom] = activeLayer().effects;

    if (!top || !bottom) {
      throw new Error('Expected two effects');
    }

    const historyLength = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().reorderEffect(layerId, top.id, bottom.id, 'above');
    useEditorStore.getState().reorderEffect(layerId, bottom.id, top.id, 'below');

    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
    expect(activeLayer().effects.map((effect) => effect.id)).toEqual([top.id, bottom.id]);
  });
});

describe('editorStore.customLayerStylePresets', () => {
  it('saves the active layer style stack as a custom preset', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('drop-shadow');
    const sourceId = activeLayer().styles[0]?.id;

    if (!sourceId) {
      throw new Error('Expected a source style');
    }

    useEditorStore.getState().setLayerStyleParam(sourceId, 'size', 18);
    useEditorStore.getState().toggleLayerStyle(sourceId);
    const source = activeLayer().styles[0];

    if (!source) {
      throw new Error('Expected a tuned source style');
    }

    useEditorStore.getState().saveCurrentLayerStylesAsPreset('Poster Badge');

    const preset = useEditorStore.getState().customLayerStylePresets[0];
    expect(preset?.label).toBe('Poster Badge');
    expect(preset?.styles).toHaveLength(1);
    expect(preset?.styles[0]?.type).toBe('drop-shadow');
    expect(preset?.styles[0]?.enabled).toBe(false);
    expect(preset?.styles[0]?.params).toEqual(source.params);
    expect(preset?.styles[0]?.params).not.toBe(source.params);
  });

  it('suffixes duplicate custom layer style preset names and deletes by id', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('stroke');

    useEditorStore.getState().saveCurrentLayerStylesAsPreset('Badge');
    useEditorStore.getState().saveCurrentLayerStylesAsPreset('Badge');

    expect(useEditorStore.getState().customLayerStylePresets.map((preset) => preset.label)).toEqual(['Badge', 'Badge 2']);
    const presetId = useEditorStore.getState().customLayerStylePresets[0]?.id;

    if (!presetId) {
      throw new Error('Expected a custom layer style preset id');
    }

    useEditorStore.getState().deleteCustomLayerStylePreset(presetId);

    expect(useEditorStore.getState().customLayerStylePresets.map((preset) => preset.label)).toEqual(['Badge 2']);
  });

  it('applies custom layer style presets as fresh undoable styles', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('outer-glow');
    const source = activeLayer().styles[0];

    if (!source) {
      throw new Error('Expected a source style');
    }

    useEditorStore.getState().toggleLayerStyle(source.id);
    useEditorStore.getState().saveCurrentLayerStylesAsPreset('Glow Draft');
    const preset = useEditorStore.getState().customLayerStylePresets[0];

    if (!preset) {
      throw new Error('Expected a custom layer style preset');
    }

    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().applyLayerStylePreset(preset.id);

    const applied = activeLayer().styles[0];
    expect(applied?.id).not.toBe(source.id);
    expect(applied?.type).toBe('outer-glow');
    expect(applied?.enabled).toBe(false);
    expect(applied?.params).toEqual(source.params);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Apply Glow Draft');

    useEditorStore.getState().undo();

    expect(activeLayer().styles).toEqual([]);
  });
});

describe('editorStore colors', () => {
  it('swaps foreground and background colors', () => {
    useEditorStore.getState().setForegroundColor('#112233');
    useEditorStore.getState().setBackgroundColor('#445566');

    useEditorStore.getState().swapColors();

    expect(useEditorStore.getState().foregroundColor).toBe('#445566');
    expect(useEditorStore.getState().backgroundColor).toBe('#112233');
    useEditorStore.getState().resetColors();
  });

  it('resets foreground and background colors to the editor defaults', () => {
    useEditorStore.getState().setForegroundColor('#112233');
    useEditorStore.getState().setBackgroundColor('#445566');

    useEditorStore.getState().resetColors();

    expect(useEditorStore.getState().foregroundColor).toBe('#000000');
    expect(useEditorStore.getState().backgroundColor).toBe('#ffffff');
  });

  it('tracks normalized recent foreground and background colors', () => {
    useEditorStore.getState().setForegroundColor('#ABC');
    useEditorStore.getState().setBackgroundColor('123456');
    useEditorStore.getState().setForegroundColor('#aabbcc');

    expect(useEditorStore.getState().recentColors).toEqual(['#aabbcc', '#123456']);
    expect(useEditorStore.getState().foregroundColor).toBe('#aabbcc');
    expect(useEditorStore.getState().backgroundColor).toBe('#123456');
  });

  it('caps recent colors at the newest twelve entries', () => {
    for (let index = 0; index < 14; index += 1) {
      useEditorStore.getState().setForegroundColor('#0000' + index.toString(16).padStart(2, '0'));
    }

    expect(useEditorStore.getState().recentColors).toHaveLength(12);
    expect(useEditorStore.getState().recentColors[0]).toBe('#00000d');
    expect(useEditorStore.getState().recentColors[11]).toBe('#000002');
  });

  it('clears recent colors without changing active colors', () => {
    useEditorStore.getState().setForegroundColor('#ABC');
    useEditorStore.getState().setBackgroundColor('#123456');

    useEditorStore.getState().clearRecentColors();

    expect(useEditorStore.getState().recentColors).toEqual([]);
    expect(useEditorStore.getState().foregroundColor).toBe('#aabbcc');
    expect(useEditorStore.getState().backgroundColor).toBe('#123456');
  });

  it('ignores invalid color updates', () => {
    useEditorStore.getState().setForegroundColor('#112233');
    useEditorStore.getState().setForegroundColor('not-a-color');

    expect(useEditorStore.getState().foregroundColor).toBe('#112233');
    expect(useEditorStore.getState().recentColors).toEqual(['#112233']);
  });

  it('saves normalized active colors as a bounded reusable palette', () => {
    for (let index = 0; index < 26; index += 1) {
      useEditorStore.getState().addSavedColor('#0000' + index.toString(16).padStart(2, '0'));
    }

    useEditorStore.getState().addSavedColor('#00000a');
    useEditorStore.getState().addSavedColor('not-a-color');

    expect(useEditorStore.getState().savedColors).toHaveLength(24);
    expect(useEditorStore.getState().savedColors[0]).toBe('#00000a');
    expect(useEditorStore.getState().savedColors[23]).toBe('#000002');
  });

  it('imports multiple saved palette colors in source order', () => {
    seedPalette(['#112233', '#445566']);

    useEditorStore.getState().addSavedColors(['#ABC', '#445566', '#abc', 'not-a-color']);

    expect(useEditorStore.getState().savedColors).toEqual(['#aabbcc', '#445566', '#112233']);
  });

  it('deletes saved palette colors by normalized hex value', () => {
    useEditorStore.getState().addSavedColor('#112233');
    useEditorStore.getState().addSavedColor('#ABC');

    useEditorStore.getState().deleteSavedColor('#aabbcc');
    useEditorStore.getState().deleteSavedColor('not-a-color');

    expect(useEditorStore.getState().savedColors).toEqual(['#112233']);
  });

  it('clears every saved palette color', () => {
    seedPalette(['#112233', '#aabbcc']);

    useEditorStore.getState().clearSavedColors();

    expect(useEditorStore.getState().savedColors).toEqual([]);
  });

  it('sorts saved palette colors by hue', () => {
    seedPalette(['#808080', '#0000ff', '#ffffff', '#ff0000', '#00ff00']);

    useEditorStore.getState().sortSavedColorsByHue();

    expect(useEditorStore.getState().savedColors).toEqual(['#ff0000', '#00ff00', '#0000ff', '#ffffff', '#808080']);
  });

  it('records normalized last color picker metadata', () => {
    useEditorStore.getState().recordPickedColor({
      hex: '#ABC',
      target: 'background',
      source: 'layer',
      sampleSize: 3,
      x: 12,
      y: 34,
    });

    expect(useEditorStore.getState().lastPickedColor).toEqual({
      hex: '#aabbcc',
      target: 'background',
      source: 'layer',
      sampleSize: 3,
      x: 12,
      y: 34,
    });

    useEditorStore.getState().recordPickedColor({
      hex: 'not-a-color',
      target: 'foreground',
      source: 'merged',
      sampleSize: 1,
      x: 1,
      y: 2,
    });

    expect(useEditorStore.getState().lastPickedColor).toEqual({
      hex: '#aabbcc',
      target: 'background',
      source: 'layer',
      sampleSize: 3,
      x: 12,
      y: 34,
    });
  });

  it('pins the last picker readout with document revision and layer source identity', () => {
    const document = createBlankDocument(100, 50, 'Portrait');
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().recordPickedColor({
      hex: '#ABC',
      target: 'foreground',
      source: 'layer',
      sampleSize: 3,
      x: 12,
      y: 34,
    });
    useEditorStore.setState({ document: { ...document, name: 'Changed after pick', revision: 99 } });

    const id = useEditorStore.getState().pinLastPickedColor('Skin highlight');
    const record = useEditorStore.getState().pinnedColorSamplers[0];

    expect(id).toBe(record?.id);
    expect(record).toMatchObject({
      name: 'Skin highlight',
      hex: '#aabbcc',
      source: 'layer',
      sampleSize: 3,
      x: 12,
      y: 34,
      documentId: document.id,
      documentName: 'Portrait',
      documentRevision: document.revision,
      layerId: document.activeLayerId,
      layerName: 'Background',
    });
  });

  it('renames, refreshes, deletes, and clears pinned picker snapshots explicitly', () => {
    const document = createBlankDocument(100, 50, 'Portrait');
    useEditorStore.getState().setDocument(document);
    expect(useEditorStore.getState().pinLastPickedColor()).toBeNull();

    useEditorStore.getState().recordPickedColor({
      hex: '#112233',
      target: 'foreground',
      source: 'merged',
      sampleSize: 1,
      x: 2,
      y: 4,
    });
    const firstId = useEditorStore.getState().pinLastPickedColor();
    const secondId = useEditorStore.getState().pinLastPickedColor('Second');

    if (!firstId || !secondId) {
      throw new Error('Expected pinned readouts');
    }

    useEditorStore.getState().renamePinnedColorSampler(firstId, '  Midtone  ');
    useEditorStore.getState().recordPickedColor({
      hex: '#fedcba',
      target: 'background',
      source: 'merged',
      sampleSize: 5,
      x: 8,
      y: 10,
    });

    expect(useEditorStore.getState().refreshPinnedColorSampler(firstId)).toBe(true);
    expect(useEditorStore.getState().pinnedColorSamplers.find((record) => record.id === firstId)).toMatchObject({
      name: 'Midtone',
      hex: '#fedcba',
      target: 'background',
      source: 'merged',
      sampleSize: 5,
      x: 8,
      y: 10,
      layerId: null,
      layerName: null,
    });

    useEditorStore.getState().deletePinnedColorSampler(secondId);
    expect(useEditorStore.getState().pinnedColorSamplers).toHaveLength(1);
    useEditorStore.getState().clearPinnedColorSamplers();
    expect(useEditorStore.getState().pinnedColorSamplers).toEqual([]);
    expect(useEditorStore.getState().refreshPinnedColorSampler('missing')).toBe(false);
  });
});

describe('editorStore tool options', () => {
  it('defaults the marquee to normal style with 200×200 fixed-size dimensions', () => {
    const options = useEditorStore.getState().toolOptions;

    expect(options.marqueeStyle).toBe('normal');
    expect(options.marqueeFixedWidth).toBe(200);
    expect(options.marqueeFixedHeight).toBe(200);
  });

  it('switches to fixed-size marquee and updates the exact dimensions independently', () => {
    useEditorStore.getState().updateToolOptions({ marqueeStyle: 'fixed-size', marqueeFixedWidth: 640 });

    expect(useEditorStore.getState().toolOptions.marqueeStyle).toBe('fixed-size');
    expect(useEditorStore.getState().toolOptions.marqueeFixedWidth).toBe(640);
    expect(useEditorStore.getState().toolOptions.marqueeFixedHeight).toBe(200);

    useEditorStore.getState().updateToolOptions({ marqueeFixedHeight: 360, marqueeStyle: 'normal' });

    expect(useEditorStore.getState().toolOptions.marqueeStyle).toBe('normal');
    expect(useEditorStore.getState().toolOptions.marqueeFixedWidth).toBe(640);
    expect(useEditorStore.getState().toolOptions.marqueeFixedHeight).toBe(360);
  });

  it('updates wand and bucket edge antialiasing independently', () => {
    useEditorStore.getState().updateToolOptions({ wandAntialias: false, bucketAntialias: true });

    expect(useEditorStore.getState().toolOptions.wandAntialias).toBe(false);
    expect(useEditorStore.getState().toolOptions.bucketAntialias).toBe(true);

    useEditorStore.getState().updateToolOptions({ bucketAntialias: false });

    expect(useEditorStore.getState().toolOptions.wandAntialias).toBe(false);
    expect(useEditorStore.getState().toolOptions.bucketAntialias).toBe(false);
  });

  it('keeps the magic wand tolerance preview on by default and remembers the session toggle', () => {
    expect(useEditorStore.getState().toolOptions.wandPreview).toBe(true);

    useEditorStore.getState().updateToolOptions({ wandPreview: false });

    expect(useEditorStore.getState().toolOptions.wandPreview).toBe(false);
  });

  it('keeps a reusable six-segment rotations-only radial symmetry setup by default', () => {
    const options = useEditorStore.getState().toolOptions;
    expect(options.symmetryMode).toBe('off');
    expect(options.symmetrySegments).toBe(6);
    expect(options.symmetryMirror).toBe(false);

    useEditorStore.getState().updateToolOptions({ symmetryMode: 'radial', symmetrySegments: 9, symmetryMirror: true });

    expect(useEditorStore.getState().toolOptions).toMatchObject({
      symmetryMirror: true,
      symmetryMode: 'radial',
      symmetrySegments: 9,
    });
  });

  it('keeps wand and bucket diagonal connectivity off by default and independently editable', () => {
    expect(useEditorStore.getState().toolOptions.wandDiagonal).toBe(false);
    expect(useEditorStore.getState().toolOptions.bucketDiagonal).toBe(false);

    useEditorStore.getState().updateToolOptions({ wandDiagonal: true });

    expect(useEditorStore.getState().toolOptions.wandDiagonal).toBe(true);
    expect(useEditorStore.getState().toolOptions.bucketDiagonal).toBe(false);

    useEditorStore.getState().updateToolOptions({ bucketDiagonal: true, wandDiagonal: false });

    expect(useEditorStore.getState().toolOptions.wandDiagonal).toBe(false);
    expect(useEditorStore.getState().toolOptions.bucketDiagonal).toBe(true);
  });

  it('keeps fill opacity separate from brush opacity', () => {
    expect(useEditorStore.getState().toolOptions.fillOpacity).toBe(100);

    useEditorStore.getState().updateToolOptions({ brushOpacity: 42, fillOpacity: 65 });

    expect(useEditorStore.getState().toolOptions.brushOpacity).toBe(42);
    expect(useEditorStore.getState().toolOptions.fillOpacity).toBe(65);
  });

  it('keeps clone source alignment fixed by default and editable', () => {
    expect(useEditorStore.getState().toolOptions.cloneAligned).toBe(false);

    useEditorStore.getState().updateToolOptions({ cloneAligned: true });

    expect(useEditorStore.getState().toolOptions.cloneAligned).toBe(true);
  });

  it('keeps tonal and effect brush defaults independent and editable', () => {
    expect(useEditorStore.getState().toolOptions).toMatchObject({
      dodgeBurnMode: 'dodge',
      dodgeBurnRange: 'midtones',
      dodgeBurnExposure: 50,
      spongeMode: 'saturate',
      spongeRate: 50,
      blurSharpenMode: 'blur',
      blurSharpenRate: 50,
      smudgeRate: 50,
    });
    useEditorStore.getState().updateToolOptions({
      dodgeBurnMode: 'burn',
      spongeMode: 'desaturate',
      blurSharpenMode: 'sharpen',
      smudgeRate: 75,
    });
    expect(useEditorStore.getState().toolOptions).toMatchObject({
      dodgeBurnMode: 'burn',
      spongeMode: 'desaturate',
      blurSharpenMode: 'sharpen',
      smudgeRate: 75,
    });
  });

  it('keeps clone sampling on the active layer by default and editable', () => {
    expect(useEditorStore.getState().toolOptions.cloneSampleMerged).toBe(false);

    useEditorStore.getState().updateToolOptions({ cloneSampleMerged: true });

    expect(useEditorStore.getState().toolOptions.cloneSampleMerged).toBe(true);
  });

  it('keeps color picker source merged by default and independently editable', () => {
    expect(useEditorStore.getState().toolOptions.pickerSampleMerged).toBe(true);
    expect(useEditorStore.getState().toolOptions.pickerSampleSize).toBe(1);
    expect(useEditorStore.getState().toolOptions.pickerTarget).toBe('foreground');

    useEditorStore.getState().updateToolOptions({ pickerSampleMerged: false, pickerSampleSize: 5, pickerTarget: 'background' });

    expect(useEditorStore.getState().toolOptions.pickerSampleMerged).toBe(false);
    expect(useEditorStore.getState().toolOptions.pickerSampleSize).toBe(5);
    expect(useEditorStore.getState().toolOptions.pickerTarget).toBe('background');
  });
});

describe('editorStore.resetWorkspace', () => {
  it('restores the default visible workspace chrome', () => {
    localStorage.setItem('gimpshop:proPanelDockSplit', '61');
    localStorage.setItem('gimpshop:inspectorDisclosure', JSON.stringify({ looks: true }));
    useEditorStore.getState().setExperienceMode('pro');
    useEditorStore.getState().resetWorkspace();
    useEditorStore.getState().setPanelWidth(360);
    useEditorStore.getState().togglePanel('layers');
    useEditorStore.getState().togglePanel('properties');
    useEditorStore.getState().togglePanel('history');
    useEditorStore.getState().togglePanel('color');
    useEditorStore.getState().toggleRulers();
    useEditorStore.getState().toggleGuides();
    useEditorStore.getState().toggleGuideSnapping();
    useEditorStore.getState().togglePixelGrid();
    useEditorStore.getState().togglePanels();
    useEditorStore.getState().togglePerfHud();

    useEditorStore.getState().toggleRulers();
    useEditorStore.getState().resetWorkspace();

    expect(useEditorStore.getState().collapsedPanels).toEqual({
      layers: false,
      properties: false,
      history: true,
      color: true,
      scopes: true,
      navigator: true,
      channels: true,
      project: true,
    });
    expect(useEditorStore.getState().showRulers).toBe(false);
    expect(useEditorStore.getState().showGuides).toBe(true);
    expect(useEditorStore.getState().snapToGuides).toBe(true);
    expect(useEditorStore.getState().showPixelGrid).toBe(false);
    expect(useEditorStore.getState().showPanels).toBe(true);
    expect(useEditorStore.getState().showPerfHud).toBe(false);
    expect(useEditorStore.getState().panelWidth).toBe(PANEL_DOCK_DEFAULT_WIDTH);
    expect(localStorage.getItem('gimpshop:proPanelDockSplit')).toBeNull();
    expect(localStorage.getItem('gimpshop:inspectorDisclosure')).toBeNull();
  });
});

describe('editorStore effects comparison view state', () => {
  it('guards unavailable comparison, clamps the split, and leaves canonical editing state untouched', () => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.getState().setCompareEffectsEnabled(true);
    useEditorStore.getState().toggleCompareEffects();
    useEditorStore.getState().setCompareEffectsPeek(true);
    useEditorStore.getState().setCompareEffectsSplit(0.2);

    expect(useEditorStore.getState()).toMatchObject({
      compareEffectsEnabled: false,
      compareEffectsPeek: false,
      compareEffectsSplit: 0.5,
    });

    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().toggleCompareEffects();
    expect(useEditorStore.getState().compareEffectsEnabled).toBe(false);

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().markDocumentSaved('comparison.gimpshop');
    const before = useEditorStore.getState();

    before.setCompareEffectsEnabled(true);
    useEditorStore.getState().setCompareEffectsSplit(2);
    useEditorStore.getState().setCompareEffectsPeek(true);

    const compared = useEditorStore.getState();
    expect(compared.compareEffectsEnabled).toBe(true);
    expect(compared.compareEffectsSplit).toBe(1);
    expect(compared.compareEffectsPeek).toBe(true);
    expect(compared.document).toBe(before.document);
    expect(compared.history).toBe(before.history);
    expect(compared.dirty).toBe(before.dirty);
    expect(compared.savedProjectName).toBe(before.savedProjectName);

    compared.toggleCompareEffects();
    useEditorStore.getState().setCompareEffectsPeek(false);
    expect(useEditorStore.getState().compareEffectsEnabled).toBe(false);
    expect(useEditorStore.getState().compareEffectsPeek).toBe(false);
  });

  it('auto-exits comparison when a document mutation removes the last comparable effect', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const layer = activeLayer();
    const effect = layer.effects[0];

    if (!effect) {
      throw new Error('Expected an effect node');
    }

    useEditorStore.getState().setCompareEffectsEnabled(true);
    useEditorStore.getState().setCompareEffectsPeek(true);
    useEditorStore.getState().toggleEffect(layer.id, effect.id);

    expect(useEditorStore.getState().compareEffectsEnabled).toBe(false);
    expect(useEditorStore.getState().compareEffectsPeek).toBe(false);
  });

  it('resets comparison view state for workspace, replacement, and new-document boundaries', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().setCompareEffectsEnabled(true);
    useEditorStore.getState().setCompareEffectsSplit(0.25);
    useEditorStore.getState().setCompareEffectsPeek(true);
    const beforeReset = useEditorStore.getState();

    beforeReset.resetWorkspace();
    const workspaceReset = useEditorStore.getState();
    expect(workspaceReset).toMatchObject({
      compareEffectsEnabled: false,
      compareEffectsPeek: false,
      compareEffectsSplit: 0.5,
    });
    expect(workspaceReset.document).toBe(beforeReset.document);
    expect(workspaceReset.history).toBe(beforeReset.history);
    expect(workspaceReset.dirty).toBe(beforeReset.dirty);

    workspaceReset.setCompareEffectsEnabled(true);
    useEditorStore.getState().setCompareEffectsSplit(0.75);
    const document = useEditorStore.getState().document;
    useEditorStore.getState().setDocument(document);
    expect(useEditorStore.getState()).toMatchObject({
      compareEffectsEnabled: false,
      compareEffectsPeek: false,
      compareEffectsSplit: 0.5,
    });

    useEditorStore.getState().setCompareEffectsEnabled(true);
    useEditorStore.getState().setCompareEffectsSplit(0.2);
    useEditorStore.getState().newDocument(80, 40, 'transparent');
    expect(useEditorStore.getState()).toMatchObject({
      compareEffectsEnabled: false,
      compareEffectsPeek: false,
      compareEffectsSplit: 0.5,
    });
  });
});

describe('editorStore experience mode', () => {
  it('switches disclosure without changing editing state', () => {
    useEditorStore.getState().newDocument(120, 80, 'transparent');
    useEditorStore.getState().setActiveTool('liquify');
    useEditorStore.getState().setViewport({ panX: 12, panY: -8, zoom: 1.5 });
    useEditorStore.getState().setExperienceMode('essentials');
    const before = useEditorStore.getState();

    before.setExperienceMode('pro');
    const after = useEditorStore.getState();

    expect(after.experienceMode).toBe('pro');
    expect(localStorage.getItem('gimpshop:experienceMode')).toBe('pro');
    expect(after.document).toBe(before.document);
    expect(after.history).toBe(before.history);
    expect(after.dirty).toBe(before.dirty);
    expect(after.activeTool).toBe('liquify');
    expect(after.viewport).toBe(before.viewport);
    expect(after.foregroundColor).toBe(before.foregroundColor);
    expect(after.backgroundColor).toBe(before.backgroundColor);
  });

  it('toggles modes and keeps Reset Workspace mode-neutral', () => {
    useEditorStore.getState().setExperienceMode('essentials');
    useEditorStore.getState().setActiveEssentialPanel('color');
    useEditorStore.getState().toggleExperienceMode();
    expect(useEditorStore.getState().experienceMode).toBe('pro');

    useEditorStore.getState().resetWorkspace();
    expect(useEditorStore.getState().experienceMode).toBe('pro');
    expect(useEditorStore.getState().activeEssentialPanel).toBe('color');

    useEditorStore.getState().toggleExperienceMode();
    expect(useEditorStore.getState().experienceMode).toBe('essentials');
    expect(useEditorStore.getState().activeEssentialPanel).toBe('color');
  });
});

describe('editorStore.setPanelWidth', () => {
  it('clamps the panel dock width to the supported range', () => {
    useEditorStore.getState().setPanelWidth(320);
    expect(useEditorStore.getState().panelWidth).toBe(320);

    useEditorStore.getState().setPanelWidth(100);
    expect(useEditorStore.getState().panelWidth).toBe(PANEL_DOCK_MIN_WIDTH);

    useEditorStore.getState().setPanelWidth(900);
    expect(useEditorStore.getState().panelWidth).toBe(PANEL_DOCK_MAX_WIDTH);
  });
});

describe('editorStore.setAllPanelsCollapsed', () => {
  it('collapses and expands every dock panel together', () => {
    useEditorStore.getState().setExperienceMode('pro');
    useEditorStore.getState().resetWorkspace();

    useEditorStore.getState().setAllPanelsCollapsed(true);

    expect(useEditorStore.getState().collapsedPanels).toEqual({
      layers: true,
      properties: true,
      history: true,
      color: true,
      scopes: true,
      navigator: true,
      channels: true,
      project: true,
    });

    useEditorStore.getState().setAllPanelsCollapsed(false);

    expect(useEditorStore.getState().collapsedPanels).toEqual({
      layers: false,
      properties: false,
      history: false,
      color: false,
      scopes: false,
      navigator: false,
      channels: false,
      project: false,
    });
  });

  it('leaves the preserved Pro accordion snapshot untouched in Essentials', () => {
    useEditorStore.setState({
      activeEssentialPanel: 'color',
      collapsedPanels: {
        layers: false,
        properties: true,
        history: false,
        color: true,
        scopes: false,
        navigator: true,
        channels: true,
        project: true,
      },
    });
    useEditorStore.getState().setExperienceMode('essentials');
    const proAccordionSnapshot = useEditorStore.getState().collapsedPanels;

    useEditorStore.getState().setAllPanelsCollapsed(true);

    expect(useEditorStore.getState().collapsedPanels).toBe(proAccordionSnapshot);
    expect(useEditorStore.getState().activeEssentialPanel).toBe('color');

    useEditorStore.getState().resetWorkspace();
    expect(useEditorStore.getState().collapsedPanels).toBe(proAccordionSnapshot);
    expect(useEditorStore.getState().activeEssentialPanel).toBe('layers');
  });
});

describe('editorStore.focusPanel', () => {
  it('expands the requested panel and collapses the rest', () => {
    useEditorStore.getState().setExperienceMode('pro');
    useEditorStore.getState().setAllPanelsCollapsed(false);

    useEditorStore.getState().focusPanel('navigator');

    expect(useEditorStore.getState().collapsedPanels).toEqual({
      layers: true,
      properties: true,
      history: true,
      color: true,
      scopes: true,
      navigator: false,
      channels: true,
      project: true,
    });
  });

  it('selects an Essentials tab without mutating the Pro accordion snapshot', () => {
    useEditorStore.setState({
      activeEssentialPanel: 'layers',
      collapsedPanels: {
        layers: false,
        properties: true,
        history: false,
        color: true,
        scopes: false,
        navigator: true,
        channels: true,
        project: true,
      },
    });
    useEditorStore.getState().setExperienceMode('essentials');
    const proAccordionSnapshot = useEditorStore.getState().collapsedPanels;

    useEditorStore.getState().focusPanel('history');

    expect(useEditorStore.getState().activeEssentialPanel).toBe('history');
    expect(useEditorStore.getState().collapsedPanels).toBe(proAccordionSnapshot);
    expect(JSON.parse(localStorage.getItem('gimpshop:panelDockLayout') ?? '{}')).toMatchObject({
      activeEssentialPanel: 'history',
      collapsedPanels: proAccordionSnapshot,
    });

    useEditorStore.getState().focusPanel('scopes');
    useEditorStore.getState().togglePanel('navigator');
    expect(useEditorStore.getState().activeEssentialPanel).toBe('history');
    expect(useEditorStore.getState().collapsedPanels).toBe(proAccordionSnapshot);
  });

  it('uses core panel toggle commands as Focus Dock selection in Essentials', () => {
    useEditorStore.setState({ activeEssentialPanel: 'layers' });
    useEditorStore.getState().setExperienceMode('essentials');
    const proAccordionSnapshot = useEditorStore.getState().collapsedPanels;

    useEditorStore.getState().togglePanel('properties');

    expect(useEditorStore.getState().activeEssentialPanel).toBe('properties');
    expect(useEditorStore.getState().collapsedPanels).toBe(proAccordionSnapshot);

    const selectedState = useEditorStore.getState();
    selectedState.togglePanel('properties');
    expect(useEditorStore.getState().activeEssentialPanel).toBe('properties');
    expect(useEditorStore.getState().collapsedPanels).toBe(proAccordionSnapshot);
  });
});

describe('editorStore.togglePerfHud', () => {
  it('defaults to hidden and flips on toggle', () => {
    useEditorStore.setState({ showPerfHud: false });
    expect(useEditorStore.getState().showPerfHud).toBe(false);
    useEditorStore.getState().togglePerfHud();
    expect(useEditorStore.getState().showPerfHud).toBe(true);
    useEditorStore.getState().togglePerfHud();
    expect(useEditorStore.getState().showPerfHud).toBe(false);
  });
});

describe('editorStore.addGroup', () => {
  it('uses the requested group name', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addGroup({ name: 'Retouch Group' });

    const document = useEditorStore.getState().document;
    const group = document?.layers.find((layer) => layer.type === 'group');
    expect(group?.name).toBe('Retouch Group');
  });
});

describe('editorStore layer properties', () => {
  it('renames the active layer through setLayerName', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerName(layerId, 'Retouch Base');

    expect(activeLayer().name).toBe('Retouch Base');
  });

  it('ignores blank and unchanged layer names without adding history commands', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;
    const historyLength = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().setLayerName(layerId, '   ');
    useEditorStore.getState().setLayerName(layerId, activeLayer().name);

    expect(activeLayer().name).toBe('Background');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
  });

  it('updates active layer visibility and lock state', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerVisibility(layerId, false);
    useEditorStore.getState().setLayerLocked(layerId, true);

    expect(activeLayer().visible).toBe(false);
    expect(activeLayer().locked).toBe(true);
  });

  it('sets a layer color label through undoable state', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerColorLabel(layerId, 'orange');

    expect(activeLayer().colorLabel).toBe('orange');
    useEditorStore.getState().undo();
    expect(activeLayer().colorLabel).toBe('none');
  });

  it('commits one blend-mode command and restores it through undo and redo', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;
    const revisionBefore = useEditorStore.getState().document?.revision;

    useEditorStore.getState().setLayerBlendMode(layerId, 'screen');

    expect(activeLayer().blendMode).toBe('screen');
    expect(useEditorStore.getState().document?.revision).toBe((revisionBefore ?? 0) + 1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Change blend mode');
    expect(useEditorStore.getState().dirty).toBe(true);

    useEditorStore.getState().undo();
    expect(activeLayer().blendMode).toBe('normal');
    useEditorStore.getState().redo();
    expect(activeLayer().blendMode).toBe('screen');
  });

  it('does not dirty or revise the document for same-mode and invalid blend requests', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const rasterId = activeLayer().id;
    const canonicalDocument = useEditorStore.getState().document;
    const dirtyBefore = useEditorStore.getState().dirty;

    useEditorStore.getState().setLayerBlendMode(rasterId, 'normal');
    useEditorStore.getState().setLayerBlendMode(rasterId, 'pass-through');

    expect(useEditorStore.getState().document).toBe(canonicalDocument);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().dirty).toBe(dirtyBefore);

    const adjustment = createAdjustmentLayer({
      id: 'grade',
      name: 'Grade',
      width: 100,
      height: 50,
      effects: [],
    });
    const adjustmentDocument = createDocument({
      id: 'adjustment-document',
      name: 'Adjustment document',
      width: 100,
      height: 50,
      layers: [adjustment],
      activeLayerId: adjustment.id,
    });
    useEditorStore.getState().setDocument(adjustmentDocument);
    useEditorStore.getState().setLayerBlendMode(adjustment.id, 'multiply');

    expect(useEditorStore.getState().document).toBe(adjustmentDocument);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().dirty).toBe(false);
  });

  it('allows groups to switch between isolated Normal and Pass-through', () => {
    const group = createGroupLayer({
      id: 'group',
      name: 'Group',
      width: 100,
      height: 50,
      blendMode: 'normal',
    });
    useEditorStore.getState().setDocument(createDocument({
      id: 'group-document',
      name: 'Group document',
      width: 100,
      height: 50,
      layers: [group],
      activeLayerId: group.id,
    }));

    useEditorStore.getState().setLayerBlendMode(group.id, 'pass-through');

    expect(activeLayer().blendMode).toBe('pass-through');
    expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Change blend mode');
  });

  it('sets the active raster layer offset through undoable state', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerOffset(layerId, { x: 12.4, y: -6.6 });

    expect(activeLayerOffset()).toEqual({ x: 12, y: -7 });
    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
  });

  it('does not move locked raster layers through setLayerOffset', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;
    useEditorStore.getState().setLayerLocked(layerId, true);

    useEditorStore.getState().setLayerOffset(layerId, { x: 24, y: 18 });

    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
  });

  it('ignores non-finite layer offsets without recording history', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerOffset(layerId, { x: Number.NaN, y: 18 });
    useEditorStore.getState().setLayerOffset(layerId, { x: 24, y: Number.POSITIVE_INFINITY });

    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('aligns the active raster layer to the canvas through undoable state', () => {
    const layer = createRasterLayer({
      id: 'align-layer',
      name: 'Align me',
      width: 20,
      height: 10,
      offset: { x: 7, y: 8 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Align', width: 100, height: 50, layers: [layer] }));

    useEditorStore.getState().alignLayer(layer.id, 'right');

    expect(activeLayerOffset()).toEqual({ x: 80, y: 8 });
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Align layer right');

    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: 7, y: 8 });
  });

  it('aligns the active raster layer to the current selection', () => {
    const layer = createRasterLayer({
      id: 'align-selection-layer',
      name: 'Align selection',
      width: 2,
      height: 2,
      offset: { x: 0, y: 5 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Align selection', width: 10, height: 6, layers: [layer] }));
    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(10, 6, rectMask(10, 6, 4, 1, 4, 4)), 'Seed selection');

    useEditorStore.getState().alignLayer(layer.id, 'horizontal-center', 'selection');

    expect(activeLayerOffset()).toEqual({ x: 5, y: 5 });
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Align layer to selection horizontal center');
  });

  it('snaps the active raster layer to canvas and selection anchors through undoable state', () => {
    const layer = createRasterLayer({
      id: 'anchor-layer',
      name: 'Anchor me',
      width: 20,
      height: 10,
      offset: { x: 7, y: 8 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Anchor', width: 100, height: 50, layers: [layer] }));

    useEditorStore.getState().snapLayerToAnchor(layer.id, 'top-right');

    expect(activeLayerOffset()).toEqual({ x: 80, y: 0 });
    let undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Snap layer to canvas top right');

    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: 7, y: 8 });

    const selectionLayer = createRasterLayer({
      id: 'anchor-selection-layer',
      name: 'Anchor selection',
      width: 20,
      height: 10,
      offset: { x: 0, y: 0 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Anchor selection', width: 100, height: 80, layers: [selectionLayer] }));
    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(100, 80, rectMask(100, 80, 10, 5, 40, 30)), 'Seed selection');

    useEditorStore.getState().snapLayerToAnchor(selectionLayer.id, 'bottom-center', 'selection');

    expect(activeLayerOffset()).toEqual({ x: 20, y: 25 });
    undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Snap layer to selection bottom center');
  });

  it('does not snap locked, group, missing, selectionless, or already anchored layer targets', () => {
    const locked = createRasterLayer({ id: 'locked-anchor-layer', locked: true, name: 'Locked anchor', width: 20, height: 10 });
    const clean = createRasterLayer({ id: 'clean-anchor-layer', name: 'Clean anchor', width: 20, height: 10, offset: { x: 0, y: 0 } });
    const group = createGroupLayer({ id: 'anchor-group', name: 'Group', width: 100, height: 80 });
    useEditorStore.getState().setDocument(
      createDocument({ name: 'No anchor', width: 100, height: 80, layers: [locked, clean, group], activeLayerId: locked.id }),
    );

    useEditorStore.getState().snapLayerToAnchor(locked.id, 'bottom-right');
    useEditorStore.getState().snapLayerToAnchor(group.id, 'bottom-right');
    useEditorStore.getState().snapLayerToAnchor('missing', 'bottom-right');
    useEditorStore.getState().snapLayerToAnchor(clean.id, 'top-left');
    useEditorStore.getState().snapLayerToAnchor(clean.id, 'center', 'selection');

    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('centers the active raster layer in the canvas through one undoable command', () => {
    const layer = createRasterLayer({
      id: 'center-layer',
      name: 'Center me',
      width: 20,
      height: 10,
      offset: { x: 7, y: 8 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Center', width: 100, height: 50, layers: [layer] }));

    useEditorStore.getState().centerLayer(layer.id);

    expect(activeLayerOffset()).toEqual({ x: 40, y: 20 });
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Center layer in canvas');

    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: 7, y: 8 });
  });

  it('centers the active raster layer in the current selection', () => {
    const layer = createRasterLayer({
      id: 'center-selection-layer',
      name: 'Center selection',
      width: 2,
      height: 2,
      offset: { x: 0, y: 0 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Center selection', width: 10, height: 6, layers: [layer] }));
    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(10, 6, rectMask(10, 6, 4, 1, 4, 4)), 'Seed selection');

    useEditorStore.getState().centerLayer(layer.id, 'selection');

    expect(activeLayerOffset()).toEqual({ x: 5, y: 2 });
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Center layer in selection');
  });

  it('resets the active raster layer transform through one undoable command', () => {
    const layer = createRasterLayer({
      id: 'reset-transform-layer',
      name: 'Reset me',
      width: 40,
      height: 20,
      sourceSize: { w: 20, h: 10 },
      offset: { x: 12, y: -7 },
      rotation: Math.PI / 6,
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Reset transform', width: 100, height: 50, layers: [layer], activeLayerId: layer.id }));

    useEditorStore.getState().resetLayerTransform(layer.id);

    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
    expect(activeLayer().rotation).toBe(0);
    expect(activeLayer().size).toEqual({ w: 20, h: 10 });
    expect(activeLayer().sourceSize).toEqual({ w: 20, h: 10 });
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Reset layer transform');

    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: 12, y: -7 });
    expect(activeLayer().rotation).toBeCloseTo(Math.PI / 6);
    expect(activeLayer().size).toEqual({ w: 40, h: 20 });
  });

  it('does not align locked, group, missing, or selectionless targets', () => {
    const locked = createRasterLayer({
      id: 'locked-align-layer',
      locked: true,
      name: 'Locked',
      width: 20,
      height: 10,
      offset: { x: 7, y: 8 },
    });
    const group = createGroupLayer({ id: 'align-group', name: 'Group', width: 100, height: 50 });
    useEditorStore.getState().setDocument(createDocument({ name: 'No align', width: 100, height: 50, layers: [locked, group], activeLayerId: locked.id }));

    useEditorStore.getState().alignLayer(locked.id, 'left');
    useEditorStore.getState().alignLayer(group.id, 'left');
    useEditorStore.getState().alignLayer('missing', 'left');
    useEditorStore.getState().alignLayer(locked.id, 'left', 'selection');
    useEditorStore.getState().centerLayer(locked.id);
    useEditorStore.getState().centerLayer(group.id);
    useEditorStore.getState().centerLayer('missing');
    useEditorStore.getState().centerLayer(locked.id, 'selection');

    expect(activeLayerOffset()).toEqual({ x: 7, y: 8 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('does not reset locked, group, missing, or already reset layer transforms', () => {
    const locked = createRasterLayer({
      id: 'locked-reset-layer',
      locked: true,
      name: 'Locked reset',
      width: 20,
      height: 10,
      offset: { x: 7, y: 8 },
      rotation: Math.PI / 5,
    });
    const clean = createRasterLayer({
      id: 'clean-reset-layer',
      name: 'Clean reset',
      width: 20,
      height: 10,
      offset: { x: 0, y: 0 },
      rotation: 0,
    });
    const group = createGroupLayer({ id: 'reset-group', name: 'Group', width: 100, height: 50 });
    useEditorStore.getState().setDocument(
      createDocument({ name: 'No reset', width: 100, height: 50, layers: [locked, clean, group], activeLayerId: locked.id }),
    );

    useEditorStore.getState().resetLayerTransform(locked.id);
    useEditorStore.getState().resetLayerTransform(group.id);
    useEditorStore.getState().resetLayerTransform('missing');
    useEditorStore.getState().resetLayerTransform(clean.id);

    expect(activeLayerOffset()).toEqual({ x: 7, y: 8 });
    expect(activeLayer().rotation).toBeCloseTo(Math.PI / 5);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('clears a perspective quad as part of Reset Layer Transform, and undo restores it', () => {
    const corners = [{ x: 5, y: 0 }, { x: 35, y: 2 }, { x: 40, y: 20 }, { x: 0, y: 20 }];
    const layer = {
      ...createRasterLayer({ id: 'quad-reset', name: 'Warped', width: 40, height: 20, sourceSize: { w: 40, h: 20 } }),
      quad: { corners },
    };
    useEditorStore.getState().setDocument(createDocument({ name: 'Quad reset', width: 100, height: 50, layers: [layer as never], activeLayerId: layer.id }));

    // The affine fields are already at their reset values: without the quad this
    // would be a no-op, so the command must notice the quad to run at all.
    useEditorStore.getState().resetLayerTransform(layer.id);

    expect(activeLayer().quad).toBeUndefined();
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Reset layer transform');

    useEditorStore.getState().undo();
    expect(activeLayer().quad?.corners).toEqual(corners);
  });

  it('carries the quad along when a command writes a new offset', () => {
    const corners = [{ x: 5, y: 0 }, { x: 35, y: 2 }, { x: 40, y: 20 }, { x: 0, y: 20 }];
    const layer = {
      ...createRasterLayer({ id: 'quad-move', name: 'Warped', width: 40, height: 20, offset: { x: 0, y: 0 } }),
      quad: { corners },
    };
    useEditorStore.getState().setDocument(createDocument({ name: 'Quad move', width: 100, height: 50, layers: [layer as never], activeLayerId: layer.id }));

    useEditorStore.getState().setLayerOffset(layer.id, { x: 10, y: -4 });

    expect(activeLayerOffset()).toEqual({ x: 10, y: -4 });
    expect(activeLayer().quad?.corners).toEqual([
      { x: 15, y: -4 }, { x: 45, y: -2 }, { x: 50, y: 16 }, { x: 10, y: 16 },
    ]);

    // Align uses the same raw-box math as before; only the delta reaches the quad.
    const beforeAlign = activeLayerOffset();
    useEditorStore.getState().alignLayer(layer.id, 'left');
    const alignDelta = activeLayerOffset().x - beforeAlign.x;
    expect(activeLayer().quad?.corners[0]).toEqual({ x: 15 + alignDelta, y: -4 });
  });

  it('flips the active raster layer resources through undoable commands', () => {
    const calls: Array<{ layerId: string; horizontal: boolean; vertical: boolean }> = [];
    const layer = createRasterLayer({
      id: 'flip-layer',
      name: 'Flip me',
      width: 20,
      height: 10,
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Flip layer', width: 100, height: 50, layers: [layer], activeLayerId: layer.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      flipLayer: (layerId, horizontal, vertical) => calls.push({ layerId, horizontal, vertical }),
    }));

    useEditorStore.getState().flipLayer(layer.id, 'horizontal');

    expect(calls).toEqual([{ layerId: layer.id, horizontal: true, vertical: false }]);
    let undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Flip layer horizontal');

    useEditorStore.getState().undo();
    useEditorStore.getState().redo();

    expect(calls).toEqual([
      { layerId: layer.id, horizontal: true, vertical: false },
      { layerId: layer.id, horizontal: true, vertical: false },
      { layerId: layer.id, horizontal: true, vertical: false },
    ]);

    useEditorStore.getState().flipLayer(undefined, 'vertical');

    expect(calls[calls.length - 1]).toEqual({ layerId: layer.id, horizontal: false, vertical: true });
    undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Flip layer vertical');
  });

  it('does not flip locked, group, missing, or bridge-less layer targets', () => {
    const calls: Array<{ layerId: string; horizontal: boolean; vertical: boolean }> = [];
    const locked = createRasterLayer({
      id: 'locked-flip-layer',
      locked: true,
      name: 'Locked flip',
      width: 20,
      height: 10,
    });
    const group = createGroupLayer({ id: 'flip-group', name: 'Group', width: 100, height: 50 });
    useEditorStore.getState().setDocument(createDocument({ name: 'No flip', width: 100, height: 50, layers: [locked, group], activeLayerId: locked.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      flipLayer: (layerId, horizontal, vertical) => calls.push({ layerId, horizontal, vertical }),
    }));

    useEditorStore.getState().flipLayer(locked.id, 'horizontal');
    useEditorStore.getState().flipLayer(group.id, 'vertical');
    useEditorStore.getState().flipLayer('missing', 'horizontal');
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().flipLayer(locked.id, 'vertical');

    expect(calls).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('fits the active raster layer through undoable display metadata without resampling source pixels', () => {
    const resamples: Array<{ layerId: string; kind: 'layer' | 'mask'; nextWidth: number; nextHeight: number }> = [];
    const replacements: Array<{ sourceId: string; targetId: string; kind: 'layer' | 'mask' }> = [];
    const copies: Array<{ sourceId: string; targetId: string; kind: 'layer' | 'mask' }> = [];
    const layer = createRasterLayer({
      id: 'fit-layer',
      hasMask: true,
      name: 'Fit me',
      width: 20,
      height: 10,
      offset: { x: 7, y: 3 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Fit layer', width: 100, height: 80, layers: [layer], activeLayerId: layer.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: (sourceId, targetId) => copies.push({ sourceId, targetId, kind: 'layer' }),
      copyMask: (sourceId, targetId) => copies.push({ sourceId, targetId, kind: 'mask' }),
      replaceLayer: (sourceId, targetId) => replacements.push({ sourceId, targetId, kind: 'layer' }),
      replaceMask: (sourceId, targetId) => replacements.push({ sourceId, targetId, kind: 'mask' }),
      resampleDrawable: (layerId, kind, _sourceRect, nextWidth, nextHeight) => resamples.push({ layerId, kind, nextWidth, nextHeight }),
    }));

    useEditorStore.getState().fitLayerToBounds(layer.id);

    expect(activeLayerOffset()).toEqual({ x: 0, y: 15 });
    expect(activeLayer().size).toEqual({ w: 100, h: 50 });
    expect(activeLayer().sourceSize).toEqual({ w: 20, h: 10 });
    expect(copies).toEqual([]);
    expect(replacements).toEqual([]);
    expect(resamples).toEqual([]);
    let undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Fit layer to canvas');

    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: 7, y: 3 });
    expect(activeLayer().size).toEqual({ w: 20, h: 10 });
    expect(activeLayer().sourceSize).toEqual({ w: 20, h: 10 });

    useEditorStore.getState().redo();
    expect(activeLayerOffset()).toEqual({ x: 0, y: 15 });
    expect(activeLayer().size).toEqual({ w: 100, h: 50 });
    expect(activeLayer().sourceSize).toEqual({ w: 20, h: 10 });
    expect(resamples).toHaveLength(0);

    const selectionLayer = createRasterLayer({ id: 'fit-selection-layer', name: 'Fit selection', width: 20, height: 10, offset: { x: 0, y: 0 } });
    useEditorStore.getState().setDocument(createDocument({ name: 'Fit selection', width: 100, height: 80, layers: [selectionLayer], activeLayerId: selectionLayer.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: (sourceId, targetId) => copies.push({ sourceId, targetId, kind: 'layer' }),
      replaceLayer: (sourceId, targetId) => replacements.push({ sourceId, targetId, kind: 'layer' }),
      resampleDrawable: (layerId, kind, _sourceRect, nextWidth, nextHeight) => resamples.push({ layerId, kind, nextWidth, nextHeight }),
    }));
    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(100, 80, rectMask(100, 80, 10, 5, 40, 40)), 'Seed selection');

    useEditorStore.getState().fitLayerToBounds(selectionLayer.id, 'selection');

    expect(activeLayerOffset()).toEqual({ x: 10, y: 15 });
    expect(activeLayer().size).toEqual({ w: 40, h: 20 });
    expect(activeLayer().sourceSize).toEqual({ w: 20, h: 10 });
    undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Fit layer to selection');
  });

  it('fits without a resource bridge and ignores invalid or already fitted layer targets', () => {
    const calls: string[] = [];
    const locked = createRasterLayer({ id: 'locked-fit-layer', locked: true, name: 'Locked fit', width: 20, height: 10 });
    const textLayer = { ...createRasterLayer({ id: 'text-fit-layer', name: 'Text fit', width: 20, height: 10 }), text: createTextContent(20, 10) };
    const clean = createRasterLayer({ id: 'clean-fit-layer', name: 'Clean fit', width: 100, height: 50, offset: { x: 0, y: 15 } });
    const group = createGroupLayer({ id: 'fit-group', name: 'Group', width: 100, height: 80 });
    useEditorStore.getState().setDocument(
      createDocument({ name: 'No fit', width: 100, height: 80, layers: [locked, textLayer, clean, group], activeLayerId: locked.id }),
    );

    const bridgeLess = createRasterLayer({ id: 'bridge-less-fit-layer', name: 'Bridge-less', width: 20, height: 10 });
    useEditorStore.getState().setDocument(
      createDocument({ name: 'Bridge-less fit', width: 100, height: 80, layers: [bridgeLess], activeLayerId: bridgeLess.id }),
    );
    useEditorStore.getState().fitLayerToBounds(bridgeLess.id);
    expect(activeLayer().size).toEqual({ w: 100, h: 50 });
    expect(activeLayer().sourceSize).toEqual({ w: 20, h: 10 });

    useEditorStore.getState().setDocument(
      createDocument({ name: 'No fit', width: 100, height: 80, layers: [locked, textLayer, clean, group], activeLayerId: locked.id }),
    );
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: () => calls.push('copyLayer'),
      resampleDrawable: () => calls.push('resampleDrawable'),
    }));
    useEditorStore.getState().fitLayerToBounds(locked.id);
    useEditorStore.getState().fitLayerToBounds(textLayer.id);
    useEditorStore.getState().fitLayerToBounds(group.id);
    useEditorStore.getState().fitLayerToBounds('missing');
    useEditorStore.getState().fitLayerToBounds(clean.id);
    useEditorStore.getState().fitLayerToBounds(clean.id, 'selection');

    expect(calls).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('fills canvas and selection bounds by scaling display geometry without source crops', () => {
    const resamples: Array<{
      layerId: string;
      kind: 'layer' | 'mask';
      nextWidth: number;
      nextHeight: number;
      sourceRect: { x: number; y: number; w: number; h: number };
    }> = [];
    const layer = createRasterLayer({
      id: 'fill-layer',
      hasMask: true,
      name: 'Fill me',
      width: 20,
      height: 10,
      offset: { x: 7, y: 3 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Fill layer', width: 100, height: 80, layers: [layer], activeLayerId: layer.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: () => {},
      copyMask: () => {},
      replaceLayer: () => {},
      replaceMask: () => {},
      resampleDrawable: (layerId, kind, sourceRect, nextWidth, nextHeight) => resamples.push({ layerId, kind, nextWidth, nextHeight, sourceRect }),
    }));

    useEditorStore.getState().fillLayerToBounds(layer.id);

    expect(activeLayerOffset()).toEqual({ x: -30, y: 0 });
    expect(activeLayer().size).toEqual({ w: 160, h: 80 });
    expect(activeLayer().sourceSize).toEqual({ w: 20, h: 10 });
    expect(resamples).toHaveLength(0);
    let undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Fill layer to canvas');

    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: 7, y: 3 });
    expect(activeLayer().size).toEqual({ w: 20, h: 10 });

    useEditorStore.getState().redo();
    expect(activeLayerOffset()).toEqual({ x: -30, y: 0 });
    expect(activeLayer().size).toEqual({ w: 160, h: 80 });
    expect(activeLayer().sourceSize).toEqual({ w: 20, h: 10 });
    expect(resamples).toHaveLength(0);

    const selectionLayer = createRasterLayer({ id: 'fill-selection-layer', name: 'Fill selection', width: 20, height: 10, offset: { x: 0, y: 0 } });
    useEditorStore.getState().setDocument(createDocument({ name: 'Fill selection', width: 100, height: 80, layers: [selectionLayer], activeLayerId: selectionLayer.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: () => {},
      replaceLayer: () => {},
      resampleDrawable: (layerId, kind, sourceRect, nextWidth, nextHeight) => resamples.push({ layerId, kind, nextWidth, nextHeight, sourceRect }),
    }));
    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(100, 80, rectMask(100, 80, 10, 5, 40, 40)), 'Seed selection');

    useEditorStore.getState().fillLayerToBounds(selectionLayer.id, 'selection');

    expect(activeLayerOffset()).toEqual({ x: -10, y: 5 });
    expect(activeLayer().size).toEqual({ w: 80, h: 40 });
    expect(activeLayer().sourceSize).toEqual({ w: 20, h: 10 });
    expect(resamples).toHaveLength(0);
    undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Fill layer to selection');
  });

  it('fills without a resource bridge and ignores invalid or already filled layer targets', () => {
    const calls: string[] = [];
    const locked = createRasterLayer({ id: 'locked-fill-layer', locked: true, name: 'Locked fill', width: 20, height: 10 });
    const textLayer = { ...createRasterLayer({ id: 'text-fill-layer', name: 'Text fill', width: 20, height: 10 }), text: createTextContent(20, 10) };
    const clean = createRasterLayer({ id: 'clean-fill-layer', name: 'Clean fill', width: 100, height: 80, offset: { x: 0, y: 0 } });
    const group = createGroupLayer({ id: 'fill-group', name: 'Group', width: 100, height: 80 });
    useEditorStore.getState().setDocument(
      createDocument({ name: 'No fill', width: 100, height: 80, layers: [locked, textLayer, clean, group], activeLayerId: locked.id }),
    );

    const bridgeLess = createRasterLayer({ id: 'bridge-less-fill-layer', name: 'Bridge-less', width: 20, height: 10 });
    useEditorStore.getState().setDocument(
      createDocument({ name: 'Bridge-less fill', width: 100, height: 80, layers: [bridgeLess], activeLayerId: bridgeLess.id }),
    );
    useEditorStore.getState().fillLayerToBounds(bridgeLess.id);
    expect(activeLayerOffset()).toEqual({ x: -30, y: 0 });
    expect(activeLayer().size).toEqual({ w: 160, h: 80 });
    expect(activeLayer().sourceSize).toEqual({ w: 20, h: 10 });

    useEditorStore.getState().setDocument(
      createDocument({ name: 'No fill', width: 100, height: 80, layers: [locked, textLayer, clean, group], activeLayerId: locked.id }),
    );
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: () => calls.push('copyLayer'),
      resampleDrawable: () => calls.push('resampleDrawable'),
    }));
    useEditorStore.getState().fillLayerToBounds(locked.id);
    useEditorStore.getState().fillLayerToBounds(textLayer.id);
    useEditorStore.getState().fillLayerToBounds(group.id);
    useEditorStore.getState().fillLayerToBounds('missing');
    useEditorStore.getState().fillLayerToBounds(clean.id);
    useEditorStore.getState().fillLayerToBounds(clean.id, 'selection');

    expect(calls).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('crops the active raster layer to canvas and selection bounds through undoable resource commands', () => {
    const resamples: Array<{
      layerId: string;
      kind: 'layer' | 'mask';
      nextWidth: number;
      nextHeight: number;
      sourceRect: { x: number; y: number; w: number; h: number };
    }> = [];
    const layer = createRasterLayer({
      id: 'crop-layer',
      hasMask: true,
      name: 'Crop me',
      width: 80,
      height: 60,
      offset: { x: -10, y: -5 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Crop layer', width: 100, height: 80, layers: [layer], activeLayerId: layer.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: () => {},
      copyMask: () => {},
      replaceLayer: () => {},
      replaceMask: () => {},
      resampleDrawable: (layerId, kind, sourceRect, nextWidth, nextHeight) => resamples.push({ layerId, kind, nextWidth, nextHeight, sourceRect }),
    }));

    useEditorStore.getState().cropLayerToBounds(layer.id);

    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
    expect(activeLayer().size).toEqual({ w: 70, h: 55 });
    expect(activeLayer().sourceSize).toEqual({ w: 70, h: 55 });
    expect(resamples).toHaveLength(2);
    expect(resamples[0]).toEqual({
      layerId: layer.id,
      kind: 'layer',
      nextWidth: 70,
      nextHeight: 55,
      sourceRect: { x: 10, y: 5, w: 70, h: 55 },
    });
    expect(resamples[1]?.kind).toBe('mask');
    let undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Crop layer to canvas');

    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: -10, y: -5 });
    expect(activeLayer().size).toEqual({ w: 80, h: 60 });
    expect(activeLayer().sourceSize).toEqual({ w: 80, h: 60 });

    useEditorStore.getState().redo();
    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
    expect(activeLayer().size).toEqual({ w: 70, h: 55 });
    expect(activeLayer().sourceSize).toEqual({ w: 70, h: 55 });
    expect(resamples).toHaveLength(4);

    const selectionLayer = createRasterLayer({ id: 'crop-selection-layer', name: 'Crop selection', width: 80, height: 60, offset: { x: 10, y: 10 } });
    useEditorStore.getState().setDocument(createDocument({ name: 'Crop selection', width: 100, height: 80, layers: [selectionLayer], activeLayerId: selectionLayer.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: () => {},
      replaceLayer: () => {},
      resampleDrawable: (layerId, kind, sourceRect, nextWidth, nextHeight) => resamples.push({ layerId, kind, nextWidth, nextHeight, sourceRect }),
    }));
    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(100, 80, rectMask(100, 80, 30, 20, 20, 30)), 'Seed selection');

    useEditorStore.getState().cropLayerToBounds(selectionLayer.id, 'selection');

    expect(activeLayerOffset()).toEqual({ x: 30, y: 20 });
    expect(activeLayer().size).toEqual({ w: 20, h: 30 });
    expect(activeLayer().sourceSize).toEqual({ w: 20, h: 30 });
    expect(resamples[resamples.length - 1]?.sourceRect).toEqual({ x: 20, y: 10, w: 20, h: 30 });
    undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Crop layer to selection');
  });

  it('maps a destructive display-space crop onto scaled source pixels', () => {
    const resamples: Array<{
      nextWidth: number;
      nextHeight: number;
      sourceRect: { x: number; y: number; w: number; h: number };
    }> = [];
    const layer = createRasterLayer({
      id: 'scaled-crop-layer',
      name: 'Scaled crop',
      width: 40,
      height: 30,
      sourceSize: { w: 80, h: 60 },
      offset: { x: -10, y: -5 },
    });
    useEditorStore.getState().setDocument(
      createDocument({ name: 'Scaled crop', width: 100, height: 80, layers: [layer], activeLayerId: layer.id }),
    );
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: () => {},
      replaceLayer: () => {},
      resampleDrawable: (_layerId, kind, sourceRect, nextWidth, nextHeight) => {
        if (kind === 'layer') {
          resamples.push({ nextWidth, nextHeight, sourceRect });
        }
      },
    }));

    useEditorStore.getState().cropLayerToBounds(layer.id);

    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
    expect(activeLayer().size).toEqual({ w: 30, h: 25 });
    expect(activeLayer().sourceSize).toEqual({ w: 60, h: 50 });
    expect(resamples).toEqual([{
      nextWidth: 60,
      nextHeight: 50,
      sourceRect: { x: 20, y: 10, w: 60, h: 50 },
    }]);

    useEditorStore.getState().undo();
    expect(activeLayer().size).toEqual({ w: 40, h: 30 });
    expect(activeLayer().sourceSize).toEqual({ w: 80, h: 60 });
  });

  it('does not crop locked, group, text, missing, selectionless, bridge-less, already cropped, or non-overlapping targets', () => {
    const calls: string[] = [];
    const locked = createRasterLayer({ id: 'locked-crop-layer', locked: true, name: 'Locked crop', width: 20, height: 10 });
    const textLayer = { ...createRasterLayer({ id: 'text-crop-layer', name: 'Text crop', width: 20, height: 10 }), text: createTextContent(20, 10) };
    const clean = createRasterLayer({ id: 'clean-crop-layer', name: 'Clean crop', width: 20, height: 10, offset: { x: 10, y: 10 } });
    const outside = createRasterLayer({ id: 'outside-crop-layer', name: 'Outside crop', width: 20, height: 10, offset: { x: 150, y: 120 } });
    const group = createGroupLayer({ id: 'crop-group', name: 'Group', width: 100, height: 80 });
    const lockedGroup = createGroupLayer({ id: 'locked-group', locked: true, name: 'Set', width: 100, height: 80 });
    const inLockedGroup = createRasterLayer({ id: 'in-locked-group', name: 'In set', width: 20, height: 10, offset: { x: -5, y: 0 }, parentId: lockedGroup.id });
    const clearLocked = { ...createRasterLayer({ id: 'clear-locked', name: 'Clear areas locked', width: 20, height: 10, offset: { x: -5, y: 0 } }), transparencyLocked: true };
    useEditorStore.getState().setDocument(
      createDocument({ name: 'No crop', width: 100, height: 80, layers: [locked, textLayer, clean, outside, group, inLockedGroup, lockedGroup, clearLocked], activeLayerId: locked.id }),
    );

    useEditorStore.getState().cropLayerToBounds(clean.id);
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: () => calls.push('copyLayer'),
      resampleDrawable: () => calls.push('resampleDrawable'),
    }));
    useEditorStore.getState().cropLayerToBounds(locked.id);
    useEditorStore.getState().cropLayerToBounds(clearLocked.id);
    // The group's lock holds its layers: neither cropped nor flipped.
    useEditorStore.getState().cropLayerToBounds(inLockedGroup.id);
    useEditorStore.getState().flipLayer(inLockedGroup.id, 'horizontal');
    useEditorStore.getState().cropLayerToBounds(textLayer.id);
    useEditorStore.getState().cropLayerToBounds(group.id);
    useEditorStore.getState().cropLayerToBounds('missing');
    useEditorStore.getState().cropLayerToBounds(clean.id);
    useEditorStore.getState().cropLayerToBounds(outside.id);
    useEditorStore.getState().cropLayerToBounds(clean.id, 'selection');

    expect(calls).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('rotates the active raster layer by degree deltas through undoable commands', () => {
    const layer = createRasterLayer({
      id: 'rotate-delta-layer',
      name: 'Rotate me',
      width: 20,
      height: 10,
      rotation: Math.PI / 6,
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Rotate delta', width: 100, height: 50, layers: [layer], activeLayerId: layer.id }));

    useEditorStore.getState().rotateLayerByDegrees(layer.id, 90);

    expect(activeLayer().rotation).toBeCloseTo(Math.PI / 6 + Math.PI / 2);
    let undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Rotate layer 90° right');

    useEditorStore.getState().undo();
    expect(activeLayer().rotation).toBeCloseTo(Math.PI / 6);

    useEditorStore.getState().rotateLayerByDegrees(undefined, -90);

    expect(activeLayer().rotation).toBeCloseTo(Math.PI / 6 - Math.PI / 2);
    undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Rotate layer 90° left');
  });

  it('does not rotate locked, group, missing, or invalid degree-delta targets', () => {
    const locked = createRasterLayer({
      id: 'locked-rotate-delta-layer',
      locked: true,
      name: 'Locked rotate',
      width: 20,
      height: 10,
      rotation: Math.PI / 5,
    });
    const group = createGroupLayer({ id: 'rotate-delta-group', name: 'Group', width: 100, height: 50 });
    useEditorStore.getState().setDocument(
      createDocument({ name: 'No rotate delta', width: 100, height: 50, layers: [locked, group], activeLayerId: locked.id }),
    );

    useEditorStore.getState().rotateLayerByDegrees(locked.id, 90);
    useEditorStore.getState().rotateLayerByDegrees(group.id, -90);
    useEditorStore.getState().rotateLayerByDegrees('missing', 90);
    useEditorStore.getState().rotateLayerByDegrees(locked.id, 0);
    useEditorStore.getState().rotateLayerByDegrees(locked.id, Number.NaN);

    expect(activeLayer().rotation).toBeCloseTo(Math.PI / 5);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('sets the active raster layer rotation through undoable state', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerRotation(layerId, Math.PI / 6);

    expect(activeLayer().rotation).toBeCloseTo(Math.PI / 6);
    useEditorStore.getState().undo();
    expect(activeLayer().rotation).toBe(0);
  });

  it('does not rotate locked raster layers through setLayerRotation', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;
    useEditorStore.getState().setLayerLocked(layerId, true);

    useEditorStore.getState().setLayerRotation(layerId, Math.PI / 4);

    expect(activeLayer().rotation).toBe(0);
  });

  it('requires an active selection before adding a selection mask', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock());
    const historyLength = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().addLayerMask('selection');

    expect(activeLayer().hasMask).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);

    useEditorStore.getState().selectAll();
    useEditorStore.getState().addLayerMask('selection');

    expect(activeLayer().hasMask).toBe(true);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId: activeLayer().id });
  });

  it('resamples a document selection into canonical source pixels when creating a mask', () => {
    const uploads: Array<{ width: number; height: number; data: number[] }> = [];
    const layer = createRasterLayer({
      id: 'scaled-mask-layer',
      name: 'Scaled mask',
      width: 4,
      height: 4,
      sourceSize: { w: 2, h: 2 },
      offset: { x: 1, y: 1 },
    });
    useEditorStore.getState().setDocument(
      createDocument({ name: 'Scaled mask', width: 6, height: 6, layers: [layer], activeLayerId: layer.id }),
    );
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      uploadMask: (_layerId, width, height, data) => uploads.push({ width, height, data: Array.from(data) }),
    }));
    useEditorStore.getState().setSelectionDirect(
      createSelectionFromMask(6, 6, rectMask(6, 6, 1, 1, 4, 4)),
      'Seed selection',
    );

    useEditorStore.getState().addLayerMask('selection');

    expect(uploads).toEqual([{ width: 2, height: 2, data: [1, 1, 1, 1] }]);
  });

  it('cancels an effect parameter preview exactly without history or a transient revision', () => {
    const layer = createRasterLayer({ id: 'curve-layer', name: 'Curve', width: 2, height: 1 });
    const withEffect = { ...layer, effects: [{ id: 'curve', type: 'brightness-contrast' as const, params: { brightness: 0, contrast: 0 }, enabled: true }] };
    const before = createDocument({ name: 'Curves', width: 2, height: 1, layers: [withEffect], activeLayerId: withEffect.id });
    useEditorStore.getState().setDocument(before);
    const draft = useEditorStore.getState().beginEffectParamChange(withEffect.id, 'curve');
    if (draft.status !== 'started') throw new Error('Expected an effect draft.');
    useEditorStore.getState().previewEffectParam(draft.token, 'brightness', 0.4);
    expect(useEditorStore.getState().document).not.toBe(before);
    useEditorStore.getState().cancelEffectParamChange(draft.token);
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().effectDraft).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it.each(['luminosity', 'alpha'] as const)('waits for async %s readback before creating one undoable selection', async (channel) => {
    const layer = createRasterLayer({ id: 'async-coverage', name: 'Coverage', width: 1, height: 1 });
    useEditorStore.getState().setDocument(createDocument({
      name: 'Coverage', width: 1, height: 1, layers: [layer], activeLayerId: layer.id,
    }));
    const before = useEditorStore.getState().document;
    const pixels = { width: 1, height: 1, packedAlpha: channel === 'alpha', data: new Uint8Array(channel === 'alpha' ? [0, 0, 0, 63] : [255, 255, 255, 255]) };
    const readback = deferredLayerSelectionReadback();
    const overrides = {
      readLayerSelectionPixelsAsync: vi.fn(() => readback.promise),
      readLayerPixels: vi.fn(() => pixels),
      captureDrawableTiles: vi.fn(() => []),
    };
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock(overrides));

    const pending = channel === 'luminosity'
      ? useEditorStore.getState().selectLuminosity()
      : useEditorStore.getState().alphaToSelection();
    expect(overrides.readLayerSelectionPixelsAsync).toHaveBeenCalledOnce();
    expect(overrides.readLayerPixels).not.toHaveBeenCalled();
    expect(overrides.captureDrawableTiles).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    readback.resolve(pixels);
    expect(await pending).toBe('applied');
    expect(useEditorStore.getState().document?.selection?.data[0]).toBe(channel === 'alpha' ? 0.5 : 1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
  });

  it.each(['luminosity', 'alpha'] as const)('discards pending %s after Deselect on an unselected document', async (channel) => {
    const state = useEditorStore.getState;
    state().setDocument(createBlankDocument(1, 1));
    const pixels = { width: 1, height: 1, data: Uint8Array.of(255, 255, 255, 255) };
    const readback = deferredLayerSelectionReadback();
    const readLayerSelectionPixelsAsync = vi.fn<NonNullable<LayerResourceBridge['readLayerSelectionPixelsAsync']>>(() => readback.promise);
    state().setResourceBridge(createResourceBridgeMock({ readLayerSelectionPixelsAsync }));
    const before = state().document;
    const history = state().history;

    const pending = channel === 'luminosity' ? state().selectLuminosity() : state().alphaToSelection();
    expect(readLayerSelectionPixelsAsync).toHaveBeenCalledWith(expect.anything(), channel === 'alpha', expect.any(AbortSignal));
    state().selectNone();
    readback.resolve(pixels);

    expect(await pending).toBe('superseded');
    expect(state().document).toBe(before);
    expect(state().history).toBe(history);
  });

  it('lets the latest layer selection commit when an earlier read finishes afterwards', async () => {
    const state = useEditorStore.getState;
    state().setDocument(createBlankDocument(1, 1));
    const pixels = { width: 1, height: 1, data: Uint8Array.of(255, 255, 255, 128) };
    const readback = deferredLayerSelectionReadback();
    state().setResourceBridge(createResourceBridgeMock({
      readLayerSelectionPixelsAsync: async (_layer, alpha) => alpha ? pixels : readback.promise,
    }));

    const previous = state().selectLuminosity();
    expect(await state().alphaToSelection()).toBe('applied');
    const after = state().document;
    readback.resolve(pixels);

    expect(await previous).toBe('superseded');
    expect(state().document).toBe(after);
    expect(state().history.undoStack).toHaveLength(1);
  });

  it('uses the requested layer and combine mode for alpha and preserves selection on an empty source', async () => {
    const state = useEditorStore.getState;
    const active = createRasterLayer({ id: 'active-alpha', name: 'Active', width: 2, height: 1 });
    const source = createRasterLayer({ id: 'other-alpha', name: 'Source', width: 1, height: 1, offset: { x: 1, y: 0 } });
    state().setDocument(createDocument({ width: 2, height: 1, name: 'Alpha', layers: [active, source], activeLayerId: active.id }));
    const readLayerSelectionPixelsAsync = vi.fn(async () => ({ width: 1, height: 1, data: Uint8Array.of(0, 0, 0, 255) }));
    state().setResourceBridge(createResourceBridgeMock({ readLayerSelectionPixelsAsync }));
    state().selectAll();
    const previous = state().document;

    expect(await state().alphaToSelection(source.id, 'subtract')).toBe('applied');
    expect(readLayerSelectionPixelsAsync).toHaveBeenCalledWith(source, true, expect.any(AbortSignal));
    expect(state().document?.selection?.data).toEqual(Float32Array.of(1, 0));
    expect(state().history.undoStack.at(-1)?.label).toBe('Subtract alpha from selection');
    state().undo();
    expect(state().document).toBe(previous);

    readLayerSelectionPixelsAsync.mockResolvedValue({ width: 1, height: 1, data: Uint8Array.of(255, 255, 255, 0) });
    expect(await state().alphaToSelection(source.id, 'intersect')).toBe('empty');
    expect(await state().alphaToSelection('unknown')).toBe('no-layer');
    expect(state().document).toBe(previous);
    expect(state().history.undoStack).toHaveLength(1);

    state().setResourceBridge(null);
    expect(await state().alphaToSelection()).toBe('unavailable');
    state().setDocument(null);
    expect(await state().alphaToSelection()).toBe('no-document');
  });

  it('maps mask and continuous luminosity source coverage into document selections', async () => {
    const layer = createRasterLayer({ id: 'coverage', name: 'Coverage', width: 2, height: 1 });
    useEditorStore.getState().setDocument(createDocument({ name: 'Coverage', width: 2, height: 1, layers: [{ ...layer, hasMask: true }], activeLayerId: layer.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      readLayerSelectionPixelsAsync: async () => ({ width: 2, height: 1, data: new Uint8Array([128, 128, 128, 255, 0, 0, 0, 128]) }),
      readMaskPixels: () => ({ width: 2, height: 1, data: new Uint8Array([64, 64, 64, 255, 192, 192, 192, 255]) }),
    }));

    await useEditorStore.getState().selectFromActiveLayerMask();
    expect(Array.from(useEditorStore.getState().document?.selection?.data ?? [])).toEqual(expect.arrayContaining([expect.closeTo(64 / 255), expect.closeTo(192 / 255)]));
    await useEditorStore.getState().selectLuminosity();
    expect(Array.from(useEditorStore.getState().document?.selection?.data ?? [])).toEqual([expect.closeTo(0.21586, 4), 0]);
  });

  it('refuses an all-black layer mask instead of replacing the selection with nothing', async () => {
    // f8-2 — `sourceSelectionToDocument` yields a bounds-less selection for an
    // all-zero mask, and committing it wiped the user's selection, dropped the
    // HUD and left a History entry without a word.
    const layer = createRasterLayer({ id: 'blank-mask', name: 'Blank mask', width: 2, height: 1 });
    useEditorStore.getState().setDocument(createDocument({
      activeLayerId: layer.id,
      height: 1,
      layers: [{ ...layer, hasMask: true }],
      name: 'Blank mask',
      width: 2,
    }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      readMaskPixels: () => ({ width: 2, height: 1, data: new Uint8Array([0, 0, 0, 255, 0, 0, 0, 255]) }),
    }));
    useEditorStore.getState().setSelectionDirect(
      createSelectionFromMask(2, 1, new Float32Array([1, 1])),
      'Seed selection',
    );

    const kept = useEditorStore.getState().document?.selection;
    const historyDepth = useEditorStore.getState().history.undoStack.length;

    expect(await useEditorStore.getState().selectFromActiveLayerMask()).toBe('empty');
    expect(useEditorStore.getState().document?.selection).toBe(kept);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyDepth);
  });

  it('refuses a layer with no light pixels instead of committing an empty luminosity selection', async () => {
    const layer = createRasterLayer({ id: 'dark', name: 'Dark', width: 2, height: 1 });
    useEditorStore.getState().setDocument(createDocument({
      activeLayerId: layer.id,
      height: 1,
      layers: [layer],
      name: 'Dark',
      width: 2,
    }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      readLayerSelectionPixelsAsync: async () => ({ width: 2, height: 1, data: new Uint8Array([0, 0, 0, 255, 0, 0, 0, 0]) }),
    }));
    useEditorStore.getState().setSelectionDirect(
      createSelectionFromMask(2, 1, new Float32Array([1, 1])),
      'Seed selection',
    );

    const kept = useEditorStore.getState().document?.selection;
    const historyDepth = useEditorStore.getState().history.undoStack.length;

    expect(await useEditorStore.getState().selectLuminosity()).toBe('empty');
    expect(useEditorStore.getState().document?.selection).toBe(kept);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyDepth);
  });

  it('refuses a covered mask whose layer maps entirely outside the document', async () => {
    // The mask itself has coverage, so the early bounds check passes; the
    // document-space mapping is what comes back empty. Committing that wiped
    // the selection just as surely as an all-black mask did.
    const layer = createRasterLayer({
      hasMask: true,
      height: 1,
      id: 'offscreen',
      name: 'Offscreen',
      offset: { x: 500, y: 500 },
      width: 2,
    });
    useEditorStore.getState().setDocument(createDocument({
      activeLayerId: layer.id,
      height: 1,
      layers: [layer],
      name: 'Offscreen',
      width: 2,
    }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      readLayerSelectionPixelsAsync: async () => ({ width: 2, height: 1, data: new Uint8Array([255, 255, 255, 255, 255, 255, 255, 255]) }),
      readMaskPixels: () => ({ width: 2, height: 1, data: new Uint8Array([255, 255, 255, 255, 255, 255, 255, 255]) }),
    }));
    useEditorStore.getState().setSelectionDirect(
      createSelectionFromMask(2, 1, new Float32Array([1, 1])),
      'Seed selection',
    );

    const kept = useEditorStore.getState().document?.selection;
    const historyDepth = useEditorStore.getState().history.undoStack.length;

    expect(await useEditorStore.getState().selectFromActiveLayerMask()).toBe('empty');
    expect(await useEditorStore.getState().selectLuminosity()).toBe('empty');
    expect(useEditorStore.getState().document?.selection).toBe(kept);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyDepth);
  });

  it('reports applied for a mask and a layer that do have coverage', async () => {
    const layer = createRasterLayer({ id: 'covered', name: 'Covered', width: 2, height: 1 });
    useEditorStore.getState().setDocument(createDocument({
      activeLayerId: layer.id,
      height: 1,
      layers: [{ ...layer, hasMask: true }],
      name: 'Covered',
      width: 2,
    }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      readLayerSelectionPixelsAsync: async () => ({ width: 2, height: 1, data: new Uint8Array([255, 255, 255, 255, 255, 255, 255, 255]) }),
      readMaskPixels: () => ({ width: 2, height: 1, data: new Uint8Array([255, 255, 255, 255, 255, 255, 255, 255]) }),
    }));

    expect(await useEditorStore.getState().selectFromActiveLayerMask()).toBe('applied');
    expect(await useEditorStore.getState().selectLuminosity()).toBe('applied');
  });

  it('names which precondition is missing rather than returning silently', async () => {
    useEditorStore.getState().setDocument(null);

    expect(await useEditorStore.getState().selectFromActiveLayerMask()).toBe('no-document');
    expect(await useEditorStore.getState().selectLuminosity()).toBe('no-document');

    const layer = createRasterLayer({ id: 'unmasked', name: 'Unmasked', width: 2, height: 1 });
    useEditorStore.getState().setDocument(createDocument({
      activeLayerId: layer.id,
      height: 1,
      layers: [layer],
      name: 'Unmasked',
      width: 2,
    }));

    // No mask on the active layer, and no compositor behind either command.
    expect(await useEditorStore.getState().selectFromActiveLayerMask()).toBe('no-layer');
    expect(await useEditorStore.getState().selectLuminosity()).toBe('unavailable');
  });

  it('selects a newly added mask target and restores the prior target on undo', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock());
    const layerId = activeLayer().id;

    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'layer', layerId });

    useEditorStore.getState().addLayerMask('white');

    expect(activeLayer().hasMask).toBe(true);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId });

    useEditorStore.getState().undo();

    expect(activeLayer().hasMask).toBe(false);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'layer', layerId });

    useEditorStore.getState().redo();

    expect(activeLayer().hasMask).toBe(true);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId });
  });

  it('does not replace an existing layer mask with a new mask command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock());

    useEditorStore.getState().addLayerMask('white');
    const historyLength = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().addLayerMask('black');

    expect(activeLayer().hasMask).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
  });

  it('returns to the layer pixel target when the active mask is deleted', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock());
    const layerId = activeLayer().id;

    useEditorStore.getState().addLayerMask('white');
    useEditorStore.getState().setActiveEditTarget({ kind: 'mask', layerId });
    useEditorStore.getState().deleteLayerMask(layerId);

    expect(activeLayer().hasMask).toBe(false);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'layer', layerId });
  });

  it('bills the deleted mask backup at the layer texture format, not the mask format', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock());
    const layerId = activeLayer().id;

    useEditorStore.getState().addLayerMask('white');
    const before = useEditorStore.getState().history.estimatedMemoryBytes;

    useEditorStore.getState().deleteLayerMask(layerId);

    // `copyMask` routes to `Compositor.copyMaskTexture`, which allocates the
    // backup through `ResourceManager.createLayerTexture` — the RGBA16F layer
    // format at 8 B/px — and not through the RGBA8 `createMaskTexture`. The
    // retained-memory bill has to name the allocation that actually happens:
    // it trims history against the 512 MiB budget and feeds
    // `admitPredictedDocumentByteGrowth`, so a half-sized bill inflates
    // believed headroom in a gate whose job is to refuse before VRAM runs out.
    // Same 8 as Delete layer, Layer crop and Apply layer mask.
    expect(useEditorStore.getState().history.estimatedMemoryBytes - before).toBe(100 * 50 * 8);
  });

  it('toggles layer masks only when a mask exists', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock());
    const layerId = activeLayer().id;
    const historyLength = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().toggleLayerMaskEnabled(layerId);

    expect(activeLayer().maskEnabled).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);

    useEditorStore.getState().addLayerMask('white');
    useEditorStore.getState().toggleLayerMaskEnabled(layerId);

    expect(activeLayer().maskEnabled).toBe(false);
    useEditorStore.getState().undo();
    expect(activeLayer().maskEnabled).toBe(true);
  });

  it('shows only the requested layer and keeps ancestors visible', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setLayerName(activeLayer().id, 'Background');
    useEditorStore.getState().addGroup({ name: 'Retouch' });
    useEditorStore.getState().addLayer({ name: 'Dodge' });
    useEditorStore.getState().addLayer({ name: 'Burn' });

    useEditorStore.getState().isolateLayerVisibility(layerByName('Dodge').id);

    expect(layerByName('Background').visible).toBe(false);
    expect(layerByName('Retouch').visible).toBe(true);
    expect(layerByName('Dodge').visible).toBe(true);
    expect(layerByName('Burn').visible).toBe(false);
  });

  it('shows all layers after a visibility isolation', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setLayerName(activeLayer().id, 'Background');
    useEditorStore.getState().addLayer({ name: 'Retouch' });
    useEditorStore.getState().addLayer({ name: 'Texture' });

    useEditorStore.getState().isolateLayerVisibility(layerByName('Retouch').id);
    useEditorStore.getState().showAllLayers();

    expect(layerByName('Background').visible).toBe(true);
    expect(layerByName('Retouch').visible).toBe(true);
    expect(layerByName('Texture').visible).toBe(true);
  });
});

describe('editorStore.duplicateActiveLayer', () => {
  it('uses the requested duplicate root layer name', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().duplicateActiveLayer({ name: 'Retouch Copy' });

    expect(activeLayer().name).toBe('Retouch Copy');
  });

  it('assigns readable sequential names to repeated duplicates', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().duplicateActiveLayer();
    useEditorStore.getState().duplicateActiveLayer();

    expect(layerNames()).toEqual(['Background', 'Background copy', 'Background copy 2']);
    expect(activeLayer().name).toBe('Background copy 2');
  });

  it('continues the copy series when duplicating the original again', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const originalLayerId = activeLayer().id;

    useEditorStore.getState().duplicateActiveLayer();
    useEditorStore.getState().setActiveLayer(originalLayerId);
    useEditorStore.getState().duplicateActiveLayer();

    expect(layerNames()).toEqual(['Background', 'Background copy 2', 'Background copy']);
    expect(activeLayer().name).toBe('Background copy 2');
  });
});

describe('editorStore.setAllGroupsCollapsed', () => {
  it('collapses and expands every group outside History', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
    const groupA = createGroupLayer({ collapsed: false, id: 'group-a', name: 'Group A', width: 10, height: 10 });
    const groupB = createGroupLayer({ collapsed: true, id: 'group-b', name: 'Group B', width: 10, height: 10 });
    const childA = createRasterLayer({ id: 'child-a', name: 'Child A', parentId: groupA.id, width: 10, height: 10 });
    const childB = createRasterLayer({ id: 'child-b', name: 'Child B', parentId: groupB.id, width: 10, height: 10 });
    useEditorStore.getState().setDocument(createDocument({ name: 'Groups', width: 10, height: 10, layers: [base, groupA, childA, groupB, childB] }));

    useEditorStore.getState().setAllGroupsCollapsed(true);

    expect(layerByName('Group A').collapsed).toBe(true);
    expect(layerByName('Group B').collapsed).toBe(true);

    useEditorStore.getState().setAllGroupsCollapsed(false);
    expect(layerByName('Group A').collapsed).toBe(false);
    expect(layerByName('Group B').collapsed).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('does not push history when every group already matches the requested state', () => {
    const group = createGroupLayer({ collapsed: true, id: 'group', name: 'Group', width: 10, height: 10 });
    const child = createRasterLayer({ id: 'child', name: 'Child', parentId: group.id, width: 10, height: 10 });
    useEditorStore.getState().setDocument(createDocument({ name: 'Groups', width: 10, height: 10, layers: [group, child] }));

    useEditorStore.getState().setAllGroupsCollapsed(true);

    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('leaves empty groups unchanged without history, even in a mixed stack', () => {
    const empty = createGroupLayer({ collapsed: false, id: 'empty', name: 'Empty', width: 10, height: 10 });
    const populated = createGroupLayer({ collapsed: false, id: 'populated', name: 'Populated', width: 10, height: 10 });
    const child = createRasterLayer({ id: 'child', name: 'Child', parentId: populated.id, width: 10, height: 10 });
    useEditorStore.getState().setDocument(createDocument({ name: 'Groups', width: 10, height: 10, layers: [empty, populated, child] }));

    useEditorStore.getState().toggleGroupCollapsed(empty.id);
    expect(layerByName('Empty').collapsed).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    useEditorStore.getState().setAllGroupsCollapsed(true);
    expect(layerByName('Empty').collapsed).toBe(false);
    expect(layerByName('Populated').collapsed).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});

describe('editorStore.moveActiveLayerToBoundary', () => {
  it('moves the active layer to the top of its sibling stack', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setLayerName(activeLayer().id, 'Background');
    useEditorStore.getState().addLayer({ name: 'Middle' });
    useEditorStore.getState().addLayer({ name: 'Top' });
    useEditorStore.getState().setActiveLayer(layerByName('Middle').id);

    useEditorStore.getState().moveActiveLayerToBoundary(1);

    expect(layerNames()).toEqual(['Background', 'Top', 'Middle']);
    expect(activeLayer().name).toBe('Middle');
  });

  it('moves the active layer to the bottom of its sibling stack', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setLayerName(activeLayer().id, 'Background');
    useEditorStore.getState().addLayer({ name: 'Middle' });
    useEditorStore.getState().addLayer({ name: 'Top' });
    useEditorStore.getState().setActiveLayer(layerByName('Middle').id);

    useEditorStore.getState().moveActiveLayerToBoundary(-1);

    expect(layerNames()).toEqual(['Middle', 'Background', 'Top']);
    expect(activeLayer().name).toBe('Middle');
  });

  it('keeps nested layers inside their parent group', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setLayerName(activeLayer().id, 'Background');
    useEditorStore.getState().addGroup({ name: 'Retouch' });
    useEditorStore.getState().addLayer({ name: 'Dodge' });
    useEditorStore.getState().addLayer({ name: 'Burn' });
    useEditorStore.getState().setActiveLayer(layerByName('Dodge').id);

    useEditorStore.getState().moveActiveLayerToBoundary(1);

    expect(layerNames()).toEqual(['Background', 'Retouch', 'Burn', 'Dodge']);
    expect(layerByName('Dodge').parentId).toBe(layerByName('Retouch').id);
  });
});

describe('editorStore.addTextLayer', () => {
  it('owns text layer GPU resources across add, undo, and redo', () => {
    withCanvasDocumentStub(() => {
      const created: string[] = [];
      const rendered: string[] = [];
      const disposed: string[] = [];
      useEditorStore.getState().newDocument(100, 50, 'transparent');
      const before = useEditorStore.getState().document;
      useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
        applyImage: (layerId) => rendered.push(layerId),
        createLayer: (layer) => created.push(layer.id),
        disposeLayer: (layerId) => disposed.push(layerId),
      }));

      useEditorStore.getState().addTextLayer({ content: 'Lifecycle' });
      const layerId = useEditorStore.getState().document?.activeLayerId;

      expect(layerId).toEqual(expect.any(String));
      expect(created).toEqual([layerId]);
      expect(rendered).toEqual([layerId]);
      expect(useEditorStore.getState().activeLayerId).toBe(layerId);

      useEditorStore.getState().undo();
      expect(disposed).toEqual([layerId]);
      expect(useEditorStore.getState().document).toBe(before);
      expect(useEditorStore.getState().activeLayerId).toBe(before?.activeLayerId);

      useEditorStore.getState().redo();
      expect(created).toEqual([layerId, layerId]);
      expect(rendered).toEqual([layerId, layerId]);
      expect(useEditorStore.getState().document?.activeLayerId).toBe(layerId);
      expect(useEditorStore.getState().activeLayerId).toBe(layerId);

      useEditorStore.getState().undo();
      expect(disposed).toEqual([layerId, layerId]);
    });
  });

  it.each([
    ['creation', 'createLayer'],
    ['rendering', 'applyImage'],
  ] as const)('cleans up a text layer when %s fails before history publication', (_stage, failingMethod) => {
    withCanvasDocumentStub(() => {
      const disposeLayer = vi.fn();
      const createLayer = vi.fn<LayerResourceBridge['createLayer']>();
      const applyImage = vi.fn<LayerResourceBridge['applyImage']>();
      const error = new Error('simulated text resource failure');
      createLayer.mockImplementation(() => {
        if (failingMethod === 'createLayer') {
          throw error;
        }
      });
      applyImage.mockImplementation(() => {
        if (failingMethod === 'applyImage') {
          throw error;
        }
      });
      useEditorStore.getState().newDocument(100, 50, 'transparent');
      const before = useEditorStore.getState().document;
      useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ applyImage, createLayer, disposeLayer }));

      expect(() => useEditorStore.getState().addTextLayer({ content: 'Will fail' })).toThrow(error);

      const attemptedLayerId = createLayer.mock.calls[0]?.[0].id;
      expect(disposeLayer).toHaveBeenCalledWith(attemptedLayerId);
      expect(useEditorStore.getState().document).toBe(before);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(useEditorStore.getState().activeLayerId).toBe(before?.activeLayerId);
    });
  });

  it('uses requested text layer name and content', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addTextLayer({ color: '#3B82F6', content: 'Hello studio', fontFamily: 'Georgia, serif', fontSize: 72, letterSpacing: 1.5, lineHeight: 1.6, name: 'Headline' });

    const layer = activeLayer();
    expect(layer.name).toBe('Headline');
    expect(layer.text?.content).toBe('Hello studio');
    expect(layer.text?.color).toBe('#3b82f6');
    expect(layer.text?.fontFamily).toBe('Georgia, serif');
    expect(layer.text?.fontSize).toBe(72);
    expect(layer.text?.letterSpacing).toBe(1.5);
    expect(layer.text?.lineHeight).toBe(1.6);
  });

  it('clamps text layer typography options', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addTextLayer({ content: 'Tiny', fontSize: -20, letterSpacing: -99, lineHeight: 0.1 });
    expect(activeLayer().text?.fontSize).toBe(6);
    expect(activeLayer().text?.letterSpacing).toBe(-20);
    expect(activeLayer().text?.lineHeight).toBe(0.5);

    useEditorStore.getState().addTextLayer({ content: 'Huge', fontSize: 9999, letterSpacing: 999, lineHeight: 9 });
    expect(activeLayer().text?.fontSize).toBe(2000);
    expect(activeLayer().text?.letterSpacing).toBe(80);
    expect(activeLayer().text?.lineHeight).toBe(3);
  });

  it('uses requested text style options', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addTextLayer({ align: 'center', bold: false, content: 'Styled', italic: true });

    expect(activeLayer().text?.align).toBe('center');
    expect(activeLayer().text?.bold).toBe(false);
    expect(activeLayer().text?.italic).toBe(true);
  });

  it('falls back to honest default text when requested content is blank', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addTextLayer({ content: '   ' });

    expect(activeLayer().text?.content).toBe('New text');
  });

  it('preserves exact nonblank content and name strings while retaining whitespace-only fallbacks', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    const content = '  Title  \r\nSecond line\r\n';
    const name = '  Headline\r\nVariant  ';
    useEditorStore.getState().addTextLayer({ content, name });

    expect(activeLayer().text?.content).toBe(content);
    expect(activeLayer().name).toBe(name);

    useEditorStore.getState().addTextLayer({ content: '\r\n \t', name: '  \r\n\t' });

    expect(activeLayer().text?.content).toBe('New text');
    expect(activeLayer().name).toMatch(/^Text \d+$/);
  });

  it('keeps point-based text placement compatibility', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addTextLayer({ x: 12.4, y: 18.6 });

    expect(activeLayer().text?.x).toBe(12);
    expect(activeLayer().text?.y).toBe(19);
  });
});

describe('editorStore.setTextContent', () => {
  it('clamps editable text geometry, tracking, and line spacing', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({ content: 'Editable', fontSize: 48 });

    const layerId = activeLayer().id;
    useEditorStore.getState().setTextContent(layerId, { fontSize: 9999, letterSpacing: 999, lineHeight: 9, x: -42, y: 99 });

    expect(activeLayer().text?.fontSize).toBe(2000);
    expect(activeLayer().text?.letterSpacing).toBe(80);
    expect(activeLayer().text?.lineHeight).toBe(3);
    expect(activeLayer().text?.x).toBe(0);
    expect(activeLayer().text?.y).toBe(49);

    useEditorStore.getState().setTextContent(layerId, { fontSize: -20, letterSpacing: -99, lineHeight: 0.1, x: 12.6, y: 18.2 });

    expect(activeLayer().text?.fontSize).toBe(6);
    expect(activeLayer().text?.letterSpacing).toBe(-20);
    expect(activeLayer().text?.lineHeight).toBe(0.5);
    expect(activeLayer().text?.x).toBe(13);
    expect(activeLayer().text?.y).toBe(18);
  });

  it('normalizes editable text color and keeps a non-empty font family', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({ color: '#ffffff', content: 'Editable' });

    const layerId = activeLayer().id;
    const fontFamily = activeLayer().text?.fontFamily;

    useEditorStore.getState().setTextContent(layerId, { color: '#ABC', fontFamily: '   ' });

    expect(activeLayer().text?.color).toBe('#aabbcc');
    expect(activeLayer().text?.fontFamily).toBe(fontFamily);

    useEditorStore.getState().setTextContent(layerId, { color: 'not-a-color' });

    expect(activeLayer().text?.color).toBe('#aabbcc');
  });

  it('materializes bounded text dimensions and explicitly returns to point text', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({ content: 'Editable' });
    const layerId = activeLayer().id;
    useEditorStore.getState().setTextContent(layerId, { boxWidth: 60, boxHeight: 20, overflow: 'clip' });
    expect(activeLayer().text).toMatchObject({ boxWidth: 60, boxHeight: 20, overflow: 'clip' });
    useEditorStore.getState().setTextContent(layerId, { boxWidth: undefined, boxHeight: undefined, overflow: 'visible' });
    expect(activeLayer().text).toMatchObject({ overflow: 'visible' });
    expect(activeLayer().text?.boxWidth).toBeUndefined();
    expect(activeLayer().text?.boxHeight).toBeUndefined();
  });

  it('refuses a non-finite DT6a typography value instead of storing it', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({ content: 'Editable' });
    const layerId = activeLayer().id;

    useEditorStore.getState().setTextContent(layerId, { baselineShift: 4, firstLineIndent: 12, spaceBefore: 6 });
    expect(activeLayer().text).toMatchObject({ baselineShift: 4, firstLineIndent: 12, spaceBefore: 6 });

    // The inspector's number inputs hand back `valueAsNumber`, which is `NaN`
    // the moment the field is cleared. NaN must never reach the document: every
    // layout number would still read plausibly while the input that produced it
    // went uncontrolled, and the archive writer would be asked about a value
    // that is neither absent nor a distance.
    useEditorStore.getState().setTextContent(layerId, {
      baselineShift: Number.NaN, firstLineIndent: Number.NaN, spaceBefore: Number.NaN, spaceAfter: Number.NaN,
    });
    expect(activeLayer().text).toMatchObject({ baselineShift: 4, firstLineIndent: 12, spaceBefore: 6 });
    expect(activeLayer().text?.spaceAfter).toBeUndefined();

    // Out of range is refused on the same terms, and 0 / 'none' / false stay
    // reachable so nothing the panel can set becomes unclearable.
    useEditorStore.getState().setTextContent(layerId, { firstLineIndent: 1e9, spaceBefore: -1 });
    expect(activeLayer().text).toMatchObject({ firstLineIndent: 12, spaceBefore: 6 });

    useEditorStore.getState().setTextContent(layerId, { firstLineIndent: 0, spaceBefore: 0, caps: 'none', underline: false });
    expect(activeLayer().text).toMatchObject({ caps: 'none', firstLineIndent: 0, spaceBefore: 0, underline: false });
  });

  it('drops paragraph entries a content edit left addressing nothing', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({ content: 'one\ntwo\nthree' });
    const layerId = activeLayer().id;

    useEditorStore.getState().setTextContent(layerId, { paragraphs: [{ index: 2, style: { spaceBefore: 8 } }] });
    expect(activeLayer().text?.paragraphs).toEqual([{ index: 2, style: { spaceBefore: 8 } }]);

    // Ordinals are content-relative: paragraph 2 no longer exists, and keeping
    // the entry would silently move the author's spacing onto "two".
    useEditorStore.getState().setTextContent(layerId, { content: 'one\ntwo' });
    expect(activeLayer().text?.paragraphs).toBeUndefined();
  });
});

describe('editorStore.rasterizeTextLayer', () => {
  it('removes text editability while preserving the raster layer and undo history', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({ content: 'Editable pixels', fontSize: 48 });

    const layerId = activeLayer().id;
    const text = activeLayer().text;
    useEditorStore.getState().rasterizeTextLayer(layerId);

    expect(activeLayer().id).toBe(layerId);
    expect(activeLayer().type).toBe('raster');
    expect(activeLayer().text).toBeUndefined();
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Rasterize text layer');

    useEditorStore.getState().undo();
    expect(activeLayer().text).toEqual(text);

    useEditorStore.getState().redo();
    expect(activeLayer().text).toBeUndefined();
  });

  it('does not rasterize locked, missing, or non-text layers', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const backgroundId = activeLayer().id;
    const beforeBackground = useEditorStore.getState().document;

    useEditorStore.getState().rasterizeTextLayer(backgroundId);
    expect(useEditorStore.getState().document).toBe(beforeBackground);

    useEditorStore.getState().addTextLayer({ content: 'Locked' });
    const textId = activeLayer().id;
    useEditorStore.getState().setLayerLocked(textId, true);
    const beforeLocked = useEditorStore.getState().document;

    useEditorStore.getState().rasterizeTextLayer(textId);
    expect(useEditorStore.getState().document).toBe(beforeLocked);

    useEditorStore.getState().rasterizeTextLayer('missing');
    expect(useEditorStore.getState().document).toBe(beforeLocked);
  });
});

describe('editorStore.textLayerToSelection', () => {
  it('creates an undoable selection from editable text pixels', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(180, 90, 'transparent');
      useEditorStore.getState().addTextLayer({ content: 'Select', fontSize: 32, position: { x: 12, y: 42 } });

      useEditorStore.getState().textLayerToSelection();

      const selection = useEditorStore.getState().document?.selection;
      expect(selection?.bounds).not.toBeNull();
      expect(selection?.data.some((value) => value > 0)).toBe(true);
      const undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Text to selection');

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document?.selection).toBeNull();

      useEditorStore.getState().redo();
      expect(useEditorStore.getState().document?.selection?.bounds).toEqual(selection?.bounds);
    });
  });

  it('ignores missing and non-text layers without changing selection history', () => {
    useEditorStore.getState().newDocument(80, 40, 'transparent');
    const before = useEditorStore.getState().document;

    useEditorStore.getState().textLayerToSelection();
    useEditorStore.getState().textLayerToSelection('missing');

    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('combines text alpha with the current selection when requested', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(4, 1, 'transparent');
      useEditorStore.getState().addTextLayer({ content: 'A', fontSize: 12, position: { x: 0, y: 0 } });
      const layerId = activeLayer().id;

      useEditorStore.getState().setSelectionDirect(createSelectionFromMask(4, 1, new Float32Array([0, 1, 0, 0])), 'Seed selection');
      useEditorStore.getState().textLayerToSelection(layerId, 'add');
      expect(Array.from(useEditorStore.getState().document?.selection?.data ?? [])).toEqual([1, 1, 0, 0]);
      let undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Add text to selection');

      useEditorStore.getState().setSelectionDirect(createSelectionFromMask(4, 1, new Float32Array([1, 1, 0, 0])), 'Seed selection');
      useEditorStore.getState().textLayerToSelection(layerId, 'subtract');
      expect(Array.from(useEditorStore.getState().document?.selection?.data ?? [])).toEqual([0, 1, 0, 0]);
      undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Subtract text from selection');

      useEditorStore.getState().setSelectionDirect(createSelectionFromMask(4, 1, new Float32Array([0, 1, 0, 0])), 'Seed selection');
      useEditorStore.getState().textLayerToSelection(layerId, 'intersect');
      expect(useEditorStore.getState().document?.selection?.bounds).toBeNull();
      undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Intersect text with selection');
    });
  });

  it('maps editable text alpha through the layer offset before selecting', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(6, 4, 'transparent');
      useEditorStore.getState().addTextLayer({ content: 'Moved text' });
      const layerId = activeLayer().id;
      useEditorStore.getState().setLayerOffset(layerId, { x: 2, y: 1 });

      useEditorStore.getState().textLayerToSelection(layerId);

      expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ x: 2, y: 1, w: 1, h: 1 });
    });
  });
});

describe('editorStore.layerBoundsToSelection', () => {
  it('creates an undoable selection from the active layer bounds', () => {
    const layer = createRasterLayer({
      id: 'bounds-layer',
      name: 'Bounds',
      width: 4,
      height: 3,
      offset: { x: 2, y: 1 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Bounds', width: 10, height: 8, layers: [layer] }));

    useEditorStore.getState().layerBoundsToSelection();

    const selection = useEditorStore.getState().document?.selection;
    expect(selection?.bounds).toEqual({ x: 2, y: 1, w: 4, h: 3 });
    expect(selection?.data[1 * 10 + 2]).toBe(1);
    expect(selection?.data[3 * 10 + 5]).toBe(1);
    expect(selection?.data[0]).toBe(0);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Layer bounds to selection');

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.selection).toBeNull();

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ x: 2, y: 1, w: 4, h: 3 });
  });

  it('clips partially off-canvas layer bounds to the document', () => {
    const layer = createRasterLayer({
      id: 'clipped-layer',
      name: 'Clipped',
      width: 5,
      height: 4,
      offset: { x: -2, y: 6 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Clipped', width: 10, height: 8, layers: [layer] }));

    useEditorStore.getState().layerBoundsToSelection();

    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ x: 0, y: 6, w: 3, h: 2 });
  });

  it('rasterizes the displayed rotated layer polygon', () => {
    const layer = createRasterLayer({
      id: 'rotated-bounds-layer',
      name: 'Rotated bounds',
      width: 4,
      height: 2,
      offset: { x: 3, y: 3 },
      rotation: Math.PI / 2,
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Rotated bounds', width: 10, height: 8, layers: [layer] }));

    useEditorStore.getState().layerBoundsToSelection();

    const selection = useEditorStore.getState().document?.selection;
    expect(selection?.bounds).toEqual({ x: 4, y: 2, w: 2, h: 4 });
    expect(selection?.data[2 * 10 + 4]).toBe(1);
    expect(selection?.data[5 * 10 + 5]).toBe(1);
    expect(selection?.data[3 * 10 + 3]).toBe(0);
  });

  it('combines layer bounds with the current selection when requested', () => {
    const layer = createRasterLayer({
      id: 'combine-layer',
      name: 'Combine',
      width: 2,
      height: 1,
      offset: { x: 2, y: 0 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Combine', width: 6, height: 1, layers: [layer] }));

    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(6, 1, new Float32Array([0, 1, 0, 0, 0, 0])), 'Seed selection');
    useEditorStore.getState().layerBoundsToSelection(layer.id, 'add');

    expect(Array.from(useEditorStore.getState().document?.selection?.data ?? [])).toEqual([0, 1, 1, 1, 0, 0]);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Add layer bounds to selection');
  });

  it('ignores group, missing, and fully off-document layer bounds without changing history', () => {
    const group = createGroupLayer({ id: 'group-layer', name: 'Group', width: 10, height: 8 });
    const offDocument = createRasterLayer({
      id: 'off-document-layer',
      name: 'Off document',
      width: 3,
      height: 3,
      offset: { x: 20, y: 0 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'No op', width: 10, height: 8, layers: [offDocument, group], activeLayerId: group.id }));

    useEditorStore.getState().layerBoundsToSelection();
    useEditorStore.getState().layerBoundsToSelection('missing');
    useEditorStore.getState().layerBoundsToSelection(offDocument.id);

    expect(useEditorStore.getState().document?.selection).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});

describe('editorStore.centerTextLayer', () => {
  it('centers editable text bounds and keeps the action undoable', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(4, 4, 'transparent');
      useEditorStore.getState().addTextLayer({ content: 'Center', fontSize: 12, position: { x: 0, y: 0 } });

      const layerId = activeLayer().id;
      useEditorStore.getState().centerTextLayer(layerId);

      expect(activeLayer().text?.x).toBe(2);
      expect(activeLayer().text?.y).toBe(2);
      let undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Center text in canvas');

      useEditorStore.getState().undo();
      expect(activeLayer().text?.x).toBe(0);
      expect(activeLayer().text?.y).toBe(0);

      useEditorStore.getState().redo();
      expect(activeLayer().text?.x).toBe(2);
      expect(activeLayer().text?.y).toBe(2);

      useEditorStore.getState().undo();
      useEditorStore.getState().centerTextLayer(layerId, 'horizontal');
      expect(activeLayer().text?.x).toBe(2);
      expect(activeLayer().text?.y).toBe(0);
      undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Center text horizontally');
    });
  });

  it('does not center locked, missing, or non-text layers', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(4, 4, 'transparent');
      const beforeBackground = useEditorStore.getState().document;

      useEditorStore.getState().centerTextLayer();
      expect(useEditorStore.getState().document).toBe(beforeBackground);

      useEditorStore.getState().addTextLayer({ content: 'Locked', position: { x: 0, y: 0 } });
      const layerId = activeLayer().id;
      useEditorStore.getState().setLayerLocked(layerId, true);
      const beforeLocked = useEditorStore.getState().document;

      useEditorStore.getState().centerTextLayer(layerId);
      useEditorStore.getState().centerTextLayer('missing');

      expect(useEditorStore.getState().document).toBe(beforeLocked);
    });
  });
});

describe('editorStore.fitTextLayerToWidth', () => {
  it('fits editable text to the canvas width and keeps the action undoable', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(4, 4, 'transparent');
      useEditorStore.getState().addTextLayer({ content: 'Fit', fontSize: 12, position: { x: 0, y: 0 } });

      const layerId = activeLayer().id;
      useEditorStore.getState().fitTextLayerToWidth(layerId);

      expect(activeLayer().text?.fontSize).toBe(48);
      expect(activeLayer().text?.x).toBe(2);
      expect(activeLayer().text?.y).toBe(0);
      let undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Fit text to canvas width');

      useEditorStore.getState().undo();
      expect(activeLayer().text?.fontSize).toBe(12);
      expect(activeLayer().text?.x).toBe(0);

      useEditorStore.getState().redo();
      expect(activeLayer().text?.fontSize).toBe(48);

      useEditorStore.getState().setSelectionDirect(createSelectionFromMask(4, 4, new Float32Array([
        0, 0, 0, 0,
        0, 1, 1, 0,
        0, 0, 0, 0,
        0, 0, 0, 0,
      ])), 'Seed selection');
      useEditorStore.getState().fitTextLayerToWidth(layerId, 'selection');

      expect(activeLayer().text?.fontSize).toBe(96);
      expect(activeLayer().text?.x).toBe(3);
      undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Fit text to selection width');
    });
  });

  it('does not fit locked, missing, non-text, or selectionless targets', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(4, 4, 'transparent');
      const beforeBackground = useEditorStore.getState().document;

      useEditorStore.getState().fitTextLayerToWidth();
      expect(useEditorStore.getState().document).toBe(beforeBackground);

      useEditorStore.getState().addTextLayer({ content: 'Locked', position: { x: 0, y: 0 } });
      const layerId = activeLayer().id;
      useEditorStore.getState().fitTextLayerToWidth(layerId, 'selection');
      expect(activeLayer().text?.fontSize).toBe(24);

      useEditorStore.getState().setLayerLocked(layerId, true);
      const beforeLocked = useEditorStore.getState().document;
      useEditorStore.getState().fitTextLayerToWidth(layerId);
      useEditorStore.getState().fitTextLayerToWidth('missing');

      expect(useEditorStore.getState().document).toBe(beforeLocked);
    });
  });
});

describe('editorStore.fitTextLayerToBounds', () => {
  it('fits editable text to the canvas bounds and keeps the action undoable', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(4, 2, 'transparent');
      useEditorStore.getState().addTextLayer({ content: 'Fit', fontSize: 12, position: { x: 0, y: 0 } });

      const layerId = activeLayer().id;
      useEditorStore.getState().fitTextLayerToBounds(layerId);

      expect(activeLayer().text?.fontSize).toBe(24);
      expect(activeLayer().text?.x).toBe(2);
      expect(activeLayer().text?.y).toBe(1);
      let undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Fit text to canvas');

      useEditorStore.getState().undo();
      expect(activeLayer().text?.fontSize).toBe(12);
      expect(activeLayer().text?.x).toBe(0);
      expect(activeLayer().text?.y).toBe(0);

      useEditorStore.getState().redo();
      expect(activeLayer().text?.fontSize).toBe(24);

      useEditorStore.getState().newDocument(4, 4, 'transparent');
      useEditorStore.getState().addTextLayer({ content: 'Fit', fontSize: 12, position: { x: 0, y: 0 } });
      const selectionLayerId = activeLayer().id;
      useEditorStore.getState().setSelectionDirect(createSelectionFromMask(4, 4, new Float32Array([
        0, 0, 0, 0,
        0, 1, 1, 0,
        0, 1, 1, 0,
        0, 0, 0, 0,
      ])), 'Seed selection');
      useEditorStore.getState().fitTextLayerToBounds(selectionLayerId, 'selection');

      expect(activeLayer().text?.fontSize).toBe(24);
      expect(activeLayer().text?.x).toBe(2);
      expect(activeLayer().text?.y).toBe(2);
      undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Fit text to selection');
    });
  });

  it('does not fit locked, missing, non-text, or selectionless targets', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(4, 4, 'transparent');
      const beforeBackground = useEditorStore.getState().document;

      useEditorStore.getState().fitTextLayerToBounds();
      expect(useEditorStore.getState().document).toBe(beforeBackground);

      useEditorStore.getState().addTextLayer({ content: 'Locked', position: { x: 0, y: 0 } });
      const layerId = activeLayer().id;
      useEditorStore.getState().fitTextLayerToBounds(layerId, 'selection');
      expect(activeLayer().text?.fontSize).toBe(24);

      useEditorStore.getState().setLayerLocked(layerId, true);
      const beforeLocked = useEditorStore.getState().document;
      useEditorStore.getState().fitTextLayerToBounds(layerId);
      useEditorStore.getState().fitTextLayerToBounds('missing');

      expect(useEditorStore.getState().document).toBe(beforeLocked);
    });
  });
});

describe('editorStore.applyTextStylePreset', () => {
  it('applies a type style without replacing the text or position', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({
      align: 'right',
      color: '#123456',
      content: 'Keep this copy',
      fontSize: 18,
      lineHeight: 1.5,
      position: { x: 12, y: 16 },
    });

    useEditorStore.getState().applyTextStylePreset('text-poster');

    const preset = getTextStylePreset('text-poster');
    if (!preset) {
      throw new Error('Expected text-poster preset');
    }

    expect(activeLayer().text).toMatchObject({
      align: preset.patch.align,
      color: preset.patch.color,
      fontFamily: preset.patch.fontFamily,
      lineHeight: preset.patch.lineHeight,
      content: 'Keep this copy',
      x: 12,
      y: 16,
    });
  });

  it('is undoable as one text-style command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({ color: '#123456', content: 'Undo me', fontSize: 18 });
    const before = activeLayer().text;

    useEditorStore.getState().applyTextStylePreset('text-hero');
    const styled = activeLayer().text;
    expect(styled).not.toEqual(before);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Apply Hero text style');

    useEditorStore.getState().undo();
    expect(activeLayer().text).toEqual(before);

    useEditorStore.getState().redo();
    expect(activeLayer().text).toEqual(styled);
  });

  it('keeps a readable shadow through a new size, leaves other layer styles alone, and undoes in one step', () => {
    useEditorStore.getState().newDocument(400, 300, 'transparent');
    useEditorStore.getState().addTextLayer({ caps: 'all', color: '#ffffff', content: 'Open late', fontSize: 40, readable: { strength: 60 } });
    const { id, text } = activeLayer();
    expect(text?.caps).toBe('all');
    expect(readableTextOf(activeLayer().styles)).toEqual({ strength: 60 });
    useEditorStore.getState().addLayerStyle('inner-shadow');

    const small = Number(activeLayer().styles.find((style) => style.type === 'outer-glow')?.params.size);
    useEditorStore.getState().setTextContent(id, { fontSize: 80 });
    expect(Number(activeLayer().styles.find((style) => style.type === 'outer-glow')?.params.size)).toBeGreaterThan(small);

    const before = activeLayer().styles;
    useEditorStore.getState().setReadableText(id, null);
    expect(activeLayer().styles.map((style) => style.type)).toEqual(['inner-shadow']);
    useEditorStore.getState().undo();
    expect(activeLayer().styles).toEqual(before);
  });

  it('asks for no shadow behind white words on pure black, or dark words on pure white', () => {
    const on = (value: number) => {
      const data = new Uint8Array(16 * 16 * 4).fill(value).map((byte, index) => (index % 4 === 3 ? 255 : byte));
      return judgeTextInk({ h: 60, w: 200, x: 0, y: 0 }, () => ({ data }), '#ffffff', '#101014');
    };
    expect(on(0)).toMatchObject({ dark: false, veil: { light: 0 } });
    expect(on(255)).toMatchObject({ dark: true, veil: { dark: 0 } });
  });

  it('puts light words over dark cloth beside mid-grey steel, though black has the better ratio on most of it', () => {
    const data = new Uint8Array(16 * 16 * 4).map((_, index) => (index % 4 === 3 ? 255 : index % 40 < 16 ? 72 : 150));
    expect(judgeTextInk({ h: 60, w: 200, x: 0, y: 0 }, () => ({ data }), '#ffffff', '#000000')?.dark).toBe(false);
  });

  it('ignores missing presets and non-text active layers', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const before = useEditorStore.getState().document;

    useEditorStore.getState().applyTextStylePreset('text-hero');
    useEditorStore.getState().applyTextStylePreset('missing');

    expect(useEditorStore.getState().document).toEqual(before);
  });
});

describe('editorStore.customTextStylePresets', () => {
  it('saves the active text style and applies it to another text layer', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({
      align: 'center',
      bold: false,
      color: '#b9f6ff',
      content: 'Source',
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
      fontSize: 21,
      italic: true,
      letterSpacing: 2,
      lineHeight: 1.4,
    });

    useEditorStore.getState().saveCurrentTextStyleAsPreset('Terminal Tag');
    const preset = useEditorStore.getState().customTextStylePresets[0];
    expect(preset?.label).toBe('Terminal Tag');

    useEditorStore.getState().addTextLayer({ content: 'Target', fontSize: 72 });
    if (!preset) {
      throw new Error('Expected custom text style preset');
    }

    useEditorStore.getState().applyTextStylePreset(preset.id);

    expect(activeLayer().text).toMatchObject({
      ...preset.patch,
      content: 'Target',
    });
  });

  it('deduplicates custom text style labels against built-ins and deletes custom presets', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({ content: 'Styled' });

    useEditorStore.getState().saveCurrentTextStyleAsPreset('Hero');
    useEditorStore.getState().saveCurrentTextStyleAsPreset('Hero');

    const presets = useEditorStore.getState().customTextStylePresets;
    expect(presets.map((preset) => preset.label)).toEqual(['Hero 2', 'Hero 3']);

    const presetId = presets[0]?.id;
    if (!presetId) {
      throw new Error('Expected custom text style preset id');
    }

    useEditorStore.getState().deleteCustomTextStylePreset(presetId);
    expect(useEditorStore.getState().customTextStylePresets.map((preset) => preset.label)).toEqual(['Hero 3']);
  });

  it('does not save a type style without an active text layer', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().saveCurrentTextStyleAsPreset('Nothing');

    expect(useEditorStore.getState().customTextStylePresets).toEqual([]);
  });
});

describe('editorStore layer multi-selection', () => {
  function installFlatDocument() {
    const bottom = createRasterLayer({ id: 'bottom', name: 'Bottom', width: 10, height: 10 });
    const middle = createRasterLayer({ id: 'middle', name: 'Middle', width: 10, height: 10 });
    const top = createRasterLayer({ id: 'top', name: 'Top', width: 10, height: 10 });
    const document = createDocument({
      name: 'Layer selection',
      width: 10,
      height: 10,
      layers: [bottom, middle, top],
      activeLayerId: top.id,
    });
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().setLayerSelection([middle.id, top.id], top.id);
    return { bottom, middle, top };
  }

  function expectOneCommandRoundTrip(
    before: NonNullable<ReturnType<typeof useEditorStore.getState>['document']>,
    beforeSelection: readonly string[],
    after: NonNullable<ReturnType<typeof useEditorStore.getState>['document']>,
    afterSelection: readonly string[],
  ): void {
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().activeLayerId).toBe(after.activeLayerId);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().activeLayerId).toBe(before.activeLayerId);
    expect(useEditorStore.getState().selectedLayerIds).toEqual(beforeSelection);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toBe(after);
    expect(useEditorStore.getState().activeLayerId).toBe(after.activeLayerId);
    expect(useEditorStore.getState().selectedLayerIds).toEqual(afterSelection);
  }

  it('keeps the active layer inside a deterministic non-empty selection', () => {
    const { bottom, middle, top } = installFlatDocument();

    expect(useEditorStore.getState().selectedLayerIds).toEqual([middle.id, top.id]);
    expect(useEditorStore.getState().activeLayerId).toBe(top.id);

    useEditorStore.getState().setLayerSelection([bottom.id, middle.id, middle.id, 'missing'], middle.id);
    expect(useEditorStore.getState()).toMatchObject({
      activeLayerId: middle.id,
      selectedLayerIds: [bottom.id, middle.id],
    });

    useEditorStore.getState().setLayerSelection([], middle.id);
    expect(useEditorStore.getState()).toMatchObject({
      activeLayerId: middle.id,
      selectedLayerIds: [middle.id],
    });

    useEditorStore.getState().setActiveLayer(top.id);
    expect(useEditorStore.getState()).toMatchObject({
      activeLayerId: top.id,
      selectedLayerIds: [top.id],
    });

    const incomingWithoutActive = createDocument({
      name: 'Missing active', width: 10, height: 10, layers: [bottom, middle], activeLayerId: null,
    });
    expect(incomingWithoutActive.activeLayerId).toBeNull();
    useEditorStore.getState().setDocument(incomingWithoutActive);
    expect(useEditorStore.getState()).toMatchObject({
      activeLayerId: middle.id,
      selectedLayerIds: [middle.id],
    });

    const staleEmptyDocument = {
      ...incomingWithoutActive,
      layers: [],
      activeLayerId: 'missing',
    };
    useEditorStore.getState().setDocument(staleEmptyDocument);
    expect(useEditorStore.getState()).toMatchObject({
      activeLayerId: null,
      selectedLayerIds: [],
    });
    expect(useEditorStore.getState().document?.activeLayerId).toBeNull();
  });

  it('repairs a stale restored session before publishing its layer selection', () => {
    const { middle, top } = installFlatDocument();
    const session = useEditorStore.getState().captureDocumentSession();
    const staleDocument = session.document ? { ...session.document, activeLayerId: null } : null;

    useEditorStore.getState().restoreDocumentSession({
      ...session,
      document: staleDocument,
      activeLayerId: 'missing',
      selectedLayerIds: ['missing', middle.id],
    });

    expect(useEditorStore.getState()).toMatchObject({
      activeLayerId: top.id,
      selectedLayerIds: [middle.id, top.id],
    });
    expect(useEditorStore.getState().document?.activeLayerId).toBe(top.id);
  });

  it('clears stale active and selected IDs when restoring an empty document session', () => {
    const { top } = installFlatDocument();
    const session = useEditorStore.getState().captureDocumentSession();
    const staleEmptyDocument = session.document
      ? { ...session.document, layers: [], activeLayerId: top.id }
      : null;

    useEditorStore.getState().restoreDocumentSession({
      ...session,
      document: staleEmptyDocument,
      activeLayerId: top.id,
      selectedLayerIds: [top.id],
    });

    expect(useEditorStore.getState()).toMatchObject({
      activeLayerId: null,
      selectedLayerIds: [],
    });
    expect(useEditorStore.getState().document?.activeLayerId).toBeNull();
  });

  it('publishes and round-trips completed documents with exact layer selection state', () => {
    const { middle, top } = installFlatDocument();
    const before = useEditorStore.getState().document!;
    const beforeSelection = [middle.id, top.id];
    const placed = createRasterLayer({ id: 'placed', name: 'Placed', width: 10, height: 10 });
    const after = { ...before, layers: [...before.layers, placed], activeLayerId: placed.id };

    useEditorStore.getState().commitDocumentChange('Place image', before, after);

    expect(useEditorStore.getState()).toMatchObject({
      activeLayerId: placed.id,
      selectedLayerIds: [placed.id],
    });
    expect(useEditorStore.getState().document?.activeLayerId).toBe(placed.id);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState()).toMatchObject({
      document: before,
      activeLayerId: top.id,
      selectedLayerIds: beforeSelection,
    });
    useEditorStore.getState().redo();
    expect(useEditorStore.getState()).toMatchObject({
      activeLayerId: placed.id,
      selectedLayerIds: [placed.id],
    });
    expect(useEditorStore.getState().document?.activeLayerId).toBe(placed.id);
  });

  it('publishes and round-trips completed resource documents with exact layer selection state', () => {
    const { middle, top } = installFlatDocument();
    const before = useEditorStore.getState().document!;
    const beforeSelection = [middle.id, top.id];
    const generated = createRasterLayer({ id: 'generated', name: 'Generated', width: 10, height: 10 });
    const after = { ...before, layers: [...before.layers, generated], activeLayerId: generated.id };

    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Add generated layer',
      before,
      after,
      () => undefined,
      () => undefined,
    );

    expect(useEditorStore.getState()).toMatchObject({
      activeLayerId: generated.id,
      selectedLayerIds: [generated.id],
    });
    expect(useEditorStore.getState().document?.activeLayerId).toBe(generated.id);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState()).toMatchObject({
      document: before,
      activeLayerId: top.id,
      selectedLayerIds: beforeSelection,
    });
    useEditorStore.getState().redo();
    expect(useEditorStore.getState()).toMatchObject({
      activeLayerId: generated.id,
      selectedLayerIds: [generated.id],
    });
    expect(useEditorStore.getState().document?.activeLayerId).toBe(generated.id);
  });

  it('publishes and round-trips an explicit completed-resource selection mapping', () => {
    const { bottom, top } = installFlatDocument();
    useEditorStore.getState().setLayerSelection([bottom.id, top.id], top.id);
    const before = useEditorStore.getState().document!;
    const beforeSelection = [...useEditorStore.getState().selectedLayerIds];
    const merged = createRasterLayer({ id: 'merged', name: 'Merged', width: 10, height: 10 });
    const afterDraft = replaceLayers(before, [bottom, merged], merged.id);

    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Merge selected source',
      before,
      afterDraft,
      () => undefined,
      () => undefined,
      undefined,
      undefined,
      { selectedLayerIdsAfter: [bottom.id, merged.id] },
    );

    expect(useEditorStore.getState().selectedLayerIds).toEqual([bottom.id, merged.id]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState()).toMatchObject({
      activeLayerId: before.activeLayerId,
      document: before,
      selectedLayerIds: beforeSelection,
    });
    useEditorStore.getState().redo();
    expect(useEditorStore.getState()).toMatchObject({
      activeLayerId: merged.id,
      selectedLayerIds: [bottom.id, merged.id],
    });
    expect(useEditorStore.getState().document?.layers.map((layer) => layer.id)).toEqual([bottom.id, merged.id]);
  });

  it('normalizes invalid IDs, duplicates, and a missing active member in document order', () => {
    const bottom = createRasterLayer({ id: 'bottom', name: 'Bottom', width: 10, height: 10 });
    const middle = createRasterLayer({ id: 'middle', name: 'Middle', width: 10, height: 10 });
    const top = createRasterLayer({ id: 'top', name: 'Top', width: 10, height: 10 });
    const document = createDocument({
      name: 'Canonical selection', width: 10, height: 10, layers: [bottom, middle, top], activeLayerId: top.id,
    });

    expect(normalizeSelectedLayerIds(document, [middle.id, 'missing', middle.id], top.id)).toEqual([
      middle.id,
      top.id,
    ]);
    expect(normalizeSelectedLayerIds(document, [], top.id)).toEqual([top.id]);
    expect(normalizeSelectedLayerIds({ ...document, layers: [], activeLayerId: null }, [], null)).toEqual([]);
  });

  it('drops selected descendants when their ancestor group already owns the operation', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 10, height: 10, parentId: group.id });
    const sibling = createRasterLayer({ id: 'sibling', name: 'Sibling', width: 10, height: 10 });
    const document = createDocument({
      name: 'Group normalization', width: 10, height: 10, layers: [group, child, sibling], activeLayerId: child.id,
    });

    expect(normalizeLayerOperationIds(document, [group.id, child.id, sibling.id], 'property')).toEqual([
      group.id,
      child.id,
      sibling.id,
    ]);
    expect(normalizeLayerOperationIds(document, [group.id, child.id, sibling.id], 'structural')).toEqual([
      group.id,
      sibling.id,
    ]);
  });

  it('collapses nested selected descendants to the outermost structural roots', () => {
    const outer = createGroupLayer({ id: 'outer', name: 'Outer', width: 10, height: 10 });
    const inner = createGroupLayer({ id: 'inner', name: 'Inner', width: 10, height: 10, parentId: outer.id });
    const leaf = createRasterLayer({ id: 'leaf', name: 'Leaf', width: 10, height: 10, parentId: inner.id });
    const sibling = createRasterLayer({ id: 'sibling', name: 'Sibling', width: 10, height: 10 });
    const document = createDocument({
      name: 'Nested group normalization',
      width: 10,
      height: 10,
      layers: [outer, inner, leaf, sibling],
      activeLayerId: leaf.id,
    });

    expect(normalizeLayerOperationIds(
      document,
      [outer.id, inner.id, leaf.id, sibling.id, 'missing', leaf.id],
      'structural',
    )).toEqual([outer.id, sibling.id]);
  });

  it('normalizes an explicitly co-selected clipping base and dependent without changing lone targets', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
    const first = createRasterLayer({ id: 'first', name: 'First clip', width: 10, height: 10, clipToBelow: true });
    const second = createRasterLayer({ id: 'second', name: 'Second clip', width: 10, height: 10, clipToBelow: true });
    const document = createDocument({
      name: 'Clipping normalization', width: 10, height: 10, layers: [base, first, second], activeLayerId: first.id,
    });

    expect(normalizeLayerOperationIds(document, [base.id], 'structural')).toEqual([base.id]);
    expect(normalizeLayerOperationIds(document, [first.id], 'structural')).toEqual([first.id]);
    expect(normalizeLayerOperationIds(document, [base.id, first.id], 'property')).toEqual([
      base.id,
      first.id,
    ]);
    expect(normalizeLayerOperationIds(document, [base.id, first.id], 'structural')).toEqual([
      base.id,
      first.id,
    ]);
  });

  it('deletes the normalized set in one undoable round trip', () => {
    const { bottom, middle, top } = installFlatDocument();
    const before = useEditorStore.getState().document!;
    const beforeSelection = [...useEditorStore.getState().selectedLayerIds];

    useEditorStore.getState().deleteActiveLayer();

    const after = useEditorStore.getState().document!;
    expect(after.layers.map((layer) => layer.id)).toEqual([bottom.id]);
    expectOneCommandRoundTrip(before, beforeSelection, after, [bottom.id]);
    expect(after.layers.some((layer) => layer.id === middle.id || layer.id === top.id)).toBe(false);
  });

  it('duplicates the normalized set in one undoable round trip and selects the copies', () => {
    const { middle, top } = installFlatDocument();
    const before = useEditorStore.getState().document!;
    const beforeSelection = [...useEditorStore.getState().selectedLayerIds];

    useEditorStore.getState().duplicateActiveLayer();

    const after = useEditorStore.getState().document!;
    const afterSelection = [...useEditorStore.getState().selectedLayerIds];
    expect(after.layers).toHaveLength(5);
    expect(afterSelection).toHaveLength(2);
    expect(afterSelection.every((layerId) => layerId !== middle.id && layerId !== top.id)).toBe(true);
    expectOneCommandRoundTrip(before, beforeSelection, after, afterSelection);
  });

  it('duplicates selected clipping members after the complete original run', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
    const first = createRasterLayer({ id: 'first', name: 'First clip', width: 10, height: 10, clipToBelow: true });
    const second = createRasterLayer({ id: 'second', name: 'Second clip', width: 10, height: 10, clipToBelow: true });
    useEditorStore.getState().setDocument(createDocument({
      name: 'Clipping duplicate', width: 10, height: 10, layers: [base, first, second], activeLayerId: first.id,
    }));
    useEditorStore.getState().setLayerSelection([base.id, first.id], first.id);

    useEditorStore.getState().duplicateActiveLayer();

    const after = useEditorStore.getState().document!;
    expect(after.layers.map((layer) => layer.name)).toEqual([
      'Base',
      'First clip',
      'Second clip',
      'Base copy',
      'First clip copy',
    ]);
    expect(after.layers.find((layer) => layer.id === second.id)?.clipToBelow).toBe(true);
    expect(after.layers.find((layer) => layer.name === 'Base copy')?.clipToBelow).toBe(false);
    expect(after.layers.find((layer) => layer.name === 'First clip copy')?.clipToBelow).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('duplicates separate clipping and independent roots at their own source anchors', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
    const clipped = createRasterLayer({ id: 'clipped', name: 'Clipped', width: 10, height: 10, clipToBelow: true });
    const independent = createRasterLayer({ id: 'independent', name: 'Independent', width: 10, height: 10 });
    useEditorStore.getState().setDocument(createDocument({
      name: 'Separate duplicate anchors',
      width: 10,
      height: 10,
      layers: [base, clipped, independent],
      activeLayerId: independent.id,
    }));
    useEditorStore.getState().setLayerSelection([clipped.id, independent.id], independent.id);
    const before = useEditorStore.getState().document!;
    const beforeSelection = [...useEditorStore.getState().selectedLayerIds];

    useEditorStore.getState().duplicateActiveLayer();

    const after = useEditorStore.getState().document!;
    const clippedCopy = after.layers.find((layer) => layer.name === 'Clipped copy');
    const independentCopy = after.layers.find((layer) => layer.name === 'Independent copy');
    expect(after.layers.map((layer) => layer.name)).toEqual([
      'Base',
      'Clipped',
      'Clipped copy',
      'Independent',
      'Independent copy',
    ]);
    expect(clippedCopy?.clipToBelow).toBe(true);
    expect(independentCopy?.clipToBelow).toBe(false);
    expectOneCommandRoundTrip(
      before,
      beforeSelection,
      after,
      [clippedCopy?.id, independentCopy?.id].filter((layerId): layerId is string => Boolean(layerId)),
    );
  });

  it('changes selected visibility together, outside History', () => {
    const { middle, top } = installFlatDocument();
    const beforeSelection = [...useEditorStore.getState().selectedLayerIds];

    useEditorStore.getState().setLayerVisibility(top.id, false);

    const after = useEditorStore.getState().document!;
    expect(after.layers.filter((layer) => [middle.id, top.id].includes(layer.id)).every((layer) => !layer.visible)).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().selectedLayerIds).toEqual(beforeSelection);
  });

  it('keeps a row-only visibility request single when the row is outside the set', () => {
    const { bottom, middle, top } = installFlatDocument();

    useEditorStore.getState().setLayerVisibility(bottom.id, false);

    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === bottom.id)?.visible).toBe(false);
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === middle.id)?.visible).toBe(true);
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === top.id)?.visible).toBe(true);
    expect(useEditorStore.getState().selectedLayerIds).toEqual([middle.id, top.id]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('retains explicit active-only scope for pinned legacy editor commands', () => {
    const { middle, top } = installFlatDocument();

    useEditorStore.getState().setLayerVisibility(top.id, false, false);
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === top.id)?.visible).toBe(false);
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === middle.id)?.visible).toBe(true);

    useEditorStore.getState().setLayerLocked(top.id, true, false);
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === top.id)?.locked).toBe(true);
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === middle.id)?.locked).toBe(false);
    useEditorStore.getState().undo();

    useEditorStore.getState().setLayerBlendMode(top.id, 'multiply', false);
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === top.id)?.blendMode).toBe('multiply');
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === middle.id)?.blendMode).toBe('normal');
    useEditorStore.getState().undo();

    useEditorStore.getState().duplicateActiveLayer({}, false);
    expect(useEditorStore.getState().document?.layers).toHaveLength(4);
    useEditorStore.getState().undo();

    useEditorStore.getState().deleteActiveLayer(false);
    expect(useEditorStore.getState().document?.layers.some((layer) => layer.id === top.id)).toBe(false);
    expect(useEditorStore.getState().document?.layers.some((layer) => layer.id === middle.id)).toBe(true);
    useEditorStore.getState().undo();

    useEditorStore.getState().groupActiveLayer(false);
    const grouped = useEditorStore.getState().document!;
    const group = grouped.layers.find((layer) => layer.type === 'group');
    expect(group).toBeDefined();
    expect(grouped.layers.find((layer) => layer.id === top.id)?.parentId).toBe(group?.id);
    expect(grouped.layers.find((layer) => layer.id === middle.id)?.parentId).toBeNull();
  });

  it('changes selected locks in one undoable round trip', () => {
    const { middle, top } = installFlatDocument();
    const before = useEditorStore.getState().document!;
    const beforeSelection = [...useEditorStore.getState().selectedLayerIds];

    useEditorStore.getState().setLayerLocked(top.id, true);

    const after = useEditorStore.getState().document!;
    expect(after.layers.filter((layer) => [middle.id, top.id].includes(layer.id)).every((layer) => layer.locked)).toBe(true);
    expectOneCommandRoundTrip(before, beforeSelection, after, beforeSelection);
  });

  it('labels every selected layer in one undoable color-label command', () => {
    const { bottom, middle, top } = installFlatDocument();
    useEditorStore.getState().setLayerSelection([bottom.id, middle.id, top.id], top.id);
    const before = useEditorStore.getState().document!;
    const beforeSelection = [...useEditorStore.getState().selectedLayerIds];

    useEditorStore.getState().setLayerColorLabel(top.id, 'orange');

    const after = useEditorStore.getState().document!;
    expect(after.layers.map((layer) => layer.colorLabel)).toEqual(['orange', 'orange', 'orange']);
    expectOneCommandRoundTrip(before, beforeSelection, after, beforeSelection);
  });

  it('labels only the requested layer when the caller opts out of the selection', () => {
    const { middle, top } = installFlatDocument();

    useEditorStore.getState().setLayerColorLabel(top.id, 'orange', false);

    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === top.id)?.colorLabel).toBe('orange');
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === middle.id)?.colorLabel).toBe('none');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('labels only the requested layer when it sits outside the selection', () => {
    const { bottom, middle, top } = installFlatDocument();

    useEditorStore.getState().setLayerColorLabel(bottom.id, 'orange');

    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === bottom.id)?.colorLabel).toBe('orange');
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === middle.id)?.colorLabel).toBe('none');
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === top.id)?.colorLabel).toBe('none');
    expect(useEditorStore.getState().selectedLayerIds).toEqual([middle.id, top.id]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('groups the normalized set in one undoable round trip', () => {
    const { middle, top } = installFlatDocument();
    const before = useEditorStore.getState().document!;
    const beforeSelection = [...useEditorStore.getState().selectedLayerIds];

    useEditorStore.getState().groupActiveLayer();

    const after = useEditorStore.getState().document!;
    const group = after.layers.find((layer) => layer.type === 'group');
    expect(group).toBeDefined();
    expect(after.layers.filter((layer) => [middle.id, top.id].includes(layer.id)).every((layer) => layer.parentId === group?.id)).toBe(true);
    expectOneCommandRoundTrip(before, beforeSelection, after, group ? [group.id] : []);
  });

  it('groups selected clipping members without reparenting an unselected dependent', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
    const first = createRasterLayer({ id: 'first', name: 'First clip', width: 10, height: 10, clipToBelow: true });
    const second = createRasterLayer({ id: 'second', name: 'Second clip', width: 10, height: 10, clipToBelow: true });
    useEditorStore.getState().setDocument(createDocument({
      name: 'Partial clipping group',
      width: 10,
      height: 10,
      layers: [base, first, second],
      activeLayerId: first.id,
    }));
    useEditorStore.getState().setLayerSelection([base.id, first.id], first.id);
    const before = useEditorStore.getState().document!;
    const beforeSelection = [...useEditorStore.getState().selectedLayerIds];

    useEditorStore.getState().groupActiveLayer();

    const after = useEditorStore.getState().document!;
    const group = after.layers.find((layer) => layer.type === 'group');
    expect(group).toBeDefined();
    expect(after.layers.find((layer) => layer.id === base.id)?.parentId).toBe(group?.id);
    expect(after.layers.find((layer) => layer.id === first.id)?.parentId).toBe(group?.id);
    expect(after.layers.find((layer) => layer.id === second.id)).toMatchObject({
      clipToBelow: true,
      parentId: null,
    });
    expectOneCommandRoundTrip(before, beforeSelection, after, group ? [group.id] : []);
  });

  it('ungroups only the active group while preserving every surviving selected layer', () => {
    const sibling = createRasterLayer({ id: 'sibling', name: 'Sibling', width: 10, height: 10 });
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 });
    const first = createRasterLayer({ id: 'first', name: 'First', width: 10, height: 10, parentId: group.id });
    const second = createRasterLayer({ id: 'second', name: 'Second', width: 10, height: 10, parentId: group.id });
    useEditorStore.getState().setDocument(createDocument({
      name: 'Ungroup selection',
      width: 10,
      height: 10,
      layers: [sibling, group, first, second],
      activeLayerId: group.id,
    }));
    useEditorStore.getState().setLayerSelection([sibling.id, group.id], group.id);
    const before = useEditorStore.getState().document!;
    const beforeSelection = [...useEditorStore.getState().selectedLayerIds];

    useEditorStore.getState().ungroupLayer(group.id);

    const after = useEditorStore.getState().document!;
    expect(after.layers.some((layer) => layer.id === group.id)).toBe(false);
    expect(after.layers.filter((layer) => [first.id, second.id].includes(layer.id)).every((layer) => layer.parentId === null)).toBe(true);
    expect(after.activeLayerId).toBe(second.id);
    // The selected top-level group hands its selection to the layers it released.
    expect(useEditorStore.getState().selectedLayerIds).toEqual([sibling.id, first.id, second.id]);
    expectOneCommandRoundTrip(before, beforeSelection, after, [sibling.id, first.id, second.id]);
  });

  it('reorders the normalized drag set in one undoable round trip', () => {
    const { bottom, middle, top } = installFlatDocument();
    const target = createRasterLayer({ id: 'target', name: 'Target', width: 10, height: 10 });
    useEditorStore.getState().setDocument(createDocument({
      name: 'Multi drag', width: 10, height: 10, layers: [bottom, middle, top, target], activeLayerId: top.id,
    }));
    useEditorStore.getState().setLayerSelection([middle.id, top.id], top.id);
    const before = useEditorStore.getState().document!;
    const beforeSelection = [...useEditorStore.getState().selectedLayerIds];

    useEditorStore.getState().reorderLayer(top.id, target.id, 'above');

    const after = useEditorStore.getState().document!;
    expect(after.layers.map((layer) => layer.id)).toEqual([bottom.id, target.id, middle.id, top.id]);
    expectOneCommandRoundTrip(before, beforeSelection, after, beforeSelection);
  });

  it('changes selected opacity in one undoable round trip', () => {
    const { middle, top } = installFlatDocument();
    const before = useEditorStore.getState().document!;
    const beforeSelection = [...useEditorStore.getState().selectedLayerIds];

    useEditorStore.getState().setLayerOpacity(top.id, 0.35);

    const after = useEditorStore.getState().document!;
    expect(after.layers.filter((layer) => [middle.id, top.id].includes(layer.id)).every((layer) => layer.opacity === 0.35)).toBe(true);
    expectOneCommandRoundTrip(before, beforeSelection, after, beforeSelection);
  });

  it('keeps an active clipped layer inside the property write set', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
    const clipped = createRasterLayer({ id: 'clipped', name: 'Clipped', width: 10, height: 10, clipToBelow: true });
    useEditorStore.getState().setDocument(createDocument({
      name: 'Clipping properties', width: 10, height: 10, layers: [base, clipped], activeLayerId: clipped.id,
    }));
    useEditorStore.getState().setLayerSelection([base.id, clipped.id], clipped.id);

    useEditorStore.getState().setLayerOpacity(clipped.id, 0.4);

    expect(useEditorStore.getState().activeLayerId).toBe(clipped.id);
    expect(useEditorStore.getState().selectedLayerIds).toEqual([base.id, clipped.id]);
    expect(useEditorStore.getState().document?.layers.map((layer) => layer.opacity)).toEqual([0.4, 0.4]);
  });

  it('commits a selected opacity gesture as one undoable round trip', () => {
    const { middle, top } = installFlatDocument();
    const before = useEditorStore.getState().document!;
    const beforeSelection = [...useEditorStore.getState().selectedLayerIds];

    const opacity = useEditorStore.getState().beginLayerOpacityChange(top.id);
    if (opacity.status !== 'started') throw new Error('Expected an opacity token.');
    useEditorStore.getState().previewLayerOpacity(opacity.token, 0.4);
    useEditorStore.getState().previewLayerOpacity(opacity.token, 0.25);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    useEditorStore.getState().commitLayerOpacityChange(opacity.token);

    const after = useEditorStore.getState().document!;
    expect(after.layers.filter((layer) => [middle.id, top.id].includes(layer.id)).every((layer) => layer.opacity === 0.25)).toBe(true);
    expectOneCommandRoundTrip(before, beforeSelection, after, beforeSelection);
  });

  it('commits an explicitly owned keyboard-style opacity preview as one command', () => {
    const { middle, top } = installFlatDocument();
    const before = useEditorStore.getState().document!;
    const beforeSelection = [...useEditorStore.getState().selectedLayerIds];

    const opacity = useEditorStore.getState().beginLayerOpacityChange(top.id);
    if (opacity.status !== 'started') throw new Error('Expected an opacity token.');
    useEditorStore.getState().previewLayerOpacity(opacity.token, 0.99);
    expect(useEditorStore.getState().opacityDraft).not.toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    useEditorStore.getState().commitLayerOpacityChange(opacity.token);

    const after = useEditorStore.getState().document!;
    expect(after.layers.filter((layer) => [middle.id, top.id].includes(layer.id)).every((layer) => layer.opacity === 0.99)).toBe(true);
    expectOneCommandRoundTrip(before, beforeSelection, after, beforeSelection);
  });

  it('changes selected blend modes in one undoable round trip', () => {
    const { middle, top } = installFlatDocument();
    const before = useEditorStore.getState().document!;
    const beforeSelection = [...useEditorStore.getState().selectedLayerIds];

    useEditorStore.getState().setLayerBlendMode(top.id, 'multiply');

    const after = useEditorStore.getState().document!;
    expect(after.layers.filter((layer) => [middle.id, top.id].includes(layer.id)).every((layer) => layer.blendMode === 'multiply')).toBe(true);
    expectOneCommandRoundTrip(before, beforeSelection, after, beforeSelection);
  });

  it('can normalize a mixed selected blend set to the active mode in one command', () => {
    const middle = createRasterLayer({ id: 'middle', name: 'Middle', width: 10, height: 10, blendMode: 'multiply' });
    const top = createRasterLayer({ id: 'top', name: 'Top', width: 10, height: 10, blendMode: 'normal' });
    useEditorStore.getState().setDocument(createDocument({
      name: 'Normalize mixed blend',
      width: 10,
      height: 10,
      layers: [middle, top],
      activeLayerId: top.id,
    }));
    useEditorStore.getState().setLayerSelection([middle.id, top.id], top.id);
    const before = useEditorStore.getState().document!;
    const beforeSelection = [...useEditorStore.getState().selectedLayerIds];

    useEditorStore.getState().setLayerBlendMode(top.id, 'normal');

    const after = useEditorStore.getState().document!;
    expect(after.layers.every((layer) => layer.blendMode === 'normal')).toBe(true);
    expectOneCommandRoundTrip(before, beforeSelection, after, beforeSelection);
  });

  it('rejects a mixed adjustment selection instead of partially changing blend modes', () => {
    const raster = createRasterLayer({ id: 'raster', name: 'Raster', width: 10, height: 10 });
    const adjustment = createAdjustmentLayer({ id: 'adjustment', name: 'Adjustment', width: 10, height: 10, effects: [] });
    useEditorStore.getState().setDocument(createDocument({
      name: 'Mixed blend', width: 10, height: 10, layers: [raster, adjustment], activeLayerId: raster.id,
    }));
    useEditorStore.getState().setLayerSelection([raster.id, adjustment.id], raster.id);

    useEditorStore.getState().setLayerBlendMode(raster.id, 'multiply');

    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === raster.id)?.blendMode).toBe('normal');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('keeps rename single-target and applies it only to the active layer', () => {
    const { middle, top } = installFlatDocument();

    useEditorStore.getState().setLayerName(top.id, 'Active only');

    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === top.id)?.name).toBe('Active only');
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === middle.id)?.name).toBe('Middle');
    expect(useEditorStore.getState().selectedLayerIds).toEqual([middle.id, top.id]);
  });
});

describe('editorStore clipping masks and adjustment scope', () => {
  it('creates and releases a clipping mask as undoable document commands', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
    const color = createRasterLayer({ id: 'color', name: 'Color', width: 10, height: 10 });
    useEditorStore.getState().setDocument(createDocument({
      name: 'Clipping',
      width: 10,
      height: 10,
      layers: [base, color],
      activeLayerId: color.id,
    }));

    useEditorStore.getState().setLayerClipToBelow(color.id, true);

    expect(activeLayer().clipToBelow).toBe(true);
    let undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Create clipping mask');

    useEditorStore.getState().undo();
    expect(activeLayer().clipToBelow).toBe(false);

    useEditorStore.getState().redo();
    expect(activeLayer().clipToBelow).toBe(true);

    useEditorStore.getState().setLayerClipToBelow(color.id, false);
    expect(activeLayer().clipToBelow).toBe(false);
    undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Release clipping mask');
  });

  it('clips and releases every selected layer together in one History step', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
    const retouch = createRasterLayer({ id: 'retouch', name: 'Retouch', width: 10, height: 10 });
    const grade = createAdjustmentLayer({ id: 'grade', name: 'Grade', width: 10, height: 10, effects: [] });
    const top = createRasterLayer({ id: 'top', name: 'Top', width: 10, height: 10 });
    useEditorStore.getState().setDocument(createDocument({
      name: 'Multi clipping',
      width: 10,
      height: 10,
      layers: [base, retouch, grade, top],
      activeLayerId: grade.id,
    }));
    useEditorStore.getState().setLayerSelection([retouch.id, grade.id], grade.id);
    const startDepth = useEditorStore.getState().history.undoStack.length;
    const flags = () => useEditorStore.getState().document!.layers.map((layer) => [layer.id, layer.clipToBelow, layer.adjustmentScope]);

    useEditorStore.getState().setLayerClipToBelow(grade.id, true);

    expect(flags()).toEqual([
      ['base', false, 'backdrop'],
      ['retouch', true, 'backdrop'],
      ['grade', true, 'clipping-base'],
      ['top', false, 'backdrop'],
    ]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(startDepth + 1);
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Create clipping mask');

    useEditorStore.getState().setLayerClipToBelow(grade.id, false);
    expect(flags().map(([, clip]) => clip)).toEqual([false, false, false, false]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(startDepth + 2);
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Release clipping mask');

    useEditorStore.getState().undo();
    expect(flags().map(([, clip]) => clip)).toEqual([false, true, true, false]);
    expect(useEditorStore.getState().selectedLayerIds).toEqual([retouch.id, grade.id]);
  });

  it('clips only the requested layer when it is outside the selection or the selection is opted out', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
    const middle = createRasterLayer({ id: 'middle', name: 'Middle', width: 10, height: 10 });
    const top = createRasterLayer({ id: 'top', name: 'Top', width: 10, height: 10 });
    useEditorStore.getState().setDocument(createDocument({
      name: 'Single clipping',
      width: 10,
      height: 10,
      layers: [base, middle, top],
      activeLayerId: top.id,
    }));
    useEditorStore.getState().setLayerSelection([middle.id, top.id], top.id);

    useEditorStore.getState().setLayerClipToBelow(top.id, true, false);
    expect(useEditorStore.getState().document!.layers.map((layer) => layer.clipToBelow)).toEqual([false, false, true]);

    useEditorStore.getState().setLayerSelection([top.id], top.id);
    useEditorStore.getState().setLayerClipToBelow(middle.id, true);
    expect(useEditorStore.getState().document!.layers.map((layer) => layer.clipToBelow)).toEqual([false, true, true]);
  });

  it('rejects a clipping mask without a same-parent raster or group base', () => {
    const adjustment = createAdjustmentLayer({ id: 'adjustment', name: 'Adjustment', width: 10, height: 10, effects: [] });
    const color = createRasterLayer({ id: 'color', name: 'Color', width: 10, height: 10 });
    useEditorStore.getState().setDocument(createDocument({
      name: 'Invalid clipping',
      width: 10,
      height: 10,
      layers: [adjustment, color],
      activeLayerId: color.id,
    }));

    useEditorStore.getState().setLayerClipToBelow(color.id, true);

    expect(activeLayer().clipToBelow).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('switches an adjustment between group and clipping-base scope with undo', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 });
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10, parentId: group.id });
    const grade = createAdjustmentLayer({ id: 'grade', name: 'Grade', width: 10, height: 10, effects: [], parentId: group.id });
    useEditorStore.getState().setDocument(createDocument({
      name: 'Adjustment scope',
      width: 10,
      height: 10,
      layers: [group, base, grade],
      activeLayerId: grade.id,
    }));

    useEditorStore.getState().setAdjustmentScope(grade.id, 'group');
    expect(activeLayer()).toMatchObject({ adjustmentScope: 'group', clipToBelow: false });

    useEditorStore.getState().setAdjustmentScope(grade.id, 'clipping-base');
    expect(activeLayer()).toMatchObject({ adjustmentScope: 'clipping-base', clipToBelow: true });

    useEditorStore.getState().undo();
    expect(activeLayer()).toMatchObject({ adjustmentScope: 'group', clipToBelow: false });

    useEditorStore.getState().redo();
    expect(activeLayer()).toMatchObject({ adjustmentScope: 'clipping-base', clipToBelow: true });
  });

  it('normalizes clipping safely across reorder, delete, and undo', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
    const color = createRasterLayer({ id: 'color', name: 'Color', width: 10, height: 10, clipToBelow: true });
    useEditorStore.getState().setDocument(createDocument({
      name: 'Structural safety',
      width: 10,
      height: 10,
      layers: [base, color],
      activeLayerId: color.id,
    }));

    useEditorStore.getState().moveActiveLayer(-1);
    expect(layerNames()).toEqual(['Color', 'Base']);
    expect(layerByName('Color').clipToBelow).toBe(false);

    useEditorStore.getState().undo();
    expect(layerNames()).toEqual(['Base', 'Color']);
    expect(layerByName('Color').clipToBelow).toBe(true);

    useEditorStore.getState().setActiveLayer(base.id);
    useEditorStore.getState().deleteActiveLayer();
    expect(layerNames()).toEqual(['Color']);
    expect(layerByName('Color').clipToBelow).toBe(false);

    useEditorStore.getState().undo();
    expect(layerNames()).toEqual(['Base', 'Color']);
    expect(layerByName('Color').clipToBelow).toBe(true);
  });

  it('quarantines a failed variant rollback instead of falsely restoring or releasing the source', async () => {
    const source = createBlankDocument(10, 10, 'Rollback source');
    const olderUndo = vi.fn();
    const newerUndo = vi.fn();
    const disposeBackup = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ disposeBackup }));
    useEditorStore.getState().setDocument(source);

    await expect(useEditorStore.getState().withRevertedDocumentState(async () => {
      useEditorStore.getState().commitCompletedResourceCommand('Earlier inverse', () => undefined, olderUndo);
      useEditorStore.getState().commitCompletedResourceCommand(
        'Failing inverse',
        () => undefined,
        () => { throw new Error('GPU inverse failed'); },
      );
      useEditorStore.getState().commitCompletedResourceCommand(
        'Newer inverse',
        () => undefined,
        newerUndo,
        ['newer-backup'],
      );
    })).rejects.toThrow('Automation variant cleanup was incomplete.');

    // Only inverses newer than the failed command may have run. The failed
    // command remains on undo with all older dependencies, while the successful
    // newer inverse moves to redo and keeps its backup resident for recovery.
    expect(newerUndo).toHaveBeenCalledOnce();
    expect(olderUndo).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual([
      'Earlier inverse',
      'Failing inverse',
    ]);
    expect(useEditorStore.getState().history.redoStack.map((command) => command.label)).toEqual(['Newer inverse']);
    expect(disposeBackup).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).not.toBe(source);
    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
  });
});

